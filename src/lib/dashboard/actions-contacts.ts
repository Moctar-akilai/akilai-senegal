import { anonymiserClientsHubrise } from "@/lib/restaurant/hubrise/clients";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normaliserTelephone } from "@/lib/crm/import";
import {
  csvContacts,
  idsDuCompte,
  lignesExport,
  lireFiltresContacts,
  MAX_ETIQUETTES_CONTACT,
  nettoyerEtiquette,
  validerEtiquettes,
} from "@/lib/crm/contacts";
import { evaluerSegment } from "@/lib/campagnes/segments";
import { lireMemoire, validerResumeEntreprise } from "@/lib/contacts/memoire-commun";

// ============================================================================
// Contacts (refonte, étape 6, migration 041) : coordonnées, étiquettes de la
// fiche, actions groupées (étiquettes, segment statique, export CSV).
// Le gestionnaire vient de la session ; chaque requête filtre par
// gestionnaire_id et chaque id reçu est revérifié.
// ============================================================================

type Reponse<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

function erreur(message: string, status = 400) {
  return NextResponse.json<Reponse>({ ok: false, error: message }, { status });
}

function ok<T>(data: T) {
  return NextResponse.json<Reponse<T>>({ ok: true, data });
}

const ACTIONS = ["contact.supprimer", "contact.modifier", "contact.modifierResume", "contact.setEtiquettes", "contacts.etiquettesGroupees", "contacts.ajouterAuSegment", "contacts.exporter"];
export const MAX_SELECTION = 500;
const MAX_MEMBRES_SEGMENT = 10_000;

export function estActionContacts(action: string) {
  return ACTIONS.includes(action);
}

function lireIds(v: unknown, max = MAX_SELECTION): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) return null;
  const ids = [...new Set(v.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)))];
  return ids.length > 0 ? ids : null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function recompterSegment(supabase: SupabaseClient, gestionnaireId: string, segmentId: string) {
  const r = await evaluerSegment(supabase, gestionnaireId, { membresSegment: segmentId });
  const maintenant = new Date().toISOString();
  await supabase
    .from("segments_contacts")
    .update({ nb_contacts: r.retenus.length, calcule_le: maintenant, updated_at: maintenant })
    .eq("id", segmentId)
    .eq("gestionnaire_id", gestionnaireId);
}

// Pièces jointes reçues du contact (images, documents, vocaux) rangées sous
// {gestionnaire}/{contact}/ : effacées avec lui (au mieux, 1 000 fichiers).
async function supprimerMediasContact(supabase: SupabaseClient, g: string, contactId: string) {
  for (const bucket of ["medias-messages", "audios-whatsapp"]) {
    try {
      const { data } = await supabase.storage.from(bucket).list(`${g}/${contactId}`, { limit: 1000 });
      const chemins = (data ?? []).filter((f) => f.id).map((f) => `${g}/${contactId}/${f.name}`);
      if (chemins.length) await supabase.storage.from(bucket).remove(chemins);
    } catch (e) {
      console.error("[contacts] Médias non supprimés", { contact: contactId, bucket }, e);
    }
  }
}

