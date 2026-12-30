import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { traiterEvenementWebhook, MAX_TENTATIVES } from "@/lib/whatsapp/traitement";
import { dependancesConnexionParDefaut, suivreConnexionsEnCours } from "@/lib/whatsapp/connexion";
import { reprendreConversationsEchues, relancerTransfertsSansReponse } from "@/lib/canaux/conversations";
import { verifierSurveillance } from "@/lib/whatsapp/surveillance";
import { verifierSurveillanceInstagram } from "@/lib/meta-social/surveillance";
import { verifierAbonnementsPages } from "@/lib/meta-social/abonnement";
import { assurerModeleInterne, MODELES_INTERNES, suivreModeles } from "@/lib/whatsapp/modeles";
import { assurerModelesBoutiqueTous, assurerModelesSuiviTous } from "@/lib/restaurant/modeles-suivi";
import { assurerSegmentsTous } from "@/lib/restaurant/fidelisation";
import { releverCouts } from "@/lib/whatsapp/couts";
import { surveillerComptesPublication } from "@/lib/publication/comptes/comptes";
import { rafraichirAvatarsAFaire } from "@/lib/comptes/avatars";
import { surveillerJetonsWhatsapp } from "@/lib/whatsapp/jeton-compte";
import { synchroniserRendezVous } from "@/lib/agenda/rendez-vous";
import { resumerConversationsTerminees } from "@/lib/contacts/resume";

// Reprise des événements webhook restés en « recu » ou en « echec »
// (3 tentatives au plus). Appelée toutes les 2 minutes par pg_cron + pg_net
// (migrations 021 et 022), uniquement quand il y a quelque chose à faire.
// Suit aussi les numéros WhatsApp clients en cours d'enregistrement chez
// Twilio (statut du Sender jusqu'à « en ligne », reprise d'une étape échouée),
// fait reprendre l'IA dans les conversations dont la pause est échue
// (passage de main, migration 025) et vérifie la surveillance des numéros
// (appel supplémentaire toutes les 10 minutes par pg_cron), dont les comptes
// Instagram sans message Direct et l'abonnement des Pages Facebook.
// Suit enfin les modèles WhatsApp soumis à Meta (statut, notifications),
// crée le modèle de notification d'AkilAI s'il manque, et relit le prix
// réel des modèles envoyés (registre des coûts, migration 030).
//
// Authentification : « Authorization: Bearer <secret> ». Le secret est
// généré dans le Vault Supabase et vérifié par la base
// (verifier_secret_reprise_webhooks) ; CRON_SECRET est aussi accepté pour un
// déclenchement manuel ou un cron Vercel.
export const runtime = "nodejs";
export const maxDuration = 60;

const BUDGET_MS = 45_000;
const LOT = 10;

function egaliteConstante(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

async function estAutorise(request: NextRequest, supabase: ReturnType<typeof createServiceClient>) {
  const entete = request.headers.get("authorization") ?? "";
  const secret = entete.startsWith("Bearer ") ? entete.slice("Bearer ".length).trim() : "";
  if (!secret) return false;

  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && egaliteConstante(secret, cronSecret)) return true;

  const { data, error } = await supabase.rpc("verifier_secret_reprise_webhooks", { p_secret: secret });
  if (error) {
    console.error("[reprise] Vérification du secret impossible", { code: error.code });
    return false;
  }
  return data === true;
}

