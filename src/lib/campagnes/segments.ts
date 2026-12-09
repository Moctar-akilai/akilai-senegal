import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_CONTACTS_SEGMENT, type FiltresSegment, type MotifExclusion } from "./segments-commun";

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

async function contactsAvecEtiquettes(supabase: SupabaseClient, gestionnaireId: string, etiquettes: string[]) {
  const ids = new Set<string>();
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

  if (filtres.telephones?.length) {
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
  if (filtres.etiquettes?.length) {
    const ids = await contactsAvecEtiquettes(supabase, gestionnaireId, filtres.etiquettes);
    selection = selection.filter((c) => ids.has(c.id));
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
