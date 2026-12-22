import OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { debiterCredits, lireTarifs, rembourserCredits, tarifPour } from "@/lib/credits/credits";
import { lireFormulaire, validerValeur, type Formulaire, type ValeurDemande } from "./demandes-commun";

// ============================================================================
// Demandes qualifiées, côté serveur : lecture du formulaire, enregistrement
// d'une demande par l'assistant (outil enregistrer_demande), photos de la
// conversation jointes, description facultative des photos par l'IA
// (comptée en crédits), notification de l'équipe.
// ============================================================================

export const ACTION_DESCRIPTION_PHOTO = "ia_description_photo";
const MAX_PHOTOS_DEMANDE = 6;

export async function lireFormulaireDemande(supabase: SupabaseClient, gestionnaireId: string): Promise<Formulaire | null> {
  const { data } = await supabase
    .from("formulaires_demande")
    .select("nom, champs, message_confirmation, decrire_photos")
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  return lireFormulaire(data as Record<string, unknown> | null);
}

// Photos envoyées par le contact dans la conversation depuis la dernière
// demande enregistrée (ou les 7 derniers jours).
export async function photosRecentes(supabase: SupabaseClient, gestionnaireId: string, conversationId: string, maintenant: Date) {
  const { data: derniere } = await supabase
    .from("demandes")
    .select("created_at")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const depuis = (derniere as { created_at: string } | null)?.created_at ?? new Date(maintenant.getTime() - 7 * 86400000).toISOString();
  const { data } = await supabase
    .from("messages")
    .select("id, media_url, media_type")
    .eq("conversation_id", conversationId)
    .eq("direction", "entrant")
    .eq("type", "image")
    .not("media_url", "is", null)
    .gt("created_at", depuis)
    .order("created_at", { ascending: true })
    .limit(MAX_PHOTOS_DEMANDE);
  return ((data as { id: string; media_url: string; media_type: string | null }[] | null) ?? []).filter((m) => !m.media_url.startsWith("http"));
}

export type ResultatEnregistrement =
  | { ok: true; id: string; reference: string; photos: number }
  | { ok: false; erreur: string; manquants?: string[] };

export type DecrirePhoto = (url: string) => Promise<string>;

let client: OpenAI | null = null;
const decrireAvecOpenAi: DecrirePhoto = async (url) => {
  if (!client) client = new OpenAI();
  const r = await client.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: 120,
    messages: [
      { role: "system", content: "Décris en une ou deux phrases factuelles, en français, ce que montre cette photo envoyée par un client, pour aider une équipe à traiter sa demande. Pas de supposition sur la personne." },
      { role: "user", content: [{ type: "image_url", image_url: { url, detail: "low" } }] },
    ],
  });
  return r.choices[0]?.message?.content?.trim().slice(0, 600) ?? "";
};

