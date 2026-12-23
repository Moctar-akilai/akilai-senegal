// Segments de contacts : types et validation sans dépendance serveur.

import { contactsDuCritere, LIBELLE_CRITERE, validerFiltreRestaurant, type CommandeFidelite, type FiltreRestaurant } from "@/lib/restaurant/fidelisation-commun";

export const MESSAGE_SEGMENT_AUTOMATIQUE = "Ce segment est tenu à jour automatiquement par le module Restaurant : réglez ses seuils dans Restaurant → Fidélisation.";

export const CANAUX_SEGMENT = ["whatsapp", "messenger", "facebook", "instagram"] as const;
export const STATUTS_SEGMENT = ["prospect", "contacte", "client", "inactif"] as const;
export const CONSENTEMENTS_SEGMENT = ["oui", "non", "inconnu"] as const;
export const RENDEZ_VOUS_SEGMENT = ["a_venir", "passe", "aucun"] as const;
export type TypeSegment = "dynamique" | "statique";

export const LIBELLE_TYPE_SEGMENT: Record<TypeSegment, string> = {
  dynamique: "Dynamique",
  statique: "Statique",
};

export const LIBELLE_RENDEZ_VOUS_SEGMENT: Record<(typeof RENDEZ_VOUS_SEGMENT)[number], string> = {
  a_venir: "Rendez-vous à venir",
  passe: "Rendez-vous passé",
  aucun: "Aucun rendez-vous",
};

export const LIBELLE_CANAL_SEGMENT: Record<(typeof CANAUX_SEGMENT)[number], string> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  facebook: "Commentaires Facebook",
  instagram: "Instagram",
};

export const LIBELLE_CONSENTEMENT_SEGMENT: Record<(typeof CONSENTEMENTS_SEGMENT)[number], string> = {
  oui: "Accepté",
  non: "Refusé",
  inconnu: "Inconnu",
};
export const MAX_TELEPHONES_LISTE = 2000;
export const MAX_CONTACTS_SEGMENT = 10_000;

export type MotifExclusion = "sans_accord" | "stop" | "sans_telephone";

export const LIBELLE_MOTIF_EXCLUSION: Record<MotifExclusion | "doublon", string> = {
  sans_accord: "Pas d'accord marketing",
  stop: "Désinscrit (STOP)",
  sans_telephone: "Pas de numéro WhatsApp",
  doublon: "Doublon",
};

export type FiltresSegment = {
  etiquettes?: string[];
  consentement?: (typeof CONSENTEMENTS_SEGMENT)[number][];
  dernierMessage?: { mode: "moins_de" | "plus_de"; jours: number } | null;
  canaux?: (typeof CANAUX_SEGMENT)[number][];
  statuts?: (typeof STATUTS_SEGMENT)[number][];
  importe?: boolean | null;
  nomContient?: string;
  avecEmail?: boolean;
  // Liste importée (CSV) : numéros E.164.
  telephones?: string[];
  // Rendez-vous du contact (table rendez_vous) : à venir, passé, aucun.
  rendezVous?: (typeof RENDEZ_VOUS_SEGMENT)[number];
  // Segment statique : contacts de segments_membres. Posé par le serveur
  // seulement (jamais accepté du navigateur, voir validerFiltres).
  membresSegment?: string;
  // Module Restaurant (R4) : clients selon leurs commandes dans un
  // établissement (nouveaux, habitués, inactifs, gros paniers).
  restaurant?: FiltreRestaurant;
};

function sousEnsemble<T extends string>(v: unknown, autorises: readonly T[]): T[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const r = [...new Set(v.filter((x): x is T => typeof x === "string" && (autorises as readonly string[]).includes(x)))];
  return r.length ? r : undefined;
}

// Nettoie des filtres reçus du navigateur. Lève une Error en français.
export function validerFiltres(entree: unknown): FiltresSegment {
  const e = (entree && typeof entree === "object" ? entree : {}) as Record<string, unknown>;
  const f: FiltresSegment = {};
  if (Array.isArray(e.etiquettes)) {
    const etiquettes = [...new Set(e.etiquettes.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean))];
    if (etiquettes.length > 10 || etiquettes.some((x) => x.length > 30)) throw new Error("Étiquettes : 10 au plus, 30 caractères chacune.");
    if (etiquettes.length) f.etiquettes = etiquettes;
  }
  f.consentement = sousEnsemble(e.consentement, CONSENTEMENTS_SEGMENT);
  f.canaux = sousEnsemble(e.canaux, CANAUX_SEGMENT);
  f.statuts = sousEnsemble(e.statuts, STATUTS_SEGMENT);
  const dm = e.dernierMessage as { mode?: unknown; jours?: unknown } | null | undefined;
  if (dm && (dm.mode === "moins_de" || dm.mode === "plus_de")) {
    const jours = Number(dm.jours);
    if (!Number.isInteger(jours) || jours < 1 || jours > 3650) throw new Error("Dernier message : un nombre de jours entre 1 et 3650.");
    f.dernierMessage = { mode: dm.mode, jours };
  }
  if (e.importe === true || e.importe === false) f.importe = e.importe;
  if (typeof e.nomContient === "string" && e.nomContient.trim()) {
    const nom = e.nomContient.trim();
    if (nom.length > 60) throw new Error("Nom : 60 caractères au plus.");
    f.nomContient = nom;
  }
  if (e.avecEmail === true) f.avecEmail = true;
  if (Array.isArray(e.telephones)) {
    const tels = [...new Set(e.telephones.filter((x): x is string => typeof x === "string" && /^\+[1-9]\d{6,14}$/.test(x)))];
    if (tels.length > MAX_TELEPHONES_LISTE) throw new Error(`Liste : ${MAX_TELEPHONES_LISTE} numéros au plus.`);
    if (tels.length) f.telephones = tels;
  }
  if (typeof e.rendezVous === "string" && (RENDEZ_VOUS_SEGMENT as readonly string[]).includes(e.rendezVous)) {
    f.rendezVous = e.rendezVous as (typeof RENDEZ_VOUS_SEGMENT)[number];
  }
  f.restaurant = validerFiltreRestaurant(e.restaurant);
  for (const k of Object.keys(f) as (keyof FiltresSegment)[]) if (f[k] === undefined) delete f[k];
  return f;
}

