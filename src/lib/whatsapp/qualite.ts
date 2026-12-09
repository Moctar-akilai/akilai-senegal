import type { SupabaseClient } from "@supabase/supabase-js";
import { creerClientSenders, type SenderTwilio } from "./twilio-senders";

// ============================================================================
// Limite d'envoi et note de qualité d'un numéro WhatsApp (migration 031).
//
// - Meta fixe la limite par portefeuille (business portfolio) depuis le
//   7 octobre 2025 : destinataires uniques hors fenêtre de 24 h, sur 24 h
//   glissantes (250, 2 000, 10 000, 100 000, illimité). Twilio l'expose en
//   texte dans properties.messaging_limit du Sender (« 10K Customers/24hr »).
// - Note de qualité : properties.quality_rating (HIGH, MEDIUM, LOW). Depuis le
//   même changement, une baisse ne réduit plus la limite, mais elle signale
//   des blocages ou signalements : une campagne en cours s'arrête.
// - Lecture seule (GET du Sender, jamais de modification), au plus une fois
//   toutes les 15 minutes par numéro (Twilio demande d'espacer les appels à
//   l'API Senders).
// ============================================================================

export const LIMITE_PAR_DEFAUT = 250;
export const INTERVALLE_LECTURE_MS = 15 * 60 * 1000;
const ILLIMITE = 1_000_000;

export type Qualite = "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN";

export function limiteDepuisTexte(texte: string | null | undefined): number | null {
  if (!texte) return null;
  const t = texte.toUpperCase().replace(/\s+/g, " ");
  if (t.includes("UNLIMITED") || t.includes("ILLIMIT")) return ILLIMITE;
  const m = /(\d+(?:[.,]\d+)?)\s*([KM])?/.exec(t);
  if (!m) return null;
  const base = Number(m[1].replace(",", "."));
  const facteur = m[2] === "K" ? 1000 : m[2] === "M" ? 1_000_000 : 1;
  const n = Math.round(base * facteur);
  return n > 0 ? n : null;
}

export function qualiteDepuisTexte(texte: string | null | undefined): Qualite | null {
  const t = (texte ?? "").toUpperCase();
  if (t === "HIGH" || t === "GREEN") return "HIGH";
  if (t === "MEDIUM" || t === "YELLOW") return "MEDIUM";
  if (t === "LOW" || t === "RED") return "LOW";
  if (t === "UNKNOWN") return "UNKNOWN";
  return null;
}

const RANG: Record<Qualite, number> = { HIGH: 3, MEDIUM: 2, LOW: 1, UNKNOWN: 0 };

// Baisse par rapport à la note du lancement, ou note basse.
export function qualiteEnBaisse(depart: string | null | undefined, actuelle: string | null | undefined) {
  const a = qualiteDepuisTexte(actuelle);
  if (!a || a === "UNKNOWN") return false;
  if (a === "LOW") return true;
  const d = qualiteDepuisTexte(depart);
  if (!d || d === "UNKNOWN") return false;
  return RANG[a] < RANG[d];
}

export const LIBELLE_QUALITE: Record<Qualite, string> = {
  HIGH: "Élevée",
  MEDIUM: "Moyenne",
  LOW: "Basse",
  UNKNOWN: "Inconnue",
};

export type CompteQualite = {
  id: string;
  twilio_sous_compte_sid: string | null;
  twilio_sender_sid: string | null;
  qualite_numero: string | null;
  limite_envoi: number | null;
  qualite_lue_le: string | null;
};

export const COLONNES_COMPTE_QUALITE = "id, twilio_sous_compte_sid, twilio_sender_sid, qualite_numero, limite_envoi, qualite_lue_le";

export type LecteurSender = (sousCompteSid: string, senderSid: string) => Promise<SenderTwilio | null>;

const lecteurParDefaut: LecteurSender = (sousCompte, sender) => creerClientSenders().lire(sousCompte, sender);

// Relit la note et la limite si la dernière lecture date de plus de 15 min.
// Ne lève jamais : en cas d'erreur, on garde les dernières valeurs connues.
export async function actualiserQualiteNumero(
  supabase: SupabaseClient,
  compte: CompteQualite,
  deps: { lireSender?: LecteurSender; maintenant?: Date; forcer?: boolean } = {}
): Promise<{ qualite: string | null; limite: number | null }> {
  const maintenant = deps.maintenant ?? new Date();
  const recent = compte.qualite_lue_le && maintenant.getTime() - new Date(compte.qualite_lue_le).getTime() < INTERVALLE_LECTURE_MS;
  if ((recent && !deps.forcer) || !compte.twilio_sous_compte_sid || !compte.twilio_sender_sid) {
    return { qualite: compte.qualite_numero, limite: compte.limite_envoi };
  }
  try {
    const sender = await (deps.lireSender ?? lecteurParDefaut)(compte.twilio_sous_compte_sid, compte.twilio_sender_sid);
    const texteLimite = sender?.properties?.messaging_limit ?? null;
    const qualite = qualiteDepuisTexte(sender?.properties?.quality_rating) ?? compte.qualite_numero;
    const limite = limiteDepuisTexte(texteLimite) ?? compte.limite_envoi;
    await supabase
      .from("channel_accounts")
      .update({
        qualite_numero: qualite,
        limite_envoi: limite,
        limite_envoi_texte: texteLimite ? texteLimite.slice(0, 60) : null,
        qualite_lue_le: maintenant.toISOString(),
      })
      .eq("id", compte.id);
    return { qualite, limite };
  } catch (erreur) {
    console.error("[qualite] Lecture du Sender impossible", { compte: compte.id, erreur: (erreur as Error)?.name });
    await supabase.from("channel_accounts").update({ qualite_lue_le: maintenant.toISOString() }).eq("id", compte.id);
    return { qualite: compte.qualite_numero, limite: compte.limite_envoi };
  }
}
