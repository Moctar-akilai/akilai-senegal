// Mémoire client côté serveur (migration 057) : lecture et écritures de
// contacts.memoire et du nom du contact. Toujours filtré par gestionnaire.
import type { SupabaseClient } from "@supabase/supabase-js";
import { anonymiserClientsHubrise } from "@/lib/restaurant/hubrise/clients";
import {
  adresseMemoireDepuis,
  ajouterPreferences,
  lireMemoire,
  memoireApresOubli,
  prenomPlausible,
  type MemoireContact,
  type TypePreference,
} from "./memoire-commun";

export async function lireMemoireContact(supabase: SupabaseClient, gestionnaireId: string, contactId: string): Promise<MemoireContact> {
  const { data } = await supabase.from("contacts").select("memoire").eq("id", contactId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return lireMemoire((data as { memoire?: unknown } | null)?.memoire);
}

export async function ecrireMemoire(supabase: SupabaseClient, gestionnaireId: string, contactId: string, memoire: MemoireContact) {
  const { error } = await supabase.from("contacts").update({ memoire }).eq("id", contactId).eq("gestionnaire_id", gestionnaireId);
  if (error) console.error("[memoire] Mémoire du contact non enregistrée", { contact: contactId, code: error.code });
}

// Dernière adresse de livraison confirmée.
export async function enregistrerAdresseHabituelle(
  supabase: SupabaseClient,
  gestionnaireId: string,
  contactId: string,
  adresse: { texte: string | null; quartier: string | null; code_postal: string | null; ville?: string | null; latitude: number | null; longitude: number | null },
  maintenant: Date = new Date()
) {
  const a = adresseMemoireDepuis(adresse, maintenant);
  if (!a) return;
  const memoire = await lireMemoireContact(supabase, gestionnaireId, contactId);
  await ecrireMemoire(supabase, gestionnaireId, contactId, { ...memoire, adresse: a });
}

export async function ajouterPreferencesContact(
  supabase: SupabaseClient,
  gestionnaireId: string,
  contactId: string,
  preferences: { texte: string; type: TypePreference }[],
  maintenant: Date = new Date()
): Promise<MemoireContact> {
  const memoire = await lireMemoireContact(supabase, gestionnaireId, contactId);
  const nouvelle = ajouterPreferences(memoire, preferences, maintenant);
  await ecrireMemoire(supabase, gestionnaireId, contactId, nouvelle);
  return nouvelle;
}

// « Oublie mes informations » : adresse, préférences et commande habituelle
// effacées ; les commandes restent pour l'entreprise.
export async function oublierInformationsContact(supabase: SupabaseClient, gestionnaireId: string, contactId: string, maintenant: Date = new Date()) {
  await ecrireMemoire(supabase, gestionnaireId, contactId, memoireApresOubli(maintenant));
  // Panier en cours : l'adresse mémorisée de la conversation est retirée aussi.
  await supabase
    .from("restaurant_paniers")
    .update({ adresse: null, recap_empreinte: null, recap_le: null })
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .eq("statut", "actif");
  // Fiches client transmises à HubRise : anonymisées chez HubRise (RGPD,
  // Integration Guide). Une panne n'empêche pas l'oubli dans AkilAI.
  await anonymiserClientsHubrise(supabase, gestionnaireId, contactId).catch((erreur) => console.error("[memoire] Anonymisation HubRise", { contact: contactId, erreur: (erreur as Error)?.name }));
}

// Nom du contact : depuis le profil WhatsApp (seulement si le contact n'a pas
// encore de nom et que le profil ressemble à un prénom), ou donné par le
// client (remplace le nom de profil, jamais un nom saisi par l'entreprise).
export async function nommerContact(
  supabase: SupabaseClient,
  gestionnaireId: string,
  contactId: string,
  nomBrut: string,
  source: "profil_whatsapp" | "client"
): Promise<string | null> {
  const nom = source === "profil_whatsapp" ? prenomPlausible(nomBrut) : nomBrut.trim().slice(0, 80) || null;
  if (!nom) return null;
  const { data } = await supabase.from("contacts").select("nom, memoire").eq("id", contactId).eq("gestionnaire_id", gestionnaireId).maybeSingle();
  const ligne = data as { nom: string | null; memoire: unknown } | null;
  if (!ligne) return null;
  const memoire = lireMemoire(ligne.memoire);
  const remplacable = !ligne.nom || (source === "client" && memoire.nom_source === "profil_whatsapp");
  if (!remplacable) return ligne.nom;
  const { error } = await supabase
    .from("contacts")
    .update({ nom, memoire: { ...memoire, nom_source: source } })
    .eq("id", contactId)
    .eq("gestionnaire_id", gestionnaireId);
  if (error) {
    console.error("[memoire] Nom du contact non enregistré", { contact: contactId, code: error.code });
    return ligne.nom;
  }
  return nom;
}
