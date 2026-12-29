import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LIMITES_CONNAISSANCES } from "@/lib/connaissances/connaissances-commun";
import { lirePhotosPretes, rechercherConnaissances, type Passage, type PhotoCatalogue } from "@/lib/connaissances/connaissances";
import { enregistrerDemande, lireFormulaireDemande } from "@/lib/demandes/demandes";
import type { Formulaire } from "@/lib/demandes/demandes-commun";
import type { Adresse } from "@/lib/localisation/adresses-commun";
import { etatOuverture, libelleProchaineOuverture, resumeHoraires } from "@/lib/horaires/horaires-commun";
import { lireHorairesEntreprise } from "@/lib/horaires/horaires";

// ============================================================================
// Outils du module général de l'assistant (migration 043), activables par
// assistant : rechercher_connaissances, envoyer_photo, envoyer_localisation,
// enregistrer_demande. Les photos et la localisation ne sont pas envoyées
// par l'outil : elles sont rangées dans `pieces` et envoyées par repondre.ts
// juste après le texte de la réponse.
// ============================================================================

export const NOMS_OUTILS_MODULE = new Set(["rechercher_connaissances", "envoyer_photo", "envoyer_localisation", "enregistrer_demande"]);

export type OutilsModuleActifs = {
  connaissances: boolean;
  photos: boolean;
  localisation: boolean;
  demandes: boolean;
};

export type ContexteModule = {
  outils: OutilsModuleActifs;
  photos: PhotoCatalogue[];
  adresses: Adresse[];
  formulaire: Formulaire | null;
  // Entreprise fermée en ce moment (horaires activés) : prochaine ouverture en clair.
  fermeture: { prochaine: string | null; resume: string[] } | null;
  conversationId: string;
  automatisationId: string;
  canal: string;
  contactNom: string | null;
};

export type PiecesReponse = {
  photos: PhotoCatalogue[];
  localisation: Adresse | null;
  demande: { id: string; reference: string } | null;
  passages: Passage[];
};

export function piecesVides(): PiecesReponse {
  return { photos: [], localisation: null, demande: null, passages: [] };
}

// Références courtes données au modèle (jamais d'identifiant technique).
const refPhoto = (i: number) => `P${i + 1}`;
const refAdresse = (i: number) => `A${i + 1}`;

export async function chargerContexteModule(
  supabase: SupabaseClient,
  entree: {
    gestionnaireId: string;
    automatisationId: string;
    conversationId: string;
    canal: string;
    contactNom: string | null;
    outils: OutilsModuleActifs;
    // Les photos ne sont proposées que si le canal accepte l'envoi d'images.
    imagesPossibles: boolean;
    fuseau: string;
    maintenant: Date;
  }
): Promise<ContexteModule> {
  const outils = { ...entree.outils, photos: entree.outils.photos && entree.imagesPossibles };
  const [nbDocuments, photos, adresses, formulaire, horaires] = await Promise.all([
    outils.connaissances
      ? supabase
          .from("connaissances_sources")
          .select("id", { count: "exact", head: true })
          .eq("gestionnaire_id", entree.gestionnaireId)
          .eq("statut", "pret")
          .neq("type", "photo")
          .then((r) => r.count ?? 0)
      : Promise.resolve(0),
    outils.photos ? lirePhotosPretes(supabase, entree.gestionnaireId) : Promise.resolve([]),
    lireAdresses(supabase, entree.gestionnaireId),
    outils.demandes ? lireFormulaireDemande(supabase, entree.gestionnaireId) : Promise.resolve(null),
    lireHorairesEntreprise(supabase, entree.gestionnaireId),
  ]);
  const etat = etatOuverture(horaires.horaires, horaires.fermetures, entree.maintenant, entree.fuseau);
  return {
    outils: {
      connaissances: outils.connaissances && nbDocuments > 0,
      photos: outils.photos && photos.length > 0,
      localisation: outils.localisation && adresses.length > 0,
      demandes: outils.demandes && !!formulaire && formulaire.champs.length > 0,
    },
    photos,
    adresses,
    formulaire,
    fermeture: etat.ouvert ? null : { prochaine: libelleProchaineOuverture(etat.prochaine, entree.maintenant, entree.fuseau), resume: horaires.horaires ? resumeHoraires(horaires.horaires) : [] },
    conversationId: entree.conversationId,
    automatisationId: entree.automatisationId,
    canal: entree.canal,
    contactNom: entree.contactNom,
  };
}