// Résumé lisible des filtres (liste des segments).
export function resumeFiltres(f: FiltresSegment): string {
  const parties: string[] = [];
  if (f.restaurant) parties.push(`Restaurant : ${LIBELLE_CRITERE[f.restaurant.critere].titre.toLowerCase()} (${LIBELLE_CRITERE[f.restaurant.critere].description(f.restaurant).toLowerCase()})`);
  if (f.telephones?.length) parties.push(`liste de ${f.telephones.length} numéro${f.telephones.length > 1 ? "s" : ""}`);
  if (f.etiquettes?.length) parties.push(`étiquettes : ${f.etiquettes.join(", ")}`);
  if (f.consentement?.length) parties.push(`accord : ${f.consentement.map((c) => LIBELLE_CONSENTEMENT_SEGMENT[c].toLowerCase()).join(", ")}`);
  if (f.dernierMessage) parties.push(`dernier message il y a ${f.dernierMessage.mode === "moins_de" ? "moins" : "plus"} de ${f.dernierMessage.jours} j`);
  if (f.canaux?.length) parties.push(`canal : ${f.canaux.map((c) => LIBELLE_CANAL_SEGMENT[c]).join(", ")}`);
  if (f.rendezVous) parties.push(LIBELLE_RENDEZ_VOUS_SEGMENT[f.rendezVous].toLowerCase());
  if (f.statuts?.length) parties.push(`statut : ${f.statuts.join(", ")}`);
  if (f.importe === true) parties.push("contacts importés");
  if (f.importe === false) parties.push("contacts non importés");
  if (f.nomContient) parties.push(`nom contient « ${f.nomContient} »`);
  if (f.avecEmail) parties.push("avec e-mail");
  return parties.length ? parties.join(" · ") : "Tous les contacts";
}

// Un contact appartient-il à un segment ? Même règles que la requête de
// segments.ts, évaluées sur une seule fiche (panneau du contact de la boîte
// de réception). `etiquettes` : étiquettes de la fiche et de ses
// conversations ; `rendezVous` : rendez-vous connus du contact ; `membreDe` :
// segments statiques dont il fait partie.
export type FicheSegment = {
  telephone: string | null;
  consentement_marketing: string | null;
  statut: string | null;
  canal_origine: string | null;
  importe: boolean | null;
  nom: string | null;
  email: string | null;
  derniere_interaction: string | null;
};

export type InfosSegment = { rendezVous?: { aVenir: boolean; passe: boolean }; membreDe?: string[]; commandes?: Omit<CommandeFidelite, "contact_id">[] };

export function contactDansSegment(
  c: FicheSegment,
  f: FiltresSegment,
  etiquettes: string[],
  maintenant: Date = new Date(),
  infos: InfosSegment = {}
): boolean {
  if (f.membresSegment && !(infos.membreDe ?? []).includes(f.membresSegment)) return false;
  if (f.restaurant && !contactsDuCritere((infos.commandes ?? []).map((c) => ({ ...c, contact_id: "contact" })), f.restaurant, maintenant).size) return false;
  if (f.rendezVous) {
    const r = infos.rendezVous ?? { aVenir: false, passe: false };
    if (f.rendezVous === "a_venir" && !r.aVenir) return false;
    if (f.rendezVous === "passe" && !r.passe) return false;
    if (f.rendezVous === "aucun" && (r.aVenir || r.passe)) return false;
  }
  if (f.consentement?.length && !f.consentement.includes((c.consentement_marketing ?? "inconnu") as (typeof CONSENTEMENTS_SEGMENT)[number])) return false;
  if (f.statuts?.length && !f.statuts.includes(c.statut as (typeof STATUTS_SEGMENT)[number])) return false;
  if (f.canaux?.length) {
    const canal = c.canal_origine ?? "whatsapp";
    if (!f.canaux.includes(canal as (typeof CANAUX_SEGMENT)[number])) return false;
  }
  if ((f.importe === true || f.importe === false) && Boolean(c.importe) !== f.importe) return false;
  if (f.nomContient && !(c.nom ?? "").toLowerCase().includes(f.nomContient.toLowerCase())) return false;
  if (f.avecEmail && !c.email) return false;
  if (f.dernierMessage) {
    const limite = maintenant.getTime() - f.dernierMessage.jours * 24 * 3600 * 1000;
    const t = c.derniere_interaction ? new Date(c.derniere_interaction).getTime() : null;
    if (t === null) return false;
    if (f.dernierMessage.mode === "moins_de" ? t < limite : t >= limite) return false;
  }
  if (f.telephones?.length && (!c.telephone || !f.telephones.includes(c.telephone))) return false;
  if (f.etiquettes?.length && !f.etiquettes.some((e) => etiquettes.includes(e))) return false;
  return true;
}
