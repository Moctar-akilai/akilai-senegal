import type { SupabaseClient } from "@supabase/supabase-js";
import { contactDansSegment, MAX_CONTACTS_SEGMENT, validerFiltres, type FicheSegment, type FiltresSegment, type MotifExclusion } from "./segments-commun";
import { contactsDuCritere, type CommandeFidelite, type FiltreRestaurant } from "@/lib/restaurant/fidelisation-commun";

export * from "./segments-commun";

// ============================================================================
// Évaluation d'un segment : contacts retenus pour une campagne WhatsApp et
// contacts exclus, avec le motif.
//
// - Règle 5 de CLAUDE.md : une campagne ne part que vers des contacts dont
//   l'accord est enregistré (« oui »), quel que soit le modèle ; un contact
//   désinscrit (STOP, exclusions_whatsapp) ou sans numéro est exclu.
// - Ces exclusions sont recalculées au moment de CHAQUE envoi (campagnes.ts),
//   pas seulement à la création.
// ============================================================================

export type ContactSegment = {
  id: string;
  nom: string | null;
  telephone: string | null;
  email: string | null;
  consentement_marketing: string | null;
};

export type ResultatSegment = {
  retenus: ContactSegment[];
  exclus: { contact: ContactSegment; motif: MotifExclusion }[];
  total: number;
  tronque: boolean;
};

const PAGE = 1000;
const TRANCHE_IN = 150;
const COLONNES = "id, nom, telephone, email, consentement_marketing";

// Motif d'exclusion d'un contact (null : retenu).
export function motifExclusion(contact: Pick<ContactSegment, "telephone" | "consentement_marketing">, exclus: Set<string>): MotifExclusion | null {
  if (!contact.telephone) return "sans_telephone";
  if (exclus.has(contact.telephone)) return "stop";
  if (contact.consentement_marketing !== "oui") return "sans_accord";
  return null;
}

export async function lireExclusions(supabase: SupabaseClient, gestionnaireId: string): Promise<Set<string>> {
  const tels = new Set<string>();
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabase
      .from("exclusions_whatsapp")
      .select("telephone")
      .eq("gestionnaire_id", gestionnaireId)
      .order("telephone", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) throw new Error(`Lecture des exclusions impossible (${error.code ?? "?"})`);
    const lignes = (data ?? []) as { telephone: string }[];
    lignes.forEach((l) => tels.add(l.telephone));
    if (lignes.length < PAGE) break;
  }
  return tels;
}

// Contacts portant une des étiquettes, sur leur fiche (migration 041) ou sur
// une de leurs conversations (étiquettes de la boîte de réception).
async function contactsAvecEtiquettes(supabase: SupabaseClient, gestionnaireId: string, etiquettes: string[]) {
  const ids = new Set<string>();
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabase
      .from("contacts")
      .select("id")
      .eq("gestionnaire_id", gestionnaireId)
      .overlaps("etiquettes", etiquettes)
      .order("id", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) throw new Error(`Lecture des étiquettes impossible (${error.code ?? "?"})`);
    const lignes = (data ?? []) as { id: string }[];
    lignes.forEach((l) => ids.add(l.id));
    if (lignes.length < PAGE) break;
  }
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabase
      .from("conversations")
      .select("contact_id")
      .eq("gestionnaire_id", gestionnaireId)
      .overlaps("etiquettes", etiquettes)
      .order("id", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) throw new Error(`Lecture des étiquettes impossible (${error.code ?? "?"})`);
    const lignes = (data ?? []) as { contact_id: string }[];
    lignes.forEach((l) => ids.add(l.contact_id));
    if (lignes.length < PAGE) break;
  }
  return ids;
}

// Contacts ayant au moins un rendez-vous (prévu ou passé, hors annulés),
// séparés entre à venir et passés.
export async function contactsAvecRendezVous(supabase: SupabaseClient, gestionnaireId: string, maintenant: Date) {
  const aVenir = new Set<string>();
  const passes = new Set<string>();
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabase
      .from("rendez_vous")
      .select("contact_id, debut, statut")
      .eq("gestionnaire_id", gestionnaireId)
      .not("contact_id", "is", null)
      .neq("statut", "annule")
      .order("id", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) throw new Error(`Lecture des rendez-vous impossible (${error.code ?? "?"})`);
    const lignes = (data ?? []) as { contact_id: string; debut: string; statut: string }[];
    for (const l of lignes) (new Date(l.debut).getTime() >= maintenant.getTime() ? aVenir : passes).add(l.contact_id);
    if (lignes.length < PAGE) break;
  }
  return { aVenir, passes };
}

