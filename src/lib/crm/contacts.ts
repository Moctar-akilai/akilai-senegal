import type { SupabaseClient } from "@supabase/supabase-js";
import { evaluerSegment, lireExclusions, membresSegment } from "@/lib/campagnes/segments";
import { validerFiltres, type FiltresSegment } from "@/lib/campagnes/segments-commun";
import {
  accordAffiche,
  LIBELLE_CANAL_CONTACT,
  MAX_CONTACTS_AFFICHES,
  sourceContact,
  type AccordAffiche,
  type CanalContact,
  type FiltresContacts,
  type LigneExport,
} from "./contacts-commun";

export * from "./contacts-commun";

// ============================================================================
// Tableau des contacts (CRM natif) : lecture filtrée et triée, canaux et
// étiquettes de chaque contact, export CSV. Toujours filtré par
// gestionnaire_id (client service_role).
// ============================================================================

const COLONNES =
  "id, nom, telephone, email, identifiant_externe, nom_utilisateur, canal_origine, importe, derniere_interaction, premiere_interaction, consentement_marketing, etiquettes";

type LigneBrute = {
  id: string;
  nom: string | null;
  telephone: string | null;
  email: string | null;
  identifiant_externe: string | null;
  nom_utilisateur: string | null;
  canal_origine: string | null;
  importe: boolean | null;
  derniere_interaction: string | null;
  premiere_interaction: string | null;
  consentement_marketing: string | null;
  etiquettes: string[] | null;
};

export type ContactListe = {
  id: string;
  nom: string | null;
  telephone: string | null;
  identifiant: string | null;
  email: string | null;
  canaux: CanalContact[];
  accord: AccordAffiche;
  etiquettes: string[];
  derniereInteraction: string | null;
  source: string;
};

const JOUR = 24 * 3600 * 1000;
const TRANCHE = 150;

function echapper(v: string) {
  return v.replace(/[%_\\,()]/g, (c) => `\\${c}`);
}

