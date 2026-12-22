import type { SupabaseClient } from "@supabase/supabase-js";
import { compteEmetteur, envoyerTexteLibreWhatsApp, type DependancesEnvoi } from "@/lib/whatsapp/envoi";
import { creerContenuBrut } from "@/lib/whatsapp/modeles";
import type { Adresse } from "./adresses-commun";

// ============================================================================
// Carte de localisation native sur WhatsApp : contenu Twilio
// « twilio/location » (latitude, longitude, nom), créé une fois par adresse
// et par compte Twilio (sous-compte du client), gardé dans
// adresses_entreprise.contenus_localisation, puis envoyé comme message de
// session (fenêtre de 24 h, aucune approbation Meta nécessaire). Aucune API
// Google payante.
// ============================================================================

export async function envoyerCarteLocalisation(
  supabase: SupabaseClient,
  entree: { conversationId: string; from: string; to: string; adresse: Adresse },
  deps: DependancesEnvoi & { creerContenu?: typeof creerContenuBrut } = {}
) {
  const { adresse } = entree;
  if (adresse.latitude == null || adresse.longitude == null) return null;
  const compte = await compteEmetteur(supabase, entree.from);
  const cle = compte.type === "principal" ? "principal" : compte.accountSid;
  const { data } = await supabase.from("adresses_entreprise").select("contenus_localisation").eq("id", adresse.id).maybeSingle();
  const contenus = ((data as { contenus_localisation: Record<string, string> | null } | null)?.contenus_localisation ?? {}) as Record<string, string>;
  let contentSid = contenus[cle];
  if (!contentSid) {
    contentSid = await (deps.creerContenu ?? creerContenuBrut)(compte, {
      friendly_name: `akilai_localisation_${adresse.id.replace(/-/g, "").slice(0, 12)}`,
      language: "fr",
      types: { "twilio/location": { latitude: adresse.latitude, longitude: adresse.longitude, label: adresse.nom.slice(0, 60) } },
    });
    await supabase
      .from("adresses_entreprise")
      .update({ contenus_localisation: { ...contenus, [cle]: contentSid } })
      .eq("id", adresse.id);
  }
  return envoyerTexteLibreWhatsApp(
    {
      supabase,
      compte,
      conversationId: entree.conversationId,
      from: entree.from,
      to: entree.to,
      corps: `Localisation : ${adresse.nom}`,
      auteur: "ia",
      contentSid,
      metadonnees: { localisation: { adresse_id: adresse.id, carte: true } },
    },
    deps
  );
}