// Commandes d'un établissement (segments du Restaurant, R4), toutes dates.
export async function commandesFidelite(supabase: SupabaseClient, gestionnaireId: string, etablissementId: string): Promise<CommandeFidelite[]> {
  const lignes: CommandeFidelite[] = [];
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabase
      .from("restaurant_commandes")
      .select("contact_id, etablissement_id, statut, total, created_at")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("etablissement_id", etablissementId)
      .not("contact_id", "is", null)
      .order("id", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) throw new Error(`Lecture des commandes impossible (${error.code ?? "?"})`);
    const page = ((data ?? []) as CommandeFidelite[]).map((c) => ({ ...c, total: Number(c.total) }));
    lignes.push(...page);
    if (page.length < PAGE || lignes.length >= 100_000) break;
  }
  return lignes;
}

export async function contactsRestaurant(supabase: SupabaseClient, gestionnaireId: string, f: FiltreRestaurant, maintenant: Date) {
  return contactsDuCritere(await commandesFidelite(supabase, gestionnaireId, f.etablissementId), f, maintenant);
}

// Membres d'un segment statique.
export async function membresSegment(supabase: SupabaseClient, gestionnaireId: string, segmentId: string) {
  const ids: string[] = [];
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabase
      .from("segments_membres")
      .select("contact_id")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("segment_id", segmentId)
      .order("contact_id", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) throw new Error(`Lecture du segment impossible (${error.code ?? "?"})`);
    const lignes = (data ?? []) as { contact_id: string }[];
    ids.push(...lignes.map((l) => l.contact_id));
    if (lignes.length < PAGE) break;
  }
  return ids;
}

// Segments dont un contact fait partie (panneau de la boîte de réception et
// fiche contact) : mêmes règles que les campagnes, segments statiques
// compris. Étiquettes = celles de la fiche et de ses conversations.
export async function segmentsDuContact(
  supabase: SupabaseClient,
  gestionnaireId: string,
  contactId: string,
  contact: FicheSegment & { etiquettes?: string[] | null },
  maintenant: Date = new Date()
): Promise<{ id: string; nom: string; type: string }[]> {
  const [{ data: segments }, { data: conversations }, { data: membres }, { data: rdv }, { data: commandes }] = await Promise.all([
    supabase.from("segments_contacts").select("id, nom, type, filtres").eq("gestionnaire_id", gestionnaireId).order("nom", { ascending: true }).limit(100),
    supabase.from("conversations").select("etiquettes").eq("gestionnaire_id", gestionnaireId).eq("contact_id", contactId).limit(50),
    supabase.from("segments_membres").select("segment_id").eq("gestionnaire_id", gestionnaireId).eq("contact_id", contactId).limit(200),
    supabase.from("rendez_vous").select("debut").eq("gestionnaire_id", gestionnaireId).eq("contact_id", contactId).neq("statut", "annule").limit(200),
    supabase.from("restaurant_commandes").select("etablissement_id, statut, total, created_at").eq("gestionnaire_id", gestionnaireId).eq("contact_id", contactId).order("created_at", { ascending: false }).limit(500),
  ]);
  const etiquettes = [...new Set([...(contact.etiquettes ?? []), ...((conversations ?? []) as { etiquettes: string[] | null }[]).flatMap((c) => c.etiquettes ?? [])])];
  const debuts = ((rdv ?? []) as { debut: string }[]).map((r) => new Date(r.debut).getTime());
  const infos = {
    membreDe: ((membres ?? []) as { segment_id: string }[]).map((m) => m.segment_id),
    rendezVous: { aVenir: debuts.some((t) => t >= maintenant.getTime()), passe: debuts.some((t) => t < maintenant.getTime()) },
    commandes: ((commandes ?? []) as { etablissement_id: string; statut: string; total: number; created_at: string }[]).map((c) => ({ ...c, total: Number(c.total) })),
  };
  return ((segments ?? []) as { id: string; nom: string; type: string | null; filtres: unknown }[])
    .filter((s) => {
      try {
        const filtres: FiltresSegment = s.type === "statique" ? { membresSegment: s.id } : validerFiltres(s.filtres);
        return contactDansSegment(contact, filtres, etiquettes, maintenant, infos);
      } catch {
        return false;
      }
    })
    .map((s) => ({ id: s.id, nom: s.nom, type: s.type ?? "dynamique" }));
}