export async function traiterActionContacts(action: string, body: Record<string, unknown>, gestionnaireId: string, supabase: SupabaseClient, acteur?: { id: string; role: "proprietaire" | "administrateur" }) {
  try {
    switch (action) {
      // --- Coordonnées de la fiche ---------------------------------------------
      // Résumé client (migration 058) modifié par l'entreprise sur la fiche :
      // il est donné tel quel à l'assistant ; vide = effacé.
      // Suppression d'un contact (fiche du CRM) : ses fiches clients HubRise
      // sont d'abord anonymisées chez HubRise (définitif) ; si HubRise ne
      // répond pas, rien n'est supprimé. Conversations, messages, membres de
      // segments et historique d'accord partent avec lui (cascade) ; commandes,
      // rendez-vous et demandes sont gardés sans lien vers le contact ; un STOP
      // reste enregistré par numéro.
      case "contact.supprimer": {
        // Rôle vérifié par la route (propriétaire ou administrateur).
        if (!acteur) return erreur("Seuls le propriétaire du compte et les administrateurs peuvent supprimer un contact.", 403);
        if (typeof body.id !== "string") return erreur("Requête invalide.");
        const { data: contact } = await supabase.from("contacts").select("id").eq("id", body.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
        if (!contact) return erreur("Contact introuvable.", 404);
        const bilan = { echecs: 0 };
        await anonymiserClientsHubrise(supabase, gestionnaireId, body.id, {}, bilan);
        if (bilan.echecs > 0) return erreur("Le contact n'a pas pu être anonymisé chez HubRise : rien n'a été supprimé. Réessayez dans quelques minutes.", 502);
        await supprimerMediasContact(supabase, gestionnaireId, body.id);
        const { error } = await supabase.from("contacts").delete().eq("id", body.id).eq("gestionnaire_id", gestionnaireId);
        if (error) {
          console.error("[contacts] Suppression impossible", { contact: body.id }, error);
          return erreur("Suppression impossible.", 500);
        }
        // Journal d'activité : qui, quand, quel contact (identifiant seul).
        const { error: errJournal } = await supabase.from("journal_activite").insert({ gestionnaire_id: gestionnaireId, utilisateur_id: acteur.id, role: acteur.role, action: "contact.supprimer", cible_type: "contact", cible_id: body.id });
        if (errJournal) console.error("[contacts] Journal d'activité non écrit", { contact: body.id }, errJournal);
        return ok({ supprime: true });
      }

      case "contact.modifierResume": {
        if (typeof body.id !== "string") return erreur("Requête invalide.");
        const v = validerResumeEntreprise(body.resume);
        if (!v.ok) return erreur(v.erreur);
        const { data: contact } = await supabase.from("contacts").select("id, memoire").eq("id", body.id).eq("gestionnaire_id", gestionnaireId).maybeSingle();
        if (!contact) return erreur("Contact introuvable.", 404);
        const memoire = lireMemoire((contact as { memoire?: unknown }).memoire);
        const { error } = await supabase
          .from("contacts")
          .update({ memoire: { ...memoire, resume: v.texte ? { texte: v.texte, le: new Date().toISOString(), source: "entreprise" } : null } })
          .eq("id", body.id)
          .eq("gestionnaire_id", gestionnaireId);
        if (error) {
          console.error("[contacts] Résumé non enregistré", { contact: body.id, code: error.code });
          return erreur("Le résumé n'a pas pu être enregistré.", 500);
        }
        return ok({ resume: v.texte });
      }
      case "contact.modifier": {
        if (typeof body.id !== "string") return erreur("Requête invalide.");
        const { data: contact } = await supabase
          .from("contacts")
          .select("id, telephone, canal_origine")
          .eq("id", body.id)
          .eq("gestionnaire_id", gestionnaireId)
          .maybeSingle();
        if (!contact) return erreur("Contact introuvable.", 404);
        const maj: Record<string, string | null> = {};
        if (body.nom !== undefined) {
          if (typeof body.nom !== "string" || body.nom.trim().length > 120) return erreur("Nom : 120 caractères au plus.");
          maj.nom = body.nom.trim() || null;
        }
        if (body.email !== undefined) {
          if (typeof body.email !== "string") return erreur("Requête invalide.");
          const email = body.email.trim();
          if (email && (email.length > 200 || !EMAIL.test(email))) return erreur("Adresse e-mail invalide.");
          maj.email = email || null;
        }
        if (body.telephone !== undefined) {
          if (typeof body.telephone !== "string") return erreur("Requête invalide.");
          const brut = body.telephone.trim();
          // Le numéro d'un contact WhatsApp est son identifiant sur le canal :
          // il ne change pas (l'historique et l'accord y sont attachés).
          const canalWhatsapp = (contact.canal_origine ?? "whatsapp") === "whatsapp";
          if (canalWhatsapp && contact.telephone && brut !== contact.telephone) {
            return erreur("Le numéro d'un contact WhatsApp ne peut pas être modifié : créez un nouveau contact.");
          }
          if (!canalWhatsapp || !contact.telephone) {
            if (brut) {
              const tel = normaliserTelephone(brut);
              if (!tel) return erreur("Numéro au format international, par exemple +221 77 123 45 67.");
              const { data: doublon } = await supabase
                .from("contacts")
                .select("id")
                .eq("gestionnaire_id", gestionnaireId)
                .eq("telephone", tel)
                .neq("id", contact.id)
                .limit(1);
              if (doublon?.length) return erreur("Un autre contact a déjà ce numéro.", 409);
              maj.telephone = tel;
            } else maj.telephone = null;
          }
        }
        if (Object.keys(maj).length === 0) return ok(undefined);
        const { error } = await supabase.from("contacts").update(maj).eq("id", contact.id).eq("gestionnaire_id", gestionnaireId);
        if (error?.code === "23505") return erreur("Un autre contact a déjà ce numéro.", 409);
        if (error) {
          console.error("[contacts] Modification impossible", { code: error.code });
          return erreur("Enregistrement impossible.", 500);
        }
        return ok(undefined);
      }

      // --- Étiquettes de la fiche -----------------------------------------------
      case "contact.setEtiquettes": {
        if (typeof body.id !== "string") return erreur("Requête invalide.");
        const etiquettes = validerEtiquettes(body.etiquettes);
        if (!etiquettes) return erreur(`${MAX_ETIQUETTES_CONTACT} étiquettes au plus, 30 caractères chacune.`);
        const { data, error } = await supabase
          .from("contacts")
          .update({ etiquettes })
          .eq("id", body.id)
          .eq("gestionnaire_id", gestionnaireId)
          .select("id");
        if (error) return erreur("Enregistrement impossible.", 500);
        if (!data?.length) return erreur("Contact introuvable.", 404);
        return ok({ etiquettes });
      }

      // --- Actions groupées -----------------------------------------------------
      case "contacts.etiquettesGroupees": {
        const ids = lireIds(body.ids);
        if (!ids) return erreur(`Sélectionnez de 1 à ${MAX_SELECTION} contacts.`);
        const etiquette = nettoyerEtiquette(body.etiquette);
        if (!etiquette) return erreur("Étiquette de 1 à 30 caractères.");
        const ajouter = body.operation === "ajouter";
        if (!ajouter && body.operation !== "retirer") return erreur("Requête invalide.");
        const { data, error } = await supabase.from("contacts").select("id, etiquettes").eq("gestionnaire_id", gestionnaireId).in("id", ids);
        if (error) return erreur("Lecture des contacts impossible.", 500);
        let modifies = 0;
        let pleins = 0;
        for (const c of (data ?? []) as { id: string; etiquettes: string[] | null }[]) {
          const actuelles = c.etiquettes ?? [];
          let nouvelles: string[];
          if (ajouter) {
            if (actuelles.includes(etiquette)) continue;
            if (actuelles.length >= MAX_ETIQUETTES_CONTACT) {
              pleins++;
              continue;
            }
            nouvelles = [...actuelles, etiquette];
          } else {
            if (!actuelles.includes(etiquette)) continue;
            nouvelles = actuelles.filter((e) => e !== etiquette);
          }
          const { error: err } = await supabase.from("contacts").update({ etiquettes: nouvelles }).eq("id", c.id).eq("gestionnaire_id", gestionnaireId);
          if (!err) modifies++;
        }
        // Retirer : l'étiquette disparaît aussi des conversations de ces contacts.
        if (!ajouter) {
          const { data: convs } = await supabase
            .from("conversations")
            .select("id, etiquettes")
            .eq("gestionnaire_id", gestionnaireId)
            .in("contact_id", ids)
            .contains("etiquettes", [etiquette]);
          for (const c of (convs ?? []) as { id: string; etiquettes: string[] }[]) {
            await supabase
              .from("conversations")
              .update({ etiquettes: c.etiquettes.filter((e) => e !== etiquette) })
              .eq("id", c.id)
              .eq("gestionnaire_id", gestionnaireId);
          }
        }
        return ok({ modifies, pleins });
      }

      case "contacts.ajouterAuSegment": {
        const ids = lireIds(body.ids);
        if (!ids) return erreur(`Sélectionnez de 1 à ${MAX_SELECTION} contacts.`);
        let segmentId: string;
        if (typeof body.segmentId === "string" && body.segmentId) {
          const { data: segment } = await supabase
            .from("segments_contacts")
            .select("id, type")
            .eq("id", body.segmentId)
            .eq("gestionnaire_id", gestionnaireId)
            .maybeSingle();
          if (!segment) return erreur("Segment introuvable.", 404);
          if (segment.type !== "statique") return erreur("Un segment dynamique se met à jour tout seul : choisissez un segment statique.");
          segmentId = segment.id as string;
        } else {
          const nom = typeof body.nom === "string" ? body.nom.trim() : "";
          if (!nom || nom.length > 80) return erreur("Donnez un nom au segment (80 caractères au plus).");
          const { data, error } = await supabase
            .from("segments_contacts")
            .insert({ gestionnaire_id: gestionnaireId, nom, type: "statique", filtres: {}, nb_contacts: 0 })
            .select("id")
            .single();
          if (error || !data) return erreur("Création du segment impossible.", 500);
          segmentId = data.id as string;
        }
        const { count } = await supabase
          .from("segments_membres")
          .select("contact_id", { count: "exact", head: true })
          .eq("segment_id", segmentId)
          .eq("gestionnaire_id", gestionnaireId);
        const valides = await idsDuCompte(supabase, gestionnaireId, ids);
        if ((count ?? 0) + valides.length > MAX_MEMBRES_SEGMENT) return erreur(`Un segment statique compte ${MAX_MEMBRES_SEGMENT} contacts au plus.`);
        const { error } = await supabase
          .from("segments_membres")
          .upsert(
            valides.map((contact_id) => ({ segment_id: segmentId, contact_id, gestionnaire_id: gestionnaireId })),
            { onConflict: "segment_id,contact_id", ignoreDuplicates: true }
          );
        if (error) {
          console.error("[contacts] Ajout au segment impossible", { code: error.code });
          return erreur("Ajout au segment impossible.", 500);
        }
        await recompterSegment(supabase, gestionnaireId, segmentId);
        return ok({ segmentId, ajoutes: valides.length });
      }

      case "contacts.exporter": {
        const ids = body.ids === undefined || body.ids === null ? null : lireIds(body.ids, 5000);
        if (body.ids && !ids) return erreur("Sélection invalide.");
        const filtres = lireFiltresContacts((body.filtres ?? {}) as Record<string, string>);
        const lignes = await lignesExport(supabase, gestionnaireId, filtres, ids);
        return ok({ csv: csvContacts(lignes), nombre: lignes.length });
      }

      default:
        return erreur("Action inconnue.");
    }
  } catch (e) {
    console.error("[dashboard/write] contacts", { action, erreur: (e as Error)?.name });
    return erreur("Une erreur est survenue. Réessayez dans un instant.", 500);
  }
}
