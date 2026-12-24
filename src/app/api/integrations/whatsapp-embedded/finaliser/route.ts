import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { enregistrerJetonClient } from "@/lib/whatsapp/jeton-compte";
import {
  dependancesConnexionParDefaut,
  enregistrerNumeroVerifie,
  ErreurConnexion,
  poursuivreConnexion,
} from "@/lib/whatsapp/connexion";
import {
  echangerCode,
  ErreurInscription,
  verifierWabaEtNumero,
  type EvenementInscription,
} from "@/lib/whatsapp/meta-inscription";
import { enregistrerDiagnostic, synchroniserCoexistence, type EtatSynchro } from "@/lib/whatsapp/meta-coexistence";

// ============================================================================
// Fin de l'Embedded Signup WhatsApp (coexistence), appelée par le navigateur
// avec le code Meta, le waba_id, le phone_number_id (absent en coexistence),
// le type d'événement et l'assistant choisi. Gestionnaire = session
// uniquement. Étapes :
//   1. échange du code contre le jeton business du client (META_APP_SECRET) ;
//   2. vérification du WABA et du numéro avec ce jeton, numéro E.164 ;
//      → le jeton est ensuite oublié (variable locale, jamais stockée,
//        jamais loggée, jamais renvoyée) ;
//   3. refus si le numéro appartient à un autre gestionnaire ;
//   3 bis. coexistence : abonnement de l'app AkilAI au WABA et lancement de
//      la synchronisation contacts + historique exigée par Meta sous 24 h
//      (meta-coexistence.ts), avec ce même jeton, avant qu'il soit oublié ;
//      puis diagnostic sans secret (debug_token, applications abonnées au
//      WABA) enregistré pour le backoffice ;
//   4-6. sous-compte Twilio, Sender, rattachement à l'assistant
//        (poursuivreConnexion, rejouable : reprend à l'étape atteinte).
// ============================================================================

export const runtime = "nodejs";
export const maxDuration = 60;

type Donnees = {
  channelId: string;
  numero: string;
  statut: string;
  derniereErreur: string | null;
  synchro: EtatSynchro;
};
type Reponse = { ok: true; data: Donnees } | { ok: false; error: string };

const EVENEMENTS: EvenementInscription[] = ["FINISH", "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", "FINISH_ONLY_WABA"];

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

function texte(v: unknown, max = 4096): string | null {
  return typeof v === "string" && v.trim().length > 0 && v.length <= max ? v.trim() : null;
}

export async function POST(request: Request) {
  let gestionnaire: { id: string };
  try {
    gestionnaire = await getGestionnaireActuel();
  } catch {
    return erreur("Non authentifié.", 401);
  }

  const body = await request.json().catch(() => null);
  const code = texte(body?.code);
  const wabaId = texte(body?.waba_id, 64);
  const phoneNumberId = texte(body?.phone_number_id, 64);
  const automatisationId = texte(body?.automatisation_id, 64);
  const evenement = EVENEMENTS.find((e) => e === body?.evenement);

  if (!code || !wabaId || !evenement) return erreur("Informations Meta incomplètes : relancez la connexion.");
  if (!/^\d+$/.test(wabaId) || (phoneNumberId && !/^\d+$/.test(phoneNumberId))) {
    return erreur("Identifiants Meta invalides.");
  }
  if (!automatisationId) return erreur("Choisissez l'assistant qui répondra sur ce numéro.");
  if (body?.regles_acceptees !== true) return erreur("Les règles de la coexistence doivent être acceptées.");
  if (evenement === "FINISH" && !phoneNumberId) return erreur("Numéro manquant dans la réponse Meta.");

  const supabase = createServiceClient();

  try {
    // 1-3 bis. Le jeton du client (utilisateur système d'intégration créé par
    // Meta dans son portefeuille) est gardé chiffré pour gérer son compte
    // (profil, menu) ; jamais journalisé ni renvoyé au navigateur.
    const { verifie, channelId, synchro } = await (async () => {
      const jeton = await echangerCode(code);
      const verifie = await verifierWabaEtNumero(jeton, { wabaId, phoneNumberId, evenement });
      // 3. Enregistrement (refus si numéro d'un autre gestionnaire).
      const channelId = await enregistrerNumeroVerifie(supabase, gestionnaire.id, verifie, automatisationId);
      await enregistrerJetonClient(supabase, channelId, jeton, verifie.diagnostic.expires_at);
      // 3 bis. Obligations Meta de la coexistence. Un échec n'empêche pas la
      // suite (Twilio) : il est enregistré et affiché avec « Réessayer ».
      let synchro: EtatSynchro;
      try {
        synchro = await synchroniserCoexistence(jeton, channelId, supabase);
      } catch (e) {
        console.error("[whatsapp-embedded/finaliser] Synchronisation Meta non enregistrée", {
          canal: channelId,
          erreur: e instanceof Error ? e.name : "inconnue",
        });
        synchro = { etat: "erreur", message: "La synchronisation WhatsApp Business n'a pas pu être lancée. Réessayez." };
      }
      try {
        await enregistrerDiagnostic(jeton, channelId, verifie.wabaId, verifie.diagnostic, supabase);
      } catch (e) {
        console.error("[whatsapp-embedded/finaliser] Diagnostic Meta non enregistré", {
          canal: channelId,
          erreur: e instanceof Error ? e.name : "inconnue",
        });
      }
      return { verifie, channelId, synchro };
    })();

    // 4-6. Sous-compte, Sender, rattachement.
    const resultat = await poursuivreConnexion(channelId, dependancesConnexionParDefaut(supabase));

    return NextResponse.json<Reponse>({
      ok: true,
      data: {
        channelId,
        numero: verifie.numeroE164,
        statut: resultat.statut,
        derniereErreur: resultat.derniereErreur,
        synchro,
      },
    });
  } catch (e) {
    if (e instanceof ErreurInscription || e instanceof ErreurConnexion) return erreur(e.message, e.statutHttp);
    console.error("[whatsapp-embedded/finaliser] Échec inattendu", { erreur: e instanceof Error ? e.name : "inconnue" });
    return erreur("Connexion impossible pour le moment. Réessayez dans quelques minutes.", 500);
  }
}