async function reprendre(request: NextRequest) {
  const supabase = createServiceClient();
  if (!(await estAutorise(request, supabase))) {
    return NextResponse.json({ ok: false, error: "Non autorisé." }, { status: 401 });
  }

  const debut = Date.now();
  const bilan = { traites: 0, echecs: 0, ignores: 0 };

  while (Date.now() - debut < BUDGET_MS) {
    const { data: ids, error } = await supabase.rpc("evenements_webhook_a_reprendre", {
      p_limite: LOT,
      p_max_tentatives: MAX_TENTATIVES,
    });
    if (error) {
      console.error("[reprise] Lecture des événements impossible", { code: error.code });
      return NextResponse.json({ ok: false, error: "Lecture impossible." }, { status: 500 });
    }
    const liste = (ids as string[] | null) ?? [];
    if (liste.length === 0) break;

    let progression = false;
    for (const id of liste) {
      if (Date.now() - debut >= BUDGET_MS) break;
      const resultat = await traiterEvenementWebhook(id);
      if (resultat === "traite") bilan.traites++;
      else if (resultat === "echec") bilan.echecs++;
      else bilan.ignores++;
      if (resultat !== "non_reserve") progression = true;
    }
    // Les événements en échec ne redeviennent éligibles qu'après 2 minutes :
    // inutile de boucler si rien n'a avancé.
    if (!progression || liste.length < LOT) break;
  }

  // Numéros clients en cours d'enregistrement (Sender Twilio).
  let connexions = 0;
  try {
    connexions = (await suivreConnexionsEnCours(dependancesConnexionParDefaut(supabase))).suivies;
  } catch (erreur) {
    console.error("[reprise] Suivi des connexions WhatsApp impossible", { erreur: (erreur as Error).name });
  }

  // Reprise automatique de l'IA après le délai sans message humain.
  let reprises = 0;
  try {
    reprises = await reprendreConversationsEchues(supabase);
  } catch (erreur) {
    console.error("[reprise] Reprise automatique de l'IA impossible", { erreur: (erreur as Error).name });
  }

  // Transferts à l'équipe sans réponse depuis 15 min : relance unique.
  try {
    reprises += await relancerTransfertsSansReponse(supabase);
  } catch (erreur) {
    console.error("[reprise] Relance des transferts impossible", { erreur: (erreur as Error).name });
  }

  // Surveillance des numéros (alertes admin).
  let alertes = 0;
  try {
    alertes = (await verifierSurveillance(supabase)).alertes;
  } catch (erreur) {
    console.error("[reprise] Surveillance des numéros impossible", { erreur: (erreur as Error).name });
  }

  try {
    alertes += (await verifierSurveillanceInstagram(supabase)).alertes;
  } catch (erreur) {
    console.error("[reprise] Surveillance Instagram impossible", { erreur: (erreur as Error).name });
  }

  // Abonnement des Pages Facebook aux webhooks (toutes les 6 h, 30 min en
  // cas d'erreur) : relecture des champs, réabonnement si l'un manque.
  let pages = 0;
  try {
    pages = (await verifierAbonnementsPages(supabase)).verifiees;
  } catch (erreur) {
    console.error("[reprise] Vérification des abonnements de Pages impossible", { erreur: (erreur as Error).name });
  }

  // Modèles WhatsApp : statut d'approbation (10 min si en cours, 6 h si
  // approuvé), modèle de notification d'AkilAI, prix réels.
  let modeles = 0;
  for (const definition of MODELES_INTERNES) {
    try {
      await assurerModeleInterne(supabase, {}, definition);
    } catch (erreur) {
      console.error("[reprise] Modèle de notification AkilAI impossible", { modele: definition.nom, erreur: (erreur as Error).name });
    }
  }
  // Modèles de suivi de commande (et de demande d'avis) au ton de chaque
  // établissement, créés et soumis une fois ; segments automatiques du
  // Restaurant (R4).
  try {
    await assurerModelesSuiviTous(supabase);
    await assurerModelesBoutiqueTous(supabase);
    await assurerSegmentsTous(supabase);
  } catch (erreur) {
    console.error("[reprise] Modèles de suivi de commande impossibles", { erreur: (erreur as Error).name });
  }
  try {
    modeles = (await suivreModeles(supabase)).changements;
  } catch (erreur) {
    console.error("[reprise] Suivi des modèles impossible", { erreur: (erreur as Error).name });
  }
  let couts = 0;
  try {
    couts = (await releverCouts(supabase)).releves;
  } catch (erreur) {
    console.error("[reprise] Relevé des coûts impossible", { erreur: (erreur as Error).name });
  }

  // Comptes de publication : jetons renouvelés avant expiration, alertes.
  let jetons = 0;
  try {
    const b = await surveillerComptesPublication(supabase);
    jetons = b.renouveles + b.a_reconnecter + b.alertes;
  } catch (erreur) {
    console.error("[reprise] Surveillance des comptes de publication impossible", { erreur: (erreur as Error).name });
  }

  // Numéros WhatsApp : alerte unique 7 jours avant l'échéance du jeton de
  // gestion du client (Embedded Signup).
  try {
    const b = await surveillerJetonsWhatsapp(supabase);
    jetons += b.alertes;
  } catch (erreur) {
    console.error("[reprise] Surveillance des jetons WhatsApp impossible", { erreur: (erreur as Error).name });
  }

  // Avatars des comptes connectés : au plus une fois par jour par compte,
  // tout de suite après une connexion ou un renouvellement de jeton.
  let avatars = 0;
  try {
    const b = await rafraichirAvatarsAFaire(supabase);
    avatars = b.stockes + b.absents + b.erreurs;
  } catch (erreur) {
    console.error("[reprise] Rafraîchissement des avatars impossible", { erreur: (erreur as Error).name });
  }

  // Rendez-vous supprimés ou déplacés directement dans Google Agenda :
  // miroir et rappels mis à jour.
  let agenda = 0;
  try {
    const b = await synchroniserRendezVous(supabase);
    agenda = b.annules + b.deplaces;
  } catch (erreur) {
    console.error("[reprise] Synchronisation des rendez-vous impossible", { erreur: (erreur as Error).name });
  }

  // Résumé client (migration 058) : conversations terminées depuis 2 h.
  let resumes = 0;
  try {
    resumes = (await resumerConversationsTerminees(supabase)).traitees;
  } catch (erreur) {
    console.error("[reprise] Résumés des conversations impossibles", { erreur: (erreur as Error).name });
  }

  const resume = { ...bilan, connexions, reprises, alertes, pages, modeles, couts, jetons, avatars, agenda, resumes };
  if (bilan.traites + bilan.echecs + connexions + reprises + alertes + pages + modeles + couts + jetons + agenda + resumes > 0) console.info("[reprise] Bilan", resume);
  return NextResponse.json({ ok: true, data: resume });
}

export async function POST(request: NextRequest) {
  return reprendre(request);
}

export async function GET(request: NextRequest) {
  return reprendre(request);
}