export async function lireAdresses(supabase: SupabaseClient, gestionnaireId: string): Promise<Adresse[]> {
  const { data } = await supabase
    .from("adresses_entreprise")
    .select("id, nom, adresse, lien_maps, latitude, longitude, position")
    .eq("gestionnaire_id", gestionnaireId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(20);
  return (data as Adresse[] | null) ?? [];
}

// --- Définitions ---------------------------------------------------------------

export function definitionsOutilsModule(ctx: ContexteModule): ChatCompletionTool[] {
  const outils: ChatCompletionTool[] = [];
  if (ctx.outils.connaissances) {
    outils.push({
      type: "function",
      function: {
        name: "rechercher_connaissances",
        description: "Cherche dans la base de connaissances de l'entreprise (documents, tarifs, conditions, menus, site web) les passages utiles pour répondre au contact.",
        parameters: {
          type: "object",
          properties: { question: { type: "string", description: "La question du contact, reformulée de façon autonome et précise." } },
          required: ["question"],
          additionalProperties: false,
        },
      },
    });
  }
  if (ctx.outils.photos) {
    outils.push({
      type: "function",
      function: {
        name: "envoyer_photo",
        description: `Envoie au contact une ou plusieurs photos de l'entreprise (${LIMITES_CONNAISSANCES.photosParReponse} au plus), choisies dans la liste des photos disponibles.`,
        parameters: {
          type: "object",
          properties: {
            photos: { type: "array", items: { type: "string" }, maxItems: LIMITES_CONNAISSANCES.photosParReponse, description: "Références des photos (P1, P2…)." },
          },
          required: ["photos"],
          additionalProperties: false,
        },
      },
    });
  }
  if (ctx.outils.localisation) {
    outils.push({
      type: "function",
      function: {
        name: "envoyer_localisation",
        description: "Envoie au contact le lien Google Maps (et sur WhatsApp la carte de localisation) d'une adresse de l'entreprise.",
        parameters: {
          type: "object",
          properties: { adresse: { type: "string", description: "Référence de l'adresse (A1, A2…)." } },
          required: ["adresse"],
          additionalProperties: false,
        },
      },
    });
  }
  if (ctx.outils.demandes && ctx.formulaire) {
    outils.push({
      type: "function",
      function: {
        name: "enregistrer_demande",
        description: "Enregistre la demande du contact pour l'équipe, UNIQUEMENT après lui avoir récapitulé les informations et obtenu sa confirmation explicite.",
        parameters: {
          type: "object",
          properties: {
            valeurs: {
              type: "object",
              description: "Informations recueillies, par clé de champ.",
              properties: Object.fromEntries(ctx.formulaire.champs.filter((c) => c.type !== "photo").map((c) => [c.cle, { type: "string", description: c.libelle }])),
              additionalProperties: false,
            },
            resume: { type: "string", description: "Résumé de la demande en une phrase, pour l'équipe." },
            confirmation_contact: { type: "boolean", description: "true seulement si le contact vient de confirmer le récapitulatif." },
          },
          required: ["valeurs", "resume", "confirmation_contact"],
          additionalProperties: false,
        },
      },
    });
  }
  return outils;
}

// --- Consignes du prompt -------------------------------------------------------

export function consignesModule(ctx: ContexteModule, transfertActif: boolean): string[] {
  const lignes: string[] = [];
  const proposerTransfert = transfertActif ? " et propose de transmettre la question à l'équipe (outil transferer_a_un_humain si le contact accepte)" : " et dis que l'équipe pourra lui répondre";
  if (ctx.outils.connaissances) {
    lignes.push(
      `- Base de connaissances : avant de répondre à une question sur l'entreprise (prix, produits, services, conditions, délais, menus, horaires…), appelle rechercher_connaissances. Réponds UNIQUEMENT avec ce que contiennent les passages trouvés, tes instructions ou les questions fréquentes : n'invente ni prix, ni chiffre, ni condition. Si rien ne répond à la question, dis-le simplement${proposerTransfert}.`
    );
  }
  if (ctx.outils.photos) {
    lignes.push(
      `- Photos : tu peux envoyer jusqu'à ${LIMITES_CONNAISSANCES.photosParReponse} photos avec envoyer_photo quand le contact en demande ou quand une photo aide vraiment (réalisations, locaux, plan d'accès, menu…). Annonce-les en une phrase (« Voici quelques réalisations ») : elles partent juste après ton message. N'envoie que des photos de cette liste :`,
      ...ctx.photos.map((p, i) => `  ${refPhoto(i)} : ${p.titre} — ${p.description.replace(/\s+/g, " ").slice(0, 200)}${p.etiquettes.length ? ` [${p.etiquettes.join(", ")}]` : ""}`)
    );
  }
  if (ctx.outils.localisation) {
    lignes.push(
      `- Localisation : quand le contact demande l'adresse ou comment venir, appelle envoyer_localisation.${ctx.adresses.length > 1 ? " Il y a plusieurs adresses : si tu ne sais pas laquelle l'intéresse, demande-lui d'abord." : ""} Le lien part juste après ton message ; ne recopie pas de lien toi-même. Adresses :`,
      ...ctx.adresses.map((a, i) => `  ${refAdresse(i)} : ${a.nom} — ${a.adresse}`)
    );
  }
  if (ctx.outils.demandes && ctx.formulaire) {
    const f = ctx.formulaire;
    lignes.push(
      `- Demandes (« ${f.nom} ») : quand le contact exprime un besoin qui correspond (devis, commande, réservation, intervention…), recueille ces informations au fil de la conversation, naturellement, une ou deux questions à la fois, sans réciter un questionnaire et sans redemander ce qu'il a déjà dit. Quand les informations obligatoires sont réunies, récapitule-les brièvement et demande au contact de confirmer. N'appelle enregistrer_demande qu'après sa confirmation explicite. Si l'outil signale des informations manquantes, demande-les.`,
      ...f.champs.map(
        (c) =>
          `  ${c.cle} : ${c.libelle} (${c.type}${c.obligatoire ? ", obligatoire" : ", facultatif"})${c.type === "choix" ? ` — choix : ${c.choix.join(", ")}` : ""}${c.type === "photo" ? " — demande au contact d'envoyer la photo ici, elle sera jointe automatiquement" : ""}${c.consigne ? ` — ${c.consigne}` : ""}`
      )
    );
  }
  if (ctx.fermeture) {
    lignes.push(
      `- L'entreprise est FERMÉE en ce moment${ctx.fermeture.prochaine ? ` (réouverture ${ctx.fermeture.prochaine})` : ""}. Réponds normalement à ce que tu sais ; pour ce qui demande l'équipe, précise qu'elle verra son message à la réouverture (ne promets pas d'heure de réponse).`
    );
  }
  return lignes;
}

// --- Exécution -----------------------------------------------------------------

export type ContexteExecutionModule = {
  supabase: SupabaseClient;
  gestionnaireId: string;
  contactId: string;
  module: ContexteModule;
  pieces: PiecesReponse;
  maintenant: Date;
  deps?: { rechercher?: typeof rechercherConnaissances; enregistrer?: typeof enregistrerDemande };
};

function lireArgs(json: string): Record<string, unknown> {
  try {
    const v = JSON.parse(json || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

const resultat = (v: Record<string, unknown>) => JSON.stringify(v);

export async function executerOutilModule(nom: string, argumentsJson: string, ctx: ContexteExecutionModule): Promise<string> {
  const args = lireArgs(argumentsJson);
  const m = ctx.module;
  switch (nom) {
    case "rechercher_connaissances": {
      if (!m.outils.connaissances) return resultat({ succes: false, erreur: "Outil non disponible." });
      const question = typeof args.question === "string" ? args.question : "";
      try {
        const { passages } = await (ctx.deps?.rechercher ?? rechercherConnaissances)(ctx.supabase, ctx.gestionnaireId, question);
        for (const p of passages) if (!ctx.pieces.passages.some((x) => x.contenu === p.contenu)) ctx.pieces.passages.push(p);
        if (passages.length === 0) return resultat({ succes: true, passages: [], consigne: "Aucun passage ne répond : dis-le au contact sans inventer." });
        return resultat({ succes: true, passages: passages.map((p) => ({ source: p.titre, texte: p.contenu })) });
      } catch {
        return resultat({ succes: false, erreur: "Base de connaissances indisponible : ne réponds pas au-delà de tes instructions." });
      }
    }
    case "envoyer_photo": {
      if (!m.outils.photos) return resultat({ succes: false, erreur: "Outil non disponible." });
      const refs = Array.isArray(args.photos) ? args.photos.filter((r): r is string => typeof r === "string") : [];
      const choisies = refs
        .map((r) => m.photos[Number(/^P(\d+)$/i.exec(r.trim())?.[1] ?? 0) - 1])
        .filter((p): p is PhotoCatalogue => !!p);
      for (const p of choisies) {
        if (ctx.pieces.photos.length >= LIMITES_CONNAISSANCES.photosParReponse) break;
        if (!ctx.pieces.photos.some((x) => x.id === p.id)) ctx.pieces.photos.push(p);
      }
      if (choisies.length === 0) return resultat({ succes: false, erreur: "Aucune photo reconnue : utilise les références P1, P2… de la liste." });
      return resultat({ succes: true, photos: ctx.pieces.photos.map((p) => p.titre), consigne: "Les photos partent juste après ton message : annonce-les en une phrase." });
    }
    case "envoyer_localisation": {
      if (!m.outils.localisation) return resultat({ succes: false, erreur: "Outil non disponible." });
      const ref = typeof args.adresse === "string" ? args.adresse.trim() : "";
      const index = Number(/^A(\d+)$/i.exec(ref)?.[1] ?? 0) - 1;
      const adresse = m.adresses[index] ?? (m.adresses.length === 1 ? m.adresses[0] : null);
      if (!adresse) return resultat({ succes: false, erreur: `Précise l'adresse : ${m.adresses.map((a, i) => `${refAdresse(i)} (${a.nom})`).join(", ")}. Demande au contact laquelle l'intéresse.` });
      ctx.pieces.localisation = adresse;
      return resultat({ succes: true, adresse: `${adresse.nom} — ${adresse.adresse}`, consigne: "Le lien part juste après ton message : ne le recopie pas." });
    }
    case "enregistrer_demande": {
      if (!m.outils.demandes || !m.formulaire) return resultat({ succes: false, erreur: "Outil non disponible." });
      if (args.confirmation_contact !== true) {
        return resultat({ succes: false, erreur: "Récapitule d'abord les informations au contact et attends sa confirmation explicite." });
      }
      if (ctx.pieces.demande) return resultat({ succes: true, reference: ctx.pieces.demande.reference });
      const r = await (ctx.deps?.enregistrer ?? enregistrerDemande)(ctx.supabase, {
        gestionnaireId: ctx.gestionnaireId,
        contactId: ctx.contactId,
        conversationId: m.conversationId,
        automatisationId: m.automatisationId,
        canal: m.canal,
        contactNom: m.contactNom,
        formulaire: m.formulaire,
        valeurs: args.valeurs,
        resume: args.resume,
        maintenant: ctx.maintenant,
      });
      if (!r.ok) return resultat({ succes: false, erreur: r.erreur });
      ctx.pieces.demande = { id: r.id, reference: r.reference };
      return resultat({ succes: true, reference: r.reference });
    }
    default:
      return resultat({ succes: false, erreur: "Outil inconnu." });
  }
}
