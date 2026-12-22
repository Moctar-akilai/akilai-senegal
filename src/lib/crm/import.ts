import type { SupabaseClient } from "@supabase/supabase-js";
import type { Consentement, SourceConsentement } from "@/lib/whatsapp/consentement";

// ============================================================================
// Import de contacts (CSV) avec leur accord marketing WhatsApp.
//
// Colonnes reconnues (en-tête, casse et accents ignorés) : nom, telephone
// (ou phone, numero, whatsapp), email, accord (ou accord_marketing,
// consentement, opt_in). Séparateur « , » ou « ; ». Téléphone au format
// international (+221…, 00221… accepté). Accord : oui/yes/1/true → oui,
// non/no/0/false → non, vide → inconnu.
// Un contact déjà connu (même numéro) garde son nom ; son accord n'est
// modifié que si la ligne en donne un.
// ============================================================================

export const MAX_LIGNES_IMPORT = 2000;
export const MAX_OCTETS_IMPORT = 500_000;

export type LigneImport = { nom: string | null; telephone: string; email: string | null; consentement: Consentement; etiquettes?: string[] };

// Champs d'un contact qu'une colonne du fichier peut remplir (correspondance
// choisie dans la fenêtre d'import, devinée d'après l'en-tête par défaut).
export const CHAMPS_IMPORT = ["nom", "telephone", "email", "consentement", "etiquettes"] as const;
export type ChampImport = (typeof CHAMPS_IMPORT)[number];
export type CorrespondanceImport = Partial<Record<ChampImport, number | null>>;

export const LIBELLE_CHAMP_IMPORT: Record<ChampImport, string> = {
  nom: "Nom",
  telephone: "Téléphone (obligatoire)",
  email: "E-mail",
  consentement: "Accord marketing (oui / non)",
  etiquettes: "Étiquettes (séparées par | ou ,)",
};

