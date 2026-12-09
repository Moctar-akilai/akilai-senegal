import type { SupabaseClient } from "@supabase/supabase-js";
import { getClientTwilio, type CompteTwilio } from "./twilio";
import type { Categorie } from "./modeles";
import { ACTION_MESSAGE_MODELE, lireTarifs, paysDuNumero, tarifPour } from "@/lib/credits/credits";

// ============================================================================
// Registre des coûts des messages payants (table couts_messages).
//
// - Chaque modèle envoyé (client, campagne, rappel ou notification d'équipe)
//   y est inscrit au moment de l'envoi, avec une estimation par catégorie et
//   par pays tirée de tarifs_credits (backoffice, migration 031).
// - Twilio ne connaît le prix qu'après l'envoi (champ price du message,
//   « may not be immediately available ») : le job de reprise relit les
//   lignes en attente et remplace l'estimation par le prix réel. Sans prix
//   au bout de 48 h ou de 12 essais, la ligne passe en « estime ».
// - Le prix renvoyé par Twilio est négatif (débit) : on garde sa valeur
//   absolue. Les montants servent de base au futur système de crédits.
// ============================================================================

const DELAI_PREMIER_RELEVE_MS = 2 * 60 * 1000;
const DUREE_MAX_RELEVE_MS = 48 * 60 * 60 * 1000;
const MAX_TENTATIVES = 12;
const LOT = 25;

export function compteVersTexte(compte: CompteTwilio) {
  return compte.type === "principal" ? "principal" : compte.accountSid;
}

function compteDepuisTexte(texte: string): CompteTwilio {
  return texte === "principal" ? { type: "principal" } : { type: "sous_compte", accountSid: texte };
}

export type LigneCout = {
  gestionnaireId: string;
  messageId?: string | null;
  modeleId?: string | null;
  nature: "modele" | "notification_equipe" | "campagne" | "rappel";
  categorie: Categorie;
  messageSid: string;
  compte: CompteTwilio;
  // Numéro du destinataire : pays du tarif.
  telephone?: string | null;
  // Estimation déjà connue (sinon lue dans tarifs_credits).
  estimation?: { montant: number | null; devise: string } | null;
};

// Inscrit le coût d'un message ; renvoie l'id de la ligne (null en cas
// d'échec : l'envoi est déjà parti, on journalise seulement).
export async function enregistrerCout(supabase: SupabaseClient, ligne: LigneCout): Promise<string | null> {
  const pays = paysDuNumero(ligne.telephone);
  let estimation = ligne.estimation ?? null;
  if (!estimation) {
    try {
      const tarif = tarifPour(await lireTarifs(supabase, ACTION_MESSAGE_MODELE), ligne.categorie, pays);
      estimation = { montant: tarif?.cout_fournisseur_estime ?? null, devise: tarif?.devise ?? "USD" };
    } catch {
      estimation = { montant: null, devise: "USD" };
    }
  }
  const { data, error } = await supabase
    .from("couts_messages")
    .insert({
      gestionnaire_id: ligne.gestionnaireId,
      message_id: ligne.messageId ?? null,
      modele_id: ligne.modeleId ?? null,
      nature: ligne.nature,
      categorie: ligne.categorie,
      identifiant_fournisseur: ligne.messageSid,
      compte_twilio: compteVersTexte(ligne.compte),
      montant_estime: estimation.montant,
      devise: estimation.devise,
      pays,
    })
    .select("id")
    .maybeSingle();
  if (error && error.code !== "23505") {
    console.error("[couts] Coût non enregistré", { message_sid: ligne.messageSid, code: error.code });
  }
  return (data as { id: string } | null)?.id ?? null;
}

// Prix Twilio : chaîne négative (« -0.00750 ») ou null tant qu'inconnu.
export function montantDepuisPrix(prix: unknown): number | null {
  if (prix === null || prix === undefined || prix === "") return null;
  const n = Number(prix);
  return Number.isFinite(n) ? Math.abs(n) : null;
}

export type LecteurPrix = (compte: CompteTwilio, messageSid: string) => Promise<{ prix: unknown; devise: unknown }>;

export const lirePrixTwilio: LecteurPrix = async (compte, messageSid) => {
  const message = await getClientTwilio(compte).messages(messageSid).fetch();
  return { prix: message.price, devise: message.priceUnit };
};

type LigneEnAttente = { id: string; identifiant_fournisseur: string; compte_twilio: string; tentatives: number; created_at: string };

export async function releverCouts(
  supabase: SupabaseClient,
  deps: { lirePrix?: LecteurPrix; maintenant?: () => Date } = {}
): Promise<{ releves: number }> {
  const maintenant = (deps.maintenant ?? (() => new Date()))();
  const lirePrix = deps.lirePrix ?? lirePrixTwilio;
  const { data, error } = await supabase
    .from("couts_messages")
    .select("id, identifiant_fournisseur, compte_twilio, tentatives, created_at")
    .eq("statut", "en_attente")
    .lte("created_at", new Date(maintenant.getTime() - DELAI_PREMIER_RELEVE_MS).toISOString())
    .order("created_at", { ascending: true })
    .limit(LOT);
  if (error) throw new Error(`Lecture des coûts impossible (${error.code ?? "?"})`);

  let releves = 0;
  for (const ligne of (data ?? []) as LigneEnAttente[]) {
    const date = maintenant.toISOString();
    let montant: number | null = null;
    let devise: string | null = null;
    try {
      const prix = await lirePrix(compteDepuisTexte(ligne.compte_twilio), ligne.identifiant_fournisseur);
      montant = montantDepuisPrix(prix.prix);
      devise = typeof prix.devise === "string" && prix.devise ? prix.devise.toUpperCase() : null;
    } catch (erreur) {
      console.error("[couts] Lecture du prix impossible", { message_sid: ligne.identifiant_fournisseur, erreur: (erreur as Error)?.name });
    }

    if (montant !== null) {
      await supabase
        .from("couts_messages")
        .update({ montant, devise: devise ?? "USD", statut: "definitif", releve_le: date, tentatives: ligne.tentatives + 1 })
        .eq("id", ligne.id);
      releves++;
      continue;
    }
    const tentatives = ligne.tentatives + 1;
    const trop = tentatives >= MAX_TENTATIVES || maintenant.getTime() - new Date(ligne.created_at).getTime() > DUREE_MAX_RELEVE_MS;
    await supabase
      .from("couts_messages")
      .update({ tentatives, ...(trop ? { statut: "estime", releve_le: date } : {}) })
      .eq("id", ligne.id);
  }
  return { releves };
}
