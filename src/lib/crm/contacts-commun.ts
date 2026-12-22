// Tableau des contacts : filtres, tri, libellés et export CSV, sans
// dépendance serveur (utilisables dans les composants client).

export const CANAUX_CONTACT = ["whatsapp", "messenger", "facebook", "instagram"] as const;
export type CanalContact = (typeof CANAUX_CONTACT)[number];

export const LIBELLE_CANAL_CONTACT: Record<CanalContact, string> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  facebook: "Facebook",
  instagram: "Instagram",
};

// Accord marketing WhatsApp tel qu'affiché : un contact désinscrit par STOP
// (exclusions_whatsapp) est toujours « Refusé / STOP », quel que soit le
// champ consentement_marketing.
export type AccordAffiche = "accepte" | "refuse" | "inconnu";
export const LIBELLE_ACCORD: Record<AccordAffiche, string> = {
  accepte: "Accepté",
  refuse: "Refusé / STOP",
  inconnu: "Inconnu",
};
export const TON_ACCORD: Record<AccordAffiche, "succes" | "erreur" | "neutre"> = {
  accepte: "succes",
  refuse: "erreur",
  inconnu: "neutre",
};

export function accordAffiche(consentement: string | null | undefined, stop: boolean): AccordAffiche {
  if (stop || consentement === "non") return "refuse";
  return consentement === "oui" ? "accepte" : "inconnu";
}

export const INTERACTIONS = ["7j", "30j", "90j", "plus90"] as const;
export type Interaction = (typeof INTERACTIONS)[number];
export const LIBELLE_INTERACTION: Record<Interaction, string> = {
  "7j": "Moins de 7 jours",
  "30j": "Moins de 30 jours",
  "90j": "Moins de 90 jours",
  plus90: "Plus de 90 jours",
};

export const TRIS = ["recent", "ancien", "nom", "nom_desc", "ajout"] as const;
export type Tri = (typeof TRIS)[number];
export const LIBELLE_TRI: Record<Tri, string> = {
  recent: "Dernière interaction (récente)",
  ancien: "Dernière interaction (ancienne)",
  nom: "Nom (A → Z)",
  nom_desc: "Nom (Z → A)",
  ajout: "Ajoutés récemment",
};

export const PAS_CONTACTS = 50;
export const MAX_CONTACTS_AFFICHES = 1000;

export type FiltresContacts = {
  q: string;
  canal: CanalContact | "";
  accord: AccordAffiche | "";
  etiquette: string;
  segment: string;
  interaction: Interaction | "";
  tri: Tri;
  n: number;
};

function un(v: string | string[] | undefined) {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

export function lireFiltresContacts(p: Record<string, string | string[] | undefined>): FiltresContacts {
  const canal = un(p.canal);
  const accord = un(p.accord);
  const interaction = un(p.interaction);
  const tri = un(p.tri);
  const n = Number.parseInt(un(p.n), 10);
  return {
    q: un(p.q).trim().slice(0, 80),
    canal: (CANAUX_CONTACT as readonly string[]).includes(canal) ? (canal as CanalContact) : "",
    accord: accord === "accepte" || accord === "refuse" || accord === "inconnu" ? accord : "",
    etiquette: un(p.etiquette).trim().slice(0, 30),
    segment: /^[0-9a-f-]{36}$/i.test(un(p.segment)) ? un(p.segment) : "",
    interaction: (INTERACTIONS as readonly string[]).includes(interaction) ? (interaction as Interaction) : "",
    tri: (TRIS as readonly string[]).includes(tri) ? (tri as Tri) : "recent",
    n: Number.isFinite(n) ? Math.min(Math.max(PAS_CONTACTS, Math.ceil(n / PAS_CONTACTS) * PAS_CONTACTS), MAX_CONTACTS_AFFICHES) : PAS_CONTACTS,
  };
}

// Adresse de la liste avec des filtres modifiés (n remis au premier pas).
export function urlContacts(f: FiltresContacts, modif: Partial<FiltresContacts> = {}) {
  const v = { ...f, n: PAS_CONTACTS, ...modif };
  const p = new URLSearchParams();
  if (v.q) p.set("q", v.q);
  if (v.canal) p.set("canal", v.canal);
  if (v.accord) p.set("accord", v.accord);
  if (v.etiquette) p.set("etiquette", v.etiquette);
  if (v.segment) p.set("segment", v.segment);
  if (v.interaction) p.set("interaction", v.interaction);
  if (v.tri !== "recent") p.set("tri", v.tri);
  if (v.n > PAS_CONTACTS) p.set("n", String(v.n));
  const s = p.toString();
  return `/dashboard/crm${s ? `?${s}` : ""}`;
}

export function filtresActifs(f: FiltresContacts) {
  return !!(f.q || f.canal || f.accord || f.etiquette || f.segment || f.interaction);
}

// Source du contact : import CSV ou canal par lequel il est arrivé.
export function sourceContact(c: { importe: boolean | null; canal_origine: string | null }) {
  if (c.importe) return "Import";
  return LIBELLE_CANAL_CONTACT[(c.canal_origine ?? "whatsapp") as CanalContact] ?? "WhatsApp";
}

// Étiquettes saisies : 20 au plus sur une fiche, 30 caractères chacune.
export const MAX_ETIQUETTES_CONTACT = 20;

export function nettoyerEtiquette(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.replace(/\s+/g, " ").trim();
  return e && e.length <= 30 ? e : null;
}

export function validerEtiquettes(v: unknown, max = MAX_ETIQUETTES_CONTACT): string[] | null {
  if (!Array.isArray(v)) return null;
  const r: string[] = [];
  for (const x of v) {
    const e = nettoyerEtiquette(x);
    if (!e) return null;
    if (!r.includes(e)) r.push(e);
  }
  return r.length <= max ? r : null;
}

// ---------------------------------------------------------------------------
// Export CSV
// ---------------------------------------------------------------------------

export type LigneExport = {
  nom: string | null;
  telephone: string | null;
  identifiant: string | null;
  email: string | null;
  canaux: string[];
  accord: AccordAffiche;
  etiquettes: string[];
  derniereInteraction: string | null;
  source: string;
};

function cellule(brut: string) {
  // Une cellule qui commence par = + - @ serait lue comme une formule par
  // le tableur : on la préfixe d'une apostrophe.
  const v = /^[=+\-@\t]/.test(brut) && !/^\+\d/.test(brut) ? `'${brut}` : brut;
  return /[",;\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

// CSV séparé par des points-virgules (Excel en français), avec BOM UTF-8.
export function csvContacts(lignes: LigneExport[]) {
  const entete = ["nom", "telephone", "identifiant", "email", "canaux", "accord_whatsapp", "etiquettes", "derniere_interaction", "source"];
  const corps = lignes.map((l) =>
    [
      l.nom ?? "",
      l.telephone ?? "",
      l.identifiant ?? "",
      l.email ?? "",
      l.canaux.join(" | "),
      LIBELLE_ACCORD[l.accord],
      l.etiquettes.join(" | "),
      l.derniereInteraction ?? "",
      l.source,
    ]
      .map((v) => cellule(String(v)))
      .join(";")
  );
  return `\uFEFF${[entete.join(";"), ...corps].join("\r\n")}`;
}