// Contacts (ids) d'un segment, quel que soit leur accord : le tableau montre
// tout le monde ; l'accord est réappliqué à l'envoi d'une campagne.
async function idsDuSegment(supabase: SupabaseClient, gestionnaireId: string, segmentId: string) {
  const { data } = await supabase
    .from("segments_contacts")
    .select("id, type, filtres")
    .eq("id", segmentId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  const segment = data as { id: string; type: string | null; filtres: unknown } | null;
  if (!segment) return [];
  if (segment.type === "statique") return membresSegment(supabase, gestionnaireId, segment.id);
  let filtres: FiltresSegment;
  try {
    filtres = validerFiltres(segment.filtres);
  } catch {
    return [];
  }
  const r = await evaluerSegment(supabase, gestionnaireId, filtres);
  return [...r.retenus, ...r.exclus.map((e) => e.contact)].map((c) => c.id);
}

// Contacts portant l'étiquette (fiche ou conversation).
async function idsAvecEtiquette(supabase: SupabaseClient, gestionnaireId: string, etiquette: string) {
  const ids = new Set<string>();
  const [{ data: c }, { data: conv }] = await Promise.all([
    supabase.from("contacts").select("id").eq("gestionnaire_id", gestionnaireId).contains("etiquettes", [etiquette]).limit(10_000),
    supabase.from("conversations").select("contact_id").eq("gestionnaire_id", gestionnaireId).contains("etiquettes", [etiquette]).limit(10_000),
  ]);
  ((c ?? []) as { id: string }[]).forEach((l) => ids.add(l.id));
  ((conv ?? []) as { contact_id: string }[]).forEach((l) => ids.add(l.contact_id));
  return [...ids];
}

function requete(supabase: SupabaseClient, gestionnaireId: string, f: FiltresContacts, exclusions: string[], maintenant: Date) {
  let q = supabase.from("contacts").select(COLONNES, { count: "exact" }).eq("gestionnaire_id", gestionnaireId);
  if (f.q) {
    const t = echapper(f.q);
    q = q.or(`nom.ilike.%${t}%,telephone.ilike.%${t}%,email.ilike.%${t}%,nom_utilisateur.ilike.%${t}%`);
  }
  if (f.canal) q = f.canal === "whatsapp" ? q.or("canal_origine.is.null,canal_origine.eq.whatsapp") : q.eq("canal_origine", f.canal);
  if (f.accord === "accepte") {
    q = q.eq("consentement_marketing", "oui");
    if (exclusions.length) q = q.not("telephone", "in", `(${exclusions.map((t) => `"${t}"`).join(",")})`);
  } else if (f.accord === "refuse") {
    q = exclusions.length
      ? q.or(`consentement_marketing.eq.non,telephone.in.(${exclusions.map((t) => `"${t}"`).join(",")})`)
      : q.eq("consentement_marketing", "non");
  } else if (f.accord === "inconnu") {
    q = q.or("consentement_marketing.is.null,consentement_marketing.eq.inconnu");
    if (exclusions.length) q = q.not("telephone", "in", `(${exclusions.map((t) => `"${t}"`).join(",")})`);
  }
  if (f.interaction) {
    const jours = f.interaction === "7j" ? 7 : f.interaction === "30j" ? 30 : 90;
    const limite = new Date(maintenant.getTime() - jours * JOUR).toISOString();
    q = f.interaction === "plus90" ? q.lt("derniere_interaction", limite) : q.gte("derniere_interaction", limite);
  }
  if (f.tri === "nom") q = q.order("nom", { ascending: true, nullsFirst: false });
  else if (f.tri === "nom_desc") q = q.order("nom", { ascending: false, nullsFirst: false });
  else if (f.tri === "ajout") q = q.order("premiere_interaction", { ascending: false });
  else q = q.order("derniere_interaction", { ascending: f.tri === "ancien", nullsFirst: false });
  return q.order("id", { ascending: true });
}

async function lignesFiltrees(
  supabase: SupabaseClient,
  gestionnaireId: string,
  f: FiltresContacts,
  limite: number,
  maintenant: Date
): Promise<{ lignes: LigneBrute[]; total: number; exclusions: Set<string> }> {
  const exclusionsSet = await lireExclusions(supabase, gestionnaireId);
  const exclusions = [...exclusionsSet].slice(0, 2000);

  // Restriction par segment ou étiquette : liste d'ids, lue par tranches puis
  // triée en mémoire (10 000 contacts au plus par segment).
  let ids: string[] | null = null;
  if (f.segment) ids = await idsDuSegment(supabase, gestionnaireId, f.segment);
  if (f.etiquette) {
    const avec = await idsAvecEtiquette(supabase, gestionnaireId, f.etiquette);
    ids = ids ? ids.filter((id) => avec.includes(id)) : avec;
  }
  if (ids) {
    const lignes: LigneBrute[] = [];
    for (let i = 0; i < ids.length; i += TRANCHE) {
      const { data, error } = await requete(supabase, gestionnaireId, f, exclusions, maintenant).in("id", ids.slice(i, i + TRANCHE));
      if (error) throw new Error(`Lecture des contacts impossible (${error.code ?? "?"})`);
      lignes.push(...((data ?? []) as LigneBrute[]));
    }
    lignes.sort(comparateur(f));
    return { lignes: lignes.slice(0, limite), total: lignes.length, exclusions: exclusionsSet };
  }
  const { data, error, count } = await requete(supabase, gestionnaireId, f, exclusions, maintenant).range(0, limite - 1);
  if (error) throw new Error(`Lecture des contacts impossible (${error.code ?? "?"})`);
  return { lignes: (data ?? []) as LigneBrute[], total: count ?? 0, exclusions: exclusionsSet };
}

function comparateur(f: FiltresContacts) {
  const temps = (v: string | null) => (v ? new Date(v).getTime() : null);
  return (a: LigneBrute, b: LigneBrute) => {
    if (f.tri === "nom" || f.tri === "nom_desc") {
      const r = (a.nom ?? "\uffff").localeCompare(b.nom ?? "\uffff", "fr");
      return f.tri === "nom" ? r : -r;
    }
    if (f.tri === "ajout") return (temps(b.premiere_interaction) ?? 0) - (temps(a.premiere_interaction) ?? 0);
    const ta = temps(a.derniere_interaction);
    const tb = temps(b.derniere_interaction);
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return f.tri === "ancien" ? ta - tb : tb - ta;
  };
}

// Canaux et étiquettes des conversations des contacts affichés.
async function conversationsDe(supabase: SupabaseClient, gestionnaireId: string, ids: string[]) {
  const canaux = new Map<string, Set<CanalContact>>();
  const etiquettes = new Map<string, Set<string>>();
  for (let i = 0; i < ids.length; i += TRANCHE) {
    const { data } = await supabase
      .from("conversations")
      .select("contact_id, canal, etiquettes")
      .eq("gestionnaire_id", gestionnaireId)
      .in("contact_id", ids.slice(i, i + TRANCHE));
    for (const c of (data ?? []) as { contact_id: string; canal: string; etiquettes: string[] | null }[]) {
      if (c.canal in LIBELLE_CANAL_CONTACT) {
        if (!canaux.has(c.contact_id)) canaux.set(c.contact_id, new Set());
        canaux.get(c.contact_id)!.add(c.canal as CanalContact);
      }
      for (const e of c.etiquettes ?? []) {
        if (!etiquettes.has(c.contact_id)) etiquettes.set(c.contact_id, new Set());
        etiquettes.get(c.contact_id)!.add(e);
      }
    }
  }
  return { canaux, etiquettes };
}

function versListe(l: LigneBrute, exclusions: Set<string>, conv: Awaited<ReturnType<typeof conversationsDe>>): ContactListe {
  const canaux = conv.canaux.get(l.id) ?? new Set<CanalContact>();
  if (canaux.size === 0) canaux.add(((l.canal_origine ?? "whatsapp") as CanalContact) in LIBELLE_CANAL_CONTACT ? ((l.canal_origine ?? "whatsapp") as CanalContact) : "whatsapp");
  return {
    id: l.id,
    nom: l.nom,
    telephone: l.telephone,
    identifiant: l.telephone ? null : l.nom_utilisateur ? `@${l.nom_utilisateur}` : l.identifiant_externe,
    email: l.email,
    canaux: [...canaux],
    accord: accordAffiche(l.consentement_marketing, !!l.telephone && exclusions.has(l.telephone)),
    etiquettes: [...new Set([...(l.etiquettes ?? []), ...(conv.etiquettes.get(l.id) ?? [])])],
    derniereInteraction: l.derniere_interaction,
    source: sourceContact(l),
  };
}

export async function listerContacts(
  supabase: SupabaseClient,
  gestionnaireId: string,
  f: FiltresContacts,
  maintenant: Date = new Date()
): Promise<{ contacts: ContactListe[]; total: number }> {
  const { lignes, total, exclusions } = await lignesFiltrees(supabase, gestionnaireId, f, f.n, maintenant);
  const conv = await conversationsDe(supabase, gestionnaireId, lignes.map((l) => l.id));
  return { contacts: lignes.map((l) => versListe(l, exclusions, conv)), total };
}

// Export : les contacts sélectionnés, sinon tous ceux qui correspondent aux
// filtres (5 000 au plus).
export const MAX_EXPORT = 5000;

export async function lignesExport(
  supabase: SupabaseClient,
  gestionnaireId: string,
  f: FiltresContacts,
  ids: string[] | null,
  maintenant: Date = new Date()
): Promise<LigneExport[]> {
  let lignes: LigneBrute[];
  let exclusions: Set<string>;
  if (ids) {
    exclusions = await lireExclusions(supabase, gestionnaireId);
    lignes = [];
    for (let i = 0; i < ids.length; i += TRANCHE) {
      const { data } = await supabase.from("contacts").select(COLONNES).eq("gestionnaire_id", gestionnaireId).in("id", ids.slice(i, i + TRANCHE));
      lignes.push(...((data ?? []) as LigneBrute[]));
    }
    lignes.sort(comparateur(f));
  } else {
    const r = await lignesFiltrees(supabase, gestionnaireId, f, MAX_EXPORT, maintenant);
    lignes = r.lignes;
    exclusions = r.exclusions;
  }
  const conv = await conversationsDe(supabase, gestionnaireId, lignes.map((l) => l.id));
  return lignes.map((l) => {
    const c = versListe(l, exclusions, conv);
    return {
      nom: c.nom,
      telephone: c.telephone,
      identifiant: c.identifiant,
      email: c.email,
      canaux: c.canaux.map((x) => LIBELLE_CANAL_CONTACT[x]),
      accord: c.accord,
      etiquettes: c.etiquettes,
      derniereInteraction: c.derniereInteraction,
      source: c.source,
    };
  });
}

// Étiquettes connues du compte (fiches + conversations), pour les filtres.
export async function etiquettesDuCompte(supabase: SupabaseClient, gestionnaireId: string) {
  const [{ data: c }, { data: conv }] = await Promise.all([
    supabase.from("contacts").select("etiquettes").eq("gestionnaire_id", gestionnaireId).not("etiquettes", "eq", "{}").limit(5000),
    supabase.from("conversations").select("etiquettes").eq("gestionnaire_id", gestionnaireId).not("etiquettes", "eq", "{}").limit(2000),
  ]);
  const set = new Set<string>();
  for (const l of [...(c ?? []), ...(conv ?? [])] as { etiquettes: string[] | null }[]) (l.etiquettes ?? []).forEach((e) => set.add(e));
  return [...set].sort((a, b) => a.localeCompare(b, "fr")).slice(0, 200);
}

// Vérifie que tous les ids appartiennent au compte ; renvoie ceux qui existent.
export async function idsDuCompte(supabase: SupabaseClient, gestionnaireId: string, ids: string[]) {
  const ok: string[] = [];
  for (let i = 0; i < ids.length; i += TRANCHE) {
    const { data } = await supabase.from("contacts").select("id").eq("gestionnaire_id", gestionnaireId).in("id", ids.slice(i, i + TRANCHE));
    ok.push(...((data ?? []) as { id: string }[]).map((l) => l.id));
  }
  return ok;
}

export { MAX_CONTACTS_AFFICHES };