function cle(texte: string) {
  return texte
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

const COLONNES: Record<string, ChampImport> = {
  nom: "nom",
  name: "nom",
  nom_complet: "nom",
  telephone: "telephone",
  tel: "telephone",
  phone: "telephone",
  numero: "telephone",
  whatsapp: "telephone",
  email: "email",
  e_mail: "email",
  mail: "email",
  accord: "consentement",
  accord_marketing: "consentement",
  consentement: "consentement",
  opt_in: "consentement",
  optin: "consentement",
  etiquettes: "etiquettes",
  etiquette: "etiquettes",
  tags: "etiquettes",
  tag: "etiquettes",
};

// Découpe une ligne CSV (guillemets doubles gérés).
function cellules(ligne: string, separateur: string) {
  const resultat: string[] = [];
  let courant = "";
  let entreGuillemets = false;
  for (let i = 0; i < ligne.length; i++) {
    const c = ligne[i];
    if (entreGuillemets) {
      if (c === '"' && ligne[i + 1] === '"') {
        courant += '"';
        i++;
      } else if (c === '"') entreGuillemets = false;
      else courant += c;
    } else if (c === '"') entreGuillemets = true;
    else if (c === separateur) {
      resultat.push(courant);
      courant = "";
    } else courant += c;
  }
  resultat.push(courant);
  return resultat.map((v) => v.trim());
}

export function normaliserTelephone(valeur: string): string | null {
  const chiffres = valeur.replace(/[\s.\-()]/g, "");
  const avecPlus = chiffres.startsWith("00") ? `+${chiffres.slice(2)}` : chiffres;
  return /^\+[1-9][0-9]{6,14}$/.test(avecPlus) ? avecPlus : null;
}

function consentementDepuis(valeur: string | undefined): Consentement {
  const v = cle(valeur ?? "");
  if (["oui", "yes", "y", "o", "1", "true", "vrai", "x"].includes(v)) return "oui";
  if (["non", "no", "n", "0", "false", "faux"].includes(v)) return "non";
  return "inconnu";
}

export type AnalyseImport = { lignes: LigneImport[]; erreurs: string[] };

// Découpe le fichier : séparateur, en-tête et lignes de valeurs.
export function decouperCsv(texte: string): { separateur: string; entete: string[]; lignes: string[][] } {
  const lignesBrutes = texte.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const entete = lignesBrutes[0] ?? "";
  const separateur = (entete.match(/;/g)?.length ?? 0) > (entete.match(/,/g)?.length ?? 0) ? ";" : ",";
  return { separateur, entete: cellules(entete, separateur), lignes: lignesBrutes.slice(1).map((l) => cellules(l, separateur)) };
}

const MOTS_COLONNES: [ChampImport, string[]][] = [
  ["telephone", ["telephone", "tel", "phone", "mobile", "portable", "gsm", "numero", "whatsapp", "cellulaire"]],
  ["email", ["email", "mail", "courriel"]],
  ["consentement", ["accord", "consentement", "consent", "optin", "opt"]],
  ["etiquettes", ["etiquette", "etiquettes", "tag", "tags", "label", "labels"]],
  ["nom", ["nom", "name", "prenom", "client", "contact"]],
];

// Correspondance devinée d'après les noms de colonnes.
export function correspondanceAuto(entete: string[]): CorrespondanceImport {
  const r: CorrespondanceImport = {};
  entete.forEach((c, i) => {
    const champ = COLONNES[cle(c)];
    if (champ && r[champ] === undefined) r[champ] = i;
  });
  // Second passage : mots contenus dans l'en-tête (« Mobile », « Courriel »,
  // « Prénom et nom »…), sans écraser une correspondance exacte.
  const utilisees = new Set(Object.values(r));
  entete.forEach((c, i) => {
    if (utilisees.has(i)) return;
    const mots = cle(c).split("_");
    const champ = MOTS_COLONNES.find(([, liste]) => mots.some((m) => liste.includes(m)))?.[0];
    if (champ && r[champ] === undefined) {
      r[champ] = i;
      utilisees.add(i);
    }
  });
  return r;
}

function etiquettesDepuis(valeur: string | undefined): string[] {
  if (!valeur) return [];
  const r: string[] = [];
  for (const brute of valeur.split(/[|,]/)) {
    const e = brute.replace(/\s+/g, " ").trim().slice(0, 30);
    if (e && !r.includes(e)) r.push(e);
  }
  return r.slice(0, 20);
}

export function analyserCsv(texte: string, correspondance?: CorrespondanceImport): AnalyseImport {
  const { entete, lignes: valeursLignes } = decouperCsv(texte);
  if (valeursLignes.length < 1) return { lignes: [], erreurs: ["Le fichier doit contenir une ligne d'en-tête puis au moins un contact."] };
  const corr = correspondance ?? correspondanceAuto(entete);
  const index = (champ: ChampImport) => {
    const i = corr[champ];
    return typeof i === "number" && Number.isInteger(i) && i >= 0 && i < entete.length ? i : null;
  };
  if (index("telephone") === null) {
    return { lignes: [], erreurs: ["Choisissez la colonne qui contient le téléphone (colonne « telephone » introuvable dans l'en-tête)."] };
  }
  if (valeursLignes.length > MAX_LIGNES_IMPORT) {
    return { lignes: [], erreurs: [`${MAX_LIGNES_IMPORT} contacts au plus par import.`] };
  }

  const lignes: LigneImport[] = [];
  const erreurs: string[] = [];
  const vus = new Set<string>();
  valeursLignes.forEach((valeurs, i) => {
    const champ = (nom: ChampImport) => {
      const j = index(nom);
      return j === null ? undefined : valeurs[j];
    };
    const telephone = normaliserTelephone(champ("telephone") ?? "");
    if (!telephone) {
      if (erreurs.length < 20) erreurs.push(`Ligne ${i + 2} : téléphone manquant ou pas au format international (+221…).`);
      return;
    }
    if (vus.has(telephone)) return;
    vus.add(telephone);
    const email = (champ("email") ?? "").slice(0, 200);
    const etiquettes = etiquettesDepuis(champ("etiquettes"));
    lignes.push({
      nom: (champ("nom") ?? "").slice(0, 120) || null,
      telephone,
      email: email && email.includes("@") ? email : null,
      consentement: consentementDepuis(champ("consentement")),
      ...(etiquettes.length ? { etiquettes } : {}),
    });
  });
  return { lignes, erreurs };
}

export async function importerContacts(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; lignes: LigneImport[]; source: SourceConsentement; preuve: string | null },
  maintenant: Date = new Date()
) {
  const date = maintenant.toISOString();
  const telephones = demande.lignes.map((l) => l.telephone);
  const existants = new Map<string, string>();
  const etiquettesExistantes = new Map<string, string[]>();
  for (let i = 0; i < telephones.length; i += 200) {
    const { data, error } = await supabase
      .from("contacts")
      .select("id, telephone, etiquettes")
      .eq("gestionnaire_id", demande.gestionnaireId)
      .in("telephone", telephones.slice(i, i + 200));
    if (error) throw new Error(`Lecture des contacts impossible (${error.code ?? "?"})`);
    for (const c of (data ?? []) as { id: string; telephone: string; etiquettes: string[] | null }[]) {
      existants.set(c.telephone, c.id);
      etiquettesExistantes.set(c.id, c.etiquettes ?? []);
    }
  }

  const accord = (l: LigneImport) =>
    l.consentement === "inconnu"
      ? {}
      : {
          consentement_marketing: l.consentement,
          consentement_le: date,
          consentement_source: demande.source,
          consentement_preuve: demande.preuve,
        };

  const nouveaux = demande.lignes
    .filter((l) => !existants.has(l.telephone))
    .map((l) => ({
      gestionnaire_id: demande.gestionnaireId,
      telephone: l.telephone,
      nom: l.nom,
      email: l.email,
      importe: true,
      ...(l.etiquettes?.length ? { etiquettes: l.etiquettes } : {}),
      ...accord(l),
    }));
  let crees = 0;
  for (let i = 0; i < nouveaux.length; i += 200) {
    const { error, count } = await supabase
      .from("contacts")
      .upsert(nouveaux.slice(i, i + 200), { onConflict: "gestionnaire_id,telephone", ignoreDuplicates: true, count: "exact" });
    if (error) throw new Error(`Création des contacts impossible (${error.code ?? "?"})`);
    crees += count ?? 0;
  }

  let misAJour = 0;
  for (const l of demande.lignes) {
    const id = existants.get(l.telephone);
    if (!id) continue;
    // Étiquettes du fichier ajoutées à celles de la fiche (rien n'est retiré).
    const anciennes = etiquettesExistantes.get(id) ?? [];
    const fusion = [...new Set([...anciennes, ...(l.etiquettes ?? [])])].slice(0, 20);
    const etiquettesChangent = fusion.length !== anciennes.length;
    if (l.consentement === "inconnu" && !etiquettesChangent) continue;
    const { error } = await supabase
      .from("contacts")
      .update({ ...accord(l), ...(etiquettesChangent ? { etiquettes: fusion } : {}) })
      .eq("id", id)
      .eq("gestionnaire_id", demande.gestionnaireId);
    if (!error) misAJour++;
  }
  return { crees, misAJour };
}
