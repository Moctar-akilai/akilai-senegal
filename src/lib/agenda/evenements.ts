import type { SupabaseClient } from "@supabase/supabase-js";
import { origineRendezVous, statutRendezVous, type EvenementAgenda, type RappelAgenda } from "./agenda-commun";

// ============================================================================
// Agenda (refonte, étape 7) : complète les événements lus chez Google avec
// les lignes rendez_vous du compte (origine, statut, déplacements, contact,
// dernière conversation, rappels). Un rendez-vous annulé n'est plus dans
// Google : il est ajouté depuis la table, en lecture seule. Toutes les
// requêtes filtrent par gestionnaire_id.
// ============================================================================

type LigneRdv = {
  id: string;
  evenement_id: string;
  contact_id: string | null;
  titre: string | null;
  debut: string;
  fin: string | null;
  statut: string;
  source: string;
  nb_deplacements: number | null;
};

export async function enrichirEvenements(
  supabase: SupabaseClient,
  gestionnaireId: string,
  evenements: EvenementAgenda[],
  debut: string,
  fin: string
): Promise<EvenementAgenda[]> {
  const ids = evenements.map((e) => e.id);
  const colonnes = "id, evenement_id, contact_id, titre, debut, fin, statut, source, nb_deplacements";
  const [{ data: lies }, { data: annules }] = await Promise.all([
    ids.length
      ? supabase.from("rendez_vous").select(colonnes).eq("gestionnaire_id", gestionnaireId).eq("fournisseur", "google_calendar").in("evenement_id", ids)
      : Promise.resolve({ data: [] as LigneRdv[] }),
    supabase
      .from("rendez_vous")
      .select(colonnes)
      .eq("gestionnaire_id", gestionnaireId)
      .eq("statut", "annule")
      .gte("debut", debut)
      .lt("debut", fin)
      .limit(200),
  ]);

  const parEvenement = new Map<string, LigneRdv>();
  for (const l of (lies ?? []) as LigneRdv[]) parEvenement.set(l.evenement_id, l);
  const annulesHorsGoogle = ((annules ?? []) as LigneRdv[]).filter((l) => !ids.includes(l.evenement_id));
  const lignes = [...parEvenement.values(), ...annulesHorsGoogle];

  const contactIds = [...new Set(lignes.map((l) => l.contact_id).filter((x): x is string => !!x))];
  const rdvIds = lignes.map((l) => l.id);
  const [{ data: contacts }, { data: conversations }, { data: rappels }] = await Promise.all([
    contactIds.length
      ? supabase.from("contacts").select("id, nom, telephone").eq("gestionnaire_id", gestionnaireId).in("id", contactIds)
      : Promise.resolve({ data: [] }),
    contactIds.length
      ? supabase
          .from("conversations")
          .select("id, contact_id, dernier_message_le")
          .eq("gestionnaire_id", gestionnaireId)
          .in("contact_id", contactIds)
          .order("dernier_message_le", { ascending: false, nullsFirst: false })
          .limit(500)
      : Promise.resolve({ data: [] }),
    rdvIds.length
      ? supabase
          .from("envois_automatiques")
          .select("rendez_vous_id, statut, prevu_le, envoye_le, motif")
          .eq("gestionnaire_id", gestionnaireId)
          .in("rendez_vous_id", rdvIds)
          .order("prevu_le", { ascending: true })
      : Promise.resolve({ data: [] }),
  ]);

  const contactParId = new Map(((contacts ?? []) as { id: string; nom: string | null; telephone: string | null }[]).map((c) => [c.id, c]));
  const conversationParContact = new Map<string, string>();
  for (const c of (conversations ?? []) as { id: string; contact_id: string }[]) {
    if (!conversationParContact.has(c.contact_id)) conversationParContact.set(c.contact_id, c.id);
  }
  const rappelsParRdv = new Map<string, RappelAgenda[]>();
  for (const r of (rappels ?? []) as { rendez_vous_id: string; statut: string; prevu_le: string; envoye_le: string | null; motif: string | null }[]) {
    rappelsParRdv.set(r.rendez_vous_id, [...(rappelsParRdv.get(r.rendez_vous_id) ?? []), { statut: r.statut, prevuLe: r.prevu_le, envoyeLe: r.envoye_le, motif: r.motif }]);
  }

  const completer = (e: EvenementAgenda, l: LigneRdv | undefined): EvenementAgenda => {
    if (!l) return { ...e, origine: "google", statut: "confirme" };
    const contact = l.contact_id ? contactParId.get(l.contact_id) ?? null : null;
    return {
      ...e,
      origine: origineRendezVous(l),
      statut: statutRendezVous(l),
      nbDeplacements: l.nb_deplacements ?? 0,
      contact,
      conversationId: l.contact_id ? conversationParContact.get(l.contact_id) ?? null : null,
      rappels: rappelsParRdv.get(l.id) ?? [],
    };
  };

  return [
    ...evenements.map((e) => completer(e, parEvenement.get(e.id))),
    ...annulesHorsGoogle.map((l) =>
      completer({ id: `annule:${l.id}`, titre: l.titre || "Rendez-vous", debut: l.debut, fin: l.fin ?? l.debut, description: null, lieu: null }, l)
    ),
  ];
}
