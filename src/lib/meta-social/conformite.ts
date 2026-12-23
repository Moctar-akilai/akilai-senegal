import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { anonymiserClientsHubrise } from "@/lib/restaurant/hubrise/clients";
import type { SupabaseClient } from "@supabase/supabase-js";

// ============================================================================
// Rappels de conformité de l'app AkilAI Social :
// - /api/meta-social/deauthorize : la personne retire l'app de son compte
//   Facebook → jetons effacés, comptes « deconnecte », historique conservé ;
// - /api/meta-social/data-deletion : demande de suppression des données →
//   jetons, comptes Facebook/Instagram, conversations, commentaires, contacts
//   et médias issus de ces comptes supprimés ; réponse { url,
//   confirmation_code } et page publique /suppression-donnees/<code>.
// Les deux reçoivent un signed_request (base64url(signature).base64url(JSON))
// signé en HMAC-SHA256 avec META_SOCIAL_APP_SECRET, vérifié en temps
// constant. L'identifiant Meta n'est jamais journalisé ni stocké en clair
// dans les demandes (empreinte SHA-256).
// ============================================================================

export type RequeteSignee = { user_id: string; algorithm: string; issued_at?: number };

export function lireSignedRequest(signedRequest: string | null, secret = process.env.META_SOCIAL_APP_SECRET): RequeteSignee | null {
  if (!signedRequest || !secret) return null;
  const [signatureB64, payloadB64] = signedRequest.split(".", 2);
  if (!signatureB64 || !payloadB64) return null;
  const attendue = createHmac("sha256", secret).update(payloadB64).digest();
  const fournie = Buffer.from(signatureB64, "base64url");
  if (fournie.length !== attendue.length || !timingSafeEqual(fournie, attendue)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Partial<RequeteSignee>;
    if (String(payload.algorithm ?? "").toUpperCase() !== "HMAC-SHA256" || typeof payload.user_id !== "string" || !payload.user_id) {
      return null;
    }
    return payload as RequeteSignee;
  } catch {
    return null;
  }
}

// Le signed_request arrive en application/x-www-form-urlencoded.
export async function signedRequestDeLaRequete(request: Request) {
  const corps = await request.text().catch(() => "");
  return new URLSearchParams(corps).get("signed_request");
}

export function empreinteUtilisateur(userId: string) {
  return createHash("sha256").update(`meta-social:${userId}`).digest("hex");
}

export async function desautoriser(supabase: SupabaseClient, metaUserId: string) {
  const { data, error } = await supabase
    .from("channel_accounts")
    .update({ statut: "deconnecte", jeton_chiffre: null, meta_deconnecte_le: new Date().toISOString() })
    .eq("meta_user_id", metaUserId)
    .in("canal", ["facebook", "instagram"])
    .select("id");
  if (error) throw new Error(`Désautorisation impossible (${error.code ?? "?"})`);
  await supabase.from("meta_connexions_en_attente").delete().eq("meta_user_id", metaUserId);
  return ((data ?? []) as unknown[]).length;
}

async function viderDossier(supabase: SupabaseClient, bucket: string, dossier: string) {
  const { data } = await supabase.storage.from(bucket).list(dossier, { limit: 1000 });
  const fichiers = ((data ?? []) as { name: string }[]).map((f) => `${dossier}/${f.name}`);
  if (fichiers.length > 0) await supabase.storage.from(bucket).remove(fichiers);
}

export async function supprimerDonnees(supabase: SupabaseClient, metaUserId: string) {
  const bilan = { comptes: 0, conversations: 0, contacts: 0 };
  const { data: comptes, error } = await supabase
    .from("channel_accounts")
    .select("id, gestionnaire_id")
    .eq("meta_user_id", metaUserId)
    .in("canal", ["facebook", "instagram"]);
  if (error) throw new Error(`Lecture des comptes impossible (${error.code ?? "?"})`);
  const liste = (comptes ?? []) as { id: string; gestionnaire_id: string }[];
  const ids = liste.map((c) => c.id);

  if (ids.length > 0) {
    const { data: conversations } = await supabase
      .from("conversations")
      .select("id, gestionnaire_id, contact_id")
      .in("channel_account_id", ids);
    const convs = (conversations ?? []) as { id: string; gestionnaire_id: string; contact_id: string }[];

    for (const c of convs) await viderDossier(supabase, "medias-messages", `${c.gestionnaire_id}/sortants/${c.id}`);
    // Conversations (messages, notes et commentaires en cascade).
    if (convs.length > 0) {
      const { error: e } = await supabase.from("conversations").delete().in("id", convs.map((c) => c.id));
      if (e) throw new Error(`Suppression des conversations impossible (${e.code ?? "?"})`);
    }
    bilan.conversations = convs.length;

    // Contacts issus de Facebook / Instagram sans autre conversation.
    const contacts = [...new Map(convs.map((c) => [c.contact_id, c.gestionnaire_id])).entries()];
    for (const [contactId, gestionnaireId] of contacts) {
      const { count } = await supabase.from("conversations").select("id", { count: "exact", head: true }).eq("contact_id", contactId);
      if ((count ?? 0) > 0) continue;
      // Fiches clients HubRise éventuelles anonymisées avant la suppression.
      await anonymiserClientsHubrise(supabase, gestionnaireId, contactId).catch(() => undefined);
      const { data: supprime } = await supabase
        .from("contacts")
        .delete()
        .eq("id", contactId)
        .in("canal_origine", ["messenger", "facebook", "instagram"])
        .select("id");
      if (((supprime ?? []) as unknown[]).length === 0) continue;
      bilan.contacts++;
      await viderDossier(supabase, "medias-messages", `${gestionnaireId}/${contactId}`);
      await viderDossier(supabase, "audios-whatsapp", `${gestionnaireId}/${contactId}`);
    }

    const { error: e } = await supabase.from("channel_accounts").delete().in("id", ids);
    if (e) throw new Error(`Suppression des comptes impossible (${e.code ?? "?"})`);
    bilan.comptes = ids.length;
  }
  await supabase.from("meta_connexions_en_attente").delete().eq("meta_user_id", metaUserId);
  return bilan;
}

export function nouveauCodeConfirmation() {
  return randomBytes(9).toString("base64url");
}

export async function enregistrerDemandeSuppression(
  supabase: SupabaseClient,
  metaUserId: string,
  bilan: Record<string, number>
) {
  const code = nouveauCodeConfirmation();
  const { error } = await supabase.from("demandes_suppression_meta").insert({
    code,
    meta_user_empreinte: empreinteUtilisateur(metaUserId),
    statut: "terminee",
    bilan,
    terminee_le: new Date().toISOString(),
  });
  if (error) throw new Error(`Enregistrement de la demande impossible (${error.code ?? "?"})`);
  return code;
}

export function urlStatutSuppression(origine: string, code: string) {
  const base = (process.env.APP_URL ?? origine).replace(/\/$/, "");
  return `${base}/suppression-donnees/${encodeURIComponent(code)}`;
}