export async function enregistrerDemande(
  supabase: SupabaseClient,
  entree: {
    gestionnaireId: string;
    contactId: string;
    conversationId: string;
    automatisationId?: string | null;
    canal?: string | null;
    contactNom?: string | null;
    formulaire: Formulaire;
    valeurs: unknown;
    resume: unknown;
    maintenant?: Date;
  },
  deps: { decrire?: DecrirePhoto } = {}
): Promise<ResultatEnregistrement> {
  const { formulaire } = entree;
  const maintenant = entree.maintenant ?? new Date();
  const brutes = entree.valeurs && typeof entree.valeurs === "object" ? (entree.valeurs as Record<string, unknown>) : {};
  const photos = await photosRecentes(supabase, entree.gestionnaireId, entree.conversationId, maintenant);
  const valeurs: ValeurDemande[] = [];
  const manquants: string[] = [];
  const erreurs: string[] = [];
  for (const champ of formulaire.champs) {
    if (champ.type === "photo") {
      if (photos.length > 0) valeurs.push({ cle: champ.cle, libelle: champ.libelle, type: "photo", valeur: `${photos.length} photo${photos.length > 1 ? "s" : ""}` });
      else if (champ.obligatoire) manquants.push(`${champ.libelle} (le contact doit envoyer la photo dans la conversation)`);
      continue;
    }
    const brut = brutes[champ.cle] ?? brutes[champ.libelle];
    if (brut === undefined || brut === null || String(brut).trim() === "") {
      if (champ.obligatoire) manquants.push(champ.libelle);
      continue;
    }
    const r = validerValeur(champ, brut);
    if ("erreur" in r) erreurs.push(r.erreur);
    else valeurs.push({ cle: champ.cle, libelle: champ.libelle, type: champ.type, valeur: r.valeur });
  }
  if (manquants.length > 0 || erreurs.length > 0) {
    return {
      ok: false,
      erreur: [manquants.length ? `Informations obligatoires manquantes : ${manquants.join(", ")}.` : "", erreurs.join(" ; ")].filter(Boolean).join(" "),
      manquants,
    };
  }
  const resume = typeof entree.resume === "string" ? entree.resume.trim().slice(0, 500) : "";
  const { data, error } = await supabase
    .from("demandes")
    .insert({
      gestionnaire_id: entree.gestionnaireId,
      contact_id: entree.contactId,
      conversation_id: entree.conversationId,
      automatisation_id: entree.automatisationId ?? null,
      canal: entree.canal ?? null,
      resume: resume || null,
      valeurs,
    })
    .select("id, reference")
    .single();
  if (error || !data) {
    console.error("[demandes] Demande non enregistrée", { code: error?.code });
    return { ok: false, erreur: "Enregistrement impossible pour le moment." };
  }
  const demande = data as { id: string; reference: string };

  if (photos.length > 0) {
    const lignes = photos.map((p) => ({ demande_id: demande.id, gestionnaire_id: entree.gestionnaireId, message_id: p.id, chemin: p.media_url, type_mime: p.media_type }));
    const { data: inserees } = await supabase.from("demandes_photos").insert(lignes).select("id, chemin");
    if (formulaire.decrire_photos && inserees) await decrirePhotos(supabase, entree.gestionnaireId, inserees as { id: string; chemin: string }[], deps.decrire ?? decrireAvecOpenAi);
  }

  const qui = entree.contactNom?.trim() || "Un contact";
  const { error: errNotif } = await supabase.from("notifications").insert({
    gestionnaire_id: entree.gestionnaireId,
    type: "nouvelle_demande",
    titre: `Nouvelle demande : ${formulaire.nom}`.slice(0, 120),
    message: `${qui} a fait une demande (référence ${demande.reference})${resume ? ` : ${resume}` : "."}`.slice(0, 1000),
    lien: `/dashboard/demandes/${demande.id}`,
  });
  if (errNotif) console.error("[demandes] Notification non créée", { demande: demande.id, code: errNotif.code });
  console.info("[demandes] Demande enregistrée par l'assistant", { demande: demande.id, photos: photos.length });
  return { ok: true, id: demande.id, reference: demande.reference, photos: photos.length };
}

// Option « décrire les photos » : une description courte par photo, débitée
// en crédits (rendus si l'appel échoue).
async function decrirePhotos(supabase: SupabaseClient, gestionnaireId: string, photos: { id: string; chemin: string }[], decrire: DecrirePhoto) {
  const tarif = tarifPour(await lireTarifs(supabase, ACTION_DESCRIPTION_PHOTO), null, "*");
  const montant = tarif ? Number(tarif.credits) : 0;
  await Promise.all(
    photos.map(async (photo) => {
      const debit = await debiterCredits(supabase, {
        gestionnaireId,
        montant,
        motif: "Description d'une photo de demande",
        module: "ia",
        action: ACTION_DESCRIPTION_PHOTO,
        referenceType: ACTION_DESCRIPTION_PHOTO,
        referenceId: photo.id,
      });
      if (!debit.autorise) return;
      try {
        const { data } = await supabase.storage.from("medias-messages").createSignedUrl(photo.chemin, 600);
        if (!data?.signedUrl) throw new Error("url");
        const description = await decrire(data.signedUrl);
        if (description) await supabase.from("demandes_photos").update({ description_ia: description }).eq("id", photo.id);
      } catch (erreur) {
        console.error("[demandes] Description de photo impossible", { photo: photo.id, erreur: (erreur as Error)?.name });
        await rembourserCredits(supabase, { gestionnaireId, referenceType: ACTION_DESCRIPTION_PHOTO, referenceId: photo.id, motif: "Description de photo en échec : crédits rendus" });
      }
    })
  );
}