function requeteContacts(supabase: SupabaseClient, gestionnaireId: string, f: FiltresSegment, maintenant: Date) {
  let q = supabase.from("contacts").select(COLONNES).eq("gestionnaire_id", gestionnaireId);
  if (f.consentement?.length) q = q.in("consentement_marketing", f.consentement);
  if (f.statuts?.length) q = q.in("statut", f.statuts);
  if (f.canaux?.length) {
    // Les contacts sans canal d'origine sont des contacts WhatsApp (avant la
    // migration 028).
    q = f.canaux.includes("whatsapp")
      ? q.or(`canal_origine.is.null,canal_origine.in.(${f.canaux.join(",")})`)
      : q.in("canal_origine", f.canaux);
  }
  if (f.importe === true || f.importe === false) q = q.eq("importe", f.importe);
  if (f.nomContient) q = q.ilike("nom", `%${f.nomContient.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
  if (f.avecEmail) q = q.not("email", "is", null);
  if (f.dernierMessage) {
    const limite = new Date(maintenant.getTime() - f.dernierMessage.jours * 24 * 3600 * 1000).toISOString();
    q = f.dernierMessage.mode === "moins_de" ? q.gte("derniere_interaction", limite) : q.lt("derniere_interaction", limite);
  }
  return q;
}

export async function evaluerSegment(
  supabase: SupabaseClient,
  gestionnaireId: string,
  filtres: FiltresSegment,
  maintenant: Date = new Date()
): Promise<ResultatSegment> {
  const contacts: ContactSegment[] = [];
  let tronque = false;

  if (filtres.membresSegment) {
    const ids = await membresSegment(supabase, gestionnaireId, filtres.membresSegment);
    for (let i = 0; i < ids.length; i += TRANCHE_IN) {
      const { data, error } = await requeteContacts(supabase, gestionnaireId, filtres, maintenant).in("id", ids.slice(i, i + TRANCHE_IN));
      if (error) throw new Error(`Lecture des contacts impossible (${error.code ?? "?"})`);
      contacts.push(...((data ?? []) as ContactSegment[]));
    }
  } else if (filtres.telephones?.length) {
    for (let i = 0; i < filtres.telephones.length; i += TRANCHE_IN) {
      const tranche = filtres.telephones.slice(i, i + TRANCHE_IN);
      const { data, error } = await requeteContacts(supabase, gestionnaireId, filtres, maintenant).in("telephone", tranche);
      if (error) throw new Error(`Lecture des contacts impossible (${error.code ?? "?"})`);
      contacts.push(...((data ?? []) as ContactSegment[]));
    }
  } else {
    for (let debut = 0; ; debut += PAGE) {
      const { data, error } = await requeteContacts(supabase, gestionnaireId, filtres, maintenant)
        .order("id", { ascending: true })
        .range(debut, debut + PAGE - 1);
      if (error) throw new Error(`Lecture des contacts impossible (${error.code ?? "?"})`);
      const lignes = (data ?? []) as ContactSegment[];
      contacts.push(...lignes);
      if (lignes.length < PAGE) break;
      if (contacts.length >= MAX_CONTACTS_SEGMENT) {
        tronque = true;
        break;
      }
    }
  }

  let selection = contacts;
  if (filtres.restaurant) {
    const ids = await contactsRestaurant(supabase, gestionnaireId, filtres.restaurant, maintenant);
    selection = selection.filter((c) => ids.has(c.id));
  }
  if (filtres.etiquettes?.length) {
    const ids = await contactsAvecEtiquettes(supabase, gestionnaireId, filtres.etiquettes);
    selection = selection.filter((c) => ids.has(c.id));
  }
  if (filtres.rendezVous) {
    const { aVenir, passes } = await contactsAvecRendezVous(supabase, gestionnaireId, maintenant);
    selection = selection.filter((c) =>
      filtres.rendezVous === "a_venir" ? aVenir.has(c.id) : filtres.rendezVous === "passe" ? passes.has(c.id) : !aVenir.has(c.id) && !passes.has(c.id)
    );
  }
  if (selection.length > MAX_CONTACTS_SEGMENT) {
    selection = selection.slice(0, MAX_CONTACTS_SEGMENT);
    tronque = true;
  }

  const exclusions = await lireExclusions(supabase, gestionnaireId);
  const retenus: ContactSegment[] = [];
  const exclus: ResultatSegment["exclus"] = [];
  const vus = new Set<string>();
  for (const c of selection) {
    if (vus.has(c.id)) continue;
    vus.add(c.id);
    const motif = motifExclusion(c, exclusions);
    if (motif) exclus.push({ contact: c, motif });
    else retenus.push(c);
  }
  return { retenus, exclus, total: retenus.length + exclus.length, tronque };
}

export function compterMotifs(exclus: ResultatSegment["exclus"]) {
  const r: Record<MotifExclusion, number> = { sans_accord: 0, stop: 0, sans_telephone: 0 };
  exclus.forEach((e) => r[e.motif]++);
  return r;
}
