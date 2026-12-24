// Mémoire client (migration 057) : ce que l'assistant garde d'un contact
// d'une conversation à l'autre, dans contacts.memoire. Sans dépendance
// serveur : réutilisable par tous les modules (Restaurant d'abord).
//
// - nom : pré-rempli depuis le nom de profil WhatsApp s'il ressemble à un vrai
//   prénom (prenomPlausible), sinon demandé une seule fois ;
// - adresse : dernière adresse de livraison confirmée ;
// - preferences : allergies et préférences dites par le client ;
// - oubli_le : « oublie mes informations » : adresse et préférences effacées,
//   commandes antérieures plus utilisées comme commande habituelle.

export type AdresseMemoire = {
  texte: string | null;
  quartier: string | null;
  code_postal: string | null;
  ville?: string | null;
  latitude: number | null;
  longitude: number | null;
  enregistree_le?: string;
};

export type TypePreference = "allergie" | "preference";
export type Preference = { texte: string; type: TypePreference; le: string };

// Résumé client (migration 058) : 2 lignes au plus, écrit par gpt-4o-mini
// après chaque conversation terminée, ou modifié par l'entreprise.
export type ResumeContact = { texte: string; le: string; source: "ia" | "entreprise" };

// Recommandation d'un autre assistant du compte (migration 069) : ajoutée au
// résumé pour l'assistant suivant (« recommandé par l'assistant Hôtel le … »).
export type RecommandationMemoire = { par: string; vers: string; le: string; demande?: string | null };

export type MemoireContact = {
  resume?: ResumeContact | null;
  recommandations?: RecommandationMemoire[];
  adresse?: AdresseMemoire | null;
  preferences?: Preference[];
  nom_source?: "profil_whatsapp" | "client";
  oubli_le?: string | null;
};

export const LIMITES_MEMOIRE = { recommandations: 5, preferences: 10, texte: 120, nom: 40, resume: 300, resumeEntreprise: 500 } as const;

const sansAccents = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const normaliserMemoire = (t: string) => sansAccents(t).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Lecture tolérante de la colonne jsonb (valeurs inattendues ignorées).
export function lireMemoire(v: unknown): MemoireContact {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  const m: MemoireContact = {};
  const a = o.adresse as Record<string, unknown> | null | undefined;
  if (a && typeof a === "object" && typeof a.texte === "string" && a.texte.trim()) {
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
    m.adresse = { texte: a.texte.trim(), quartier: str(a.quartier), code_postal: str(a.code_postal), ville: str(a.ville), latitude: num(a.latitude), longitude: num(a.longitude), ...(typeof a.enregistree_le === "string" ? { enregistree_le: a.enregistree_le } : {}) };
  }
  if (Array.isArray(o.preferences)) {
    m.preferences = o.preferences
      .filter((p): p is Record<string, unknown> => !!p && typeof p === "object" && typeof (p as Record<string, unknown>).texte === "string")
      .map((p) => ({ texte: String(p.texte).slice(0, LIMITES_MEMOIRE.texte), type: p.type === "allergie" ? "allergie" : "preference", le: typeof p.le === "string" ? p.le : "" }) as Preference)
      .slice(0, LIMITES_MEMOIRE.preferences);
  }
  const r = o.resume as Record<string, unknown> | null | undefined;
  if (r && typeof r === "object" && typeof r.texte === "string" && r.texte.trim()) {
    m.resume = { texte: r.texte.trim().slice(0, LIMITES_MEMOIRE.resumeEntreprise), le: typeof r.le === "string" ? r.le : "", source: r.source === "entreprise" ? "entreprise" : "ia" };
  }
  if (Array.isArray(o.recommandations)) {
    const recos = o.recommandations
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && typeof (x as Record<string, unknown>).par === "string" && typeof (x as Record<string, unknown>).vers === "string")
      .map((x) => ({ par: String(x.par).slice(0, 80), vers: String(x.vers).slice(0, 80), le: typeof x.le === "string" ? x.le : "", demande: typeof x.demande === "string" ? x.demande.slice(0, 300) : null }))
      .slice(-LIMITES_MEMOIRE.recommandations);
    if (recos.length) m.recommandations = recos;
  }
  if (o.nom_source === "profil_whatsapp" || o.nom_source === "client") m.nom_source = o.nom_source;
  if (typeof o.oubli_le === "string") m.oubli_le = o.oubli_le;
  return m;
}

// --- Nom ------------------------------------------------------------------------

// Mots qui ne sont pas un prénom (surnoms de famille, mots d'affection,
// noms génériques souvent mis en nom de profil).
const PAS_UN_PRENOM = new Set(
  [
    "maman", "mama", "mamie", "mamy", "mami", "mom", "mum", "mother", "mere", "papa", "papy", "papi", "dad", "daddy", "father", "pere",
    "cheri", "cherie", "cheri e", "bebe", "bb", "baby", "babe", "chou", "doudou", "amour", "mon amour", "my love", "love", "darling", "honey",
    "tonton", "tata", "tantie", "tante", "oncle", "frere", "soeur", "sister", "brother", "bro", "sis", "cousin", "cousine", "fils", "fille",
    "boss", "patron", "chef", "moi", "me", "myself", "admin", "client", "business", "pro", "officiel", "official", "user", "utilisateur",
    "inconnu", "unknown", "anonyme", "whatsapp", "test", "personne", "quelqu un", "monsieur", "madame", "mr", "mme", "mlle",
  ].map((m) => normaliserMemoire(m))
);

// Nom de profil WhatsApp ou réponse du client : renvoie un prénom présentable
// s'il ressemble à un vrai prénom, sinon null (emoji seul, chiffres, lien,
// « Maman », nom d'entreprise trop long…).
export function prenomPlausible(brut: string | null | undefined): string | null {
  if (!brut) return null;
  // Emojis, symboles et ponctuation décorative retirés.
  const nettoye = brut
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]/gu, " ")
    .replace(/[^\p{L}\s'’-]/gu, (c) => (/\d/.test(c) ? "#" : " "))
    .replace(/\s+/g, " ")
    .trim();
  if (!nettoye || nettoye.includes("#") || /https?|www|@/i.test(brut)) return null;
  const lettres = nettoye.replace(/[^\p{L}]/gu, "");
  if (lettres.length < 2 || nettoye.length > LIMITES_MEMOIRE.nom) return null;
  const mots = nettoye.split(" ").filter(Boolean);
  if (mots.length > 3) return null;
  if (PAS_UN_PRENOM.has(normaliserMemoire(nettoye)) || mots.every((m) => PAS_UN_PRENOM.has(normaliserMemoire(m)))) return null;
  // Chaque mot doit contenir une voyelle (« Xx », « Mrkt » refusés).
  if (!mots.every((m) => /[aeiouyàâäéèêëîïôöùûüœæ]/i.test(m))) return null;
  // Casse présentable : « moussa diop » → « Moussa Diop » ; une casse déjà
  // choisie (« Jean-Marc », « N'Diaye ») est gardée.
  const tout = nettoye === nettoye.toLowerCase() || nettoye === nettoye.toUpperCase();
  return tout ? nettoye.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, s: string, l: string) => s + l.toUpperCase()) : nettoye;
}

// Réponse à « À quel nom je mets la commande ? » : « c'est Awa », « au nom de
// Moussa », « Awa Diop ».
export function nomDepuisReponse(texte: string | null | undefined): string | null {
  if (!texte) return null;
  const t = texte
    .trim()
    .replace(/^(?:(?:alors|ok|oui|bah|euh|ben)[\s,]+)*/i, "")
    .replace(/^(?:c['’]est|ce sera|ça sera|au nom de|a(?:u|ux) nom(?:s)? de|mettez|mets|je m['’]appelle|moi c['’]est|mon (?:pr[ée]nom|nom) (?:c['’]est|est)|my name is|it['’]?s|name:?)\s+/i, "")
    .replace(/[.!]+$/, "")
    .trim();
  if (/\?/.test(t) || t.split(/\s+/).length > 3) return null;
  return prenomPlausible(t);
}

// --- Préférences ----------------------------------------------------------------

// Allergies écrites par le client : « je suis allergique aux arachides »,
// « allergie au gluten », « allergic to nuts ».
export function allergiesDepuisMessage(texte: string | null | undefined): string[] {
  if (!texte) return [];
  const r = /(?:allergi(?:que|e|es|c)|intol[ée]rant(?:e)?|intol[ée]rance)\s+(?:(?:aux|au|à|a|to|de la|du|des|de)\s+|l['’]\s*)*([^.,;!?\n]{2,40})/gi;
  const res: string[] = [];
  for (const m of texte.matchAll(r)) {
    const v = m[1].replace(/\s+(?:et|and|svp|merci|stp|s'il vous pla[iî]t)\b.*$/i, "").trim();
    if (v && !/^(rien|aucun|pas)/i.test(v)) res.push(v.toLowerCase());
  }
  return [...new Set(res)];
}

// Ajoute des préférences (dédoublonnées, 10 au plus, les plus récentes
// gardées). Une allergie remplace une préférence au même texte.
export function ajouterPreferences(memoire: MemoireContact, nouvelles: { texte: string; type: TypePreference }[], maintenant: Date): MemoireContact {
  const liste = [...(memoire.preferences ?? [])];
  for (const n of nouvelles) {
    const texte = n.texte.replace(/\s+/g, " ").trim().slice(0, LIMITES_MEMOIRE.texte);
    if (texte.length < 2) continue;
    const cle = normaliserMemoire(texte);
    const i = liste.findIndex((p) => normaliserMemoire(p.texte) === cle);
    if (i >= 0) {
      if (n.type === "allergie") liste[i] = { ...liste[i], type: "allergie" };
      continue;
    }
    liste.push({ texte, type: n.type, le: maintenant.toISOString() });
  }
  return { ...memoire, preferences: liste.slice(-LIMITES_MEMOIRE.preferences) };
}

export const allergiesConnues = (m: MemoireContact) => (m.preferences ?? []).filter((p) => p.type === "allergie").map((p) => p.texte);

// Remarque de la commande complétée par les allergies connues du client
// (jamais en double).
export function remarqueAvecAllergies(remarque: string | null | undefined, memoire: MemoireContact): string | null {
  const allergies = allergiesConnues(memoire);
  const base = (remarque ?? "").trim();
  const n = normaliserMemoire(base);
  const manquantes = allergies.filter((a) => !n.includes(normaliserMemoire(a)));
  if (!manquantes.length) return base || null;
  const ajout = `Allergie${manquantes.length > 1 ? "s" : ""} : ${manquantes.join(", ")}`;
  return (base ? `${base} · ${ajout}` : ajout).slice(0, 300);
}

// Paragraphe du prompt système : ce que le client a dit lors d'échanges
// précédents (aucun autre détail personnel).
// « Recommandé par l'assistant Hôtel le 24/12 (demande : …) ».
export function texteRecommandation(r: RecommandationMemoire): string {
  const d = /^\d{4}-\d{2}-\d{2}/.test(r.le) ? `${r.le.slice(8, 10)}/${r.le.slice(5, 7)}` : "";
  return `Recommandé par l'assistant ${r.par} vers l'assistant ${r.vers}${d ? ` le ${d}` : ""}${r.demande ? ` (demande : ${r.demande})` : ""}`;
}

// Ajoute une recommandation à la mémoire (5 dernières gardées).
export function ajouterRecommandation(memoire: MemoireContact, r: RecommandationMemoire): MemoireContact {
  return { ...memoire, recommandations: [...(memoire.recommandations ?? []), r].slice(-LIMITES_MEMOIRE.recommandations) };
}

export function textePromptMemoire(memoire: MemoireContact): string {
  const prefs = memoire.preferences ?? [];
  const resume = memoire.resume?.texte?.trim();
  const recos = memoire.recommandations ?? [];
  if (!prefs.length && !resume && !recos.length) return "";
  const allergies = prefs.filter((p) => p.type === "allergie").map((p) => p.texte);
  const autres = prefs.filter((p) => p.type !== "allergie").map((p) => p.texte);
  return [
    "",
    "Ce que ce client t'a dit lors d'échanges précédents (à respecter sans le lui réciter ; s'il dit que ce n'est plus vrai, tiens-en compte) :",
    ...(resume ? [`- Résumé des échanges précédents : ${resume}`] : []),
    ...recos.map((r) => `- ${texteRecommandation(r)}.`),
    ...(allergies.length ? [`- Allergies : ${allergies.join(", ")}. Ne propose jamais un plat qui en contient d'après les informations du menu ; en cas de doute, dis-le et propose le transfert à l'équipe.`] : []),
    ...(autres.length ? [`- Préférences : ${autres.join(" ; ")}. Quand c'est pertinent pour un plat commandé, ajoute-les en remarque de la ligne.`] : []),
  ].join("\n");
}

// --- Adresse ------------------------------------------------------------------------

export function adresseMemoireDepuis(a: { texte: string | null; quartier: string | null; code_postal: string | null; ville?: string | null; latitude: number | null; longitude: number | null }, maintenant: Date): AdresseMemoire | null {
  if (!a.texte?.trim()) return null;
  return { texte: a.texte.trim(), quartier: a.quartier ?? null, code_postal: a.code_postal ?? null, ville: a.ville ?? null, latitude: a.latitude ?? null, longitude: a.longitude ?? null, enregistree_le: maintenant.toISOString() };
}

const distanceM = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const r = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.latitude * Math.PI) / 180) * Math.cos((b.latitude * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(x));
};

// Même adresse que l'adresse habituelle : même texte (rue et numéro) et même
// code postal s'ils sont connus, ou moins de 40 m entre les deux positions.
export function memeAdresse(a: { texte: string | null; code_postal?: string | null; latitude?: number | null; longitude?: number | null } | null | undefined, b: AdresseMemoire | null | undefined): boolean {
  if (!a || !b || !a.texte || !b.texte) return false;
  const rue = (t: string) => normaliserMemoire(t).replace(/\b\d{5}\b.*$/, "").replace(/\b(rue|avenue|av|bd|boulevard|allee|chemin|place|impasse)\b/g, (m) => m.slice(0, 2)).trim();
  if (rue(a.texte) === rue(b.texte) && (!a.code_postal || !b.code_postal || a.code_postal.replace(/\s/g, "") === b.code_postal.replace(/\s/g, ""))) return true;
  if (a.latitude != null && a.longitude != null && b.latitude != null && b.longitude != null) return distanceM({ latitude: a.latitude, longitude: a.longitude }, { latitude: b.latitude, longitude: b.longitude }) < 40;
  return false;
}

// --- Oubli ------------------------------------------------------------------------

// « Oublie mes informations », « supprimez mes données », « efface mon
// adresse », « forget my data ».
export function intentionOubli(texte: string | null | undefined): boolean {
  if (!texte) return false;
  const t = normaliserMemoire(texte);
  if (t.length > 120) return false;
  return (
    /\b(oublie|oubliez|oublier|efface|effacez|effacer|supprime|supprimez|supprimer)\b.{0,25}\b(mes|mon|ma|toutes? mes)\b.{0,20}\b(info|infos|information|informations|donnees|coordonnees|adresse|preferences|historique)\b/.test(t) ||
    /\b(forget|delete|erase|remove)\b.{0,20}\b(my)\b.{0,15}\b(info|information|data|details|address)\b/.test(t)
  );
}

// Mémoire après « oublie mes informations » : seule la date reste (les
// commandes antérieures ne servent plus de commande habituelle).
export const memoireApresOubli = (maintenant: Date): MemoireContact => ({ oubli_le: maintenant.toISOString() });

// tutoiement null : formule neutre (ton de l'entreprise inconnu).
export function texteOubliConfirme(tutoiement: boolean | null, langue: "fr" | "en" = "fr"): string {
  if (langue === "en") return "Done: I have erased your address, your preferences, your usual order and the summary of our conversations. Orders you already placed stay on record with the business for their follow-up.";
  if (tutoiement === null) return "C'est fait : adresse, préférences, commande habituelle et résumé des échanges effacés. Les commandes déjà passées restent enregistrées chez l'établissement pour leur suivi.";
  return tutoiement
    ? "C'est fait : j'ai effacé ton adresse, tes préférences, ta commande habituelle et le résumé de nos échanges. Les commandes déjà passées restent enregistrées chez l'établissement pour leur suivi."
    : "C'est fait : j'ai effacé votre adresse, vos préférences, votre commande habituelle et le résumé de nos échanges. Les commandes déjà passées restent enregistrées chez l'établissement pour leur suivi.";
}

// --- Résumé client (migration 058) ----------------------------------------------

export const DELAI_FIN_CONVERSATION_MS = 2 * 3600_000;

export const PROMPT_RESUME = [
  "Tu tiens à jour la fiche d'un client pour l'entreprise qui lui répond (restaurant, commerce, service).",
  "On te donne le résumé précédent (peut-être vide) et les derniers messages d'une conversation terminée.",
  "Écris le nouveau résumé : 2 lignes au plus, 300 caractères au plus, en français, phrases courtes, sans formule de politesse.",
  "Garde seulement ce qui sert pour la suite : demandes, habitudes (plats ou produits choisis, moments, mode de retrait ou de livraison), préférences, allergies alimentaires, ce qui reste à faire.",
  "Fusionne avec le résumé précédent : garde ce qui reste vrai, remplace ce qui a changé.",
  "N'écris JAMAIS de donnée sensible : santé (sauf allergies et intolérances alimentaires), religion, opinions politiques, origine, vie sexuelle, situation financière, données bancaires, mots de passe, numéros de pièce d'identité. N'écris ni adresse (même partielle : rue, quartier, code postal, ville de livraison), ni téléphone, ni e-mail, ni lien : ils sont déjà gardés ailleurs. Écris par exemple « commande en livraison », jamais où.",
  "N'invente rien. Si la conversation n'apporte rien d'utile, renvoie le résumé précédent tel quel (ou null s'il est vide).",
  'Réponds en JSON : {"resume": "…"} ou {"resume": null}.',
].join("\n");

type MessageResume = { direction: string; auteur?: string | null; contenu: string | null };

// Transcription compacte des derniers messages (les plus récents gardés,
// 6 000 caractères au plus) ; messages vides ignorés.
export function transcriptionPourResume(messages: MessageResume[], max = 6000): string {
  const lignes = messages
    .filter((m) => m.contenu && m.contenu.trim())
    .map((m) => {
      const qui = m.direction === "entrant" ? "Client" : m.auteur === "ia" ? "Assistant" : m.auteur === "systeme" ? "Message automatique" : "Équipe";
      return `${qui} : ${m.contenu!.replace(/\s+/g, " ").trim().slice(0, 500)}`;
    });
  const garde: string[] = [];
  let total = 0;
  for (let i = lignes.length - 1; i >= 0; i--) {
    total += lignes[i].length + 1;
    if (total > max) break;
    garde.unshift(lignes[i]);
  }
  return garde.join("\n");
}

// Résumé renvoyé par le modèle : 2 lignes et 300 caractères au plus, sans
// guillemets ni puces ; vide → null.
// Coordonnées retirées côté serveur même si le modèle les recopie (vu en
// production le 23/12 : « Adresse de livraison : 6 rue de la Pomme… ») :
// toute phrase qui contient une adresse, un code postal, un téléphone, un
// e-mail ou un lien est supprimée. L'adresse est déjà gardée à part
// (memoire.adresse), effaçable par l'oubli.
const COORDONNEES = [
  /\badresse\b|\baddress\b|\bt[ée]l[ée]phone\b|\bphone\b|\bnum[ée]ro\s+(de\s+)?(t[ée]l|portable|mobile)/i,
  /\b\d+\s*(bis|ter)?\s*,?\s*(rue|avenue|av\.?|bd|boulevard|all[ée]e|chemin|impasse|place|route|quai|cours|street|st\.?|road)\b/i,
  /\b(rue|avenue|boulevard|all[ée]e|impasse|chemin|quai)\s+(de\s+la\s+|de\s+l['’]|du\s+|des\s+|de\s+)?[A-ZÀ-Ý]/,
  /\b\d{5}\b/,
  /\+?\d[\d .-]{7,}\d/,
  /[^\s@]+@[^\s@]+\.[^\s@]+/,
  /https?:\/\/|www\./i,
];

export function sansCoordonnees(texte: string): string {
  return texte
    .split(/(?<=[.;!?])\s+/)
    .filter((phrase) => !COORDONNEES.some((r) => r.test(phrase)))
    .join(" ")
    .trim();
}

export function nettoyerResume(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const lignes = v
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => sansCoordonnees(l.replace(/^[\s\-•*·"«]+|[\s"»]+$/g, "").trim()))
    .filter(Boolean)
    .slice(0, 2);
  const texte = lignes.join("\n").slice(0, LIMITES_MEMOIRE.resume).trim();
  return texte.length >= 3 ? texte : null;
}

// Résumé saisi par l'entreprise sur la fiche du contact (vide = effacé).
export function validerResumeEntreprise(v: unknown): { ok: true; texte: string | null } | { ok: false; erreur: string } {
  if (v === null || v === undefined) return { ok: true, texte: null };
  if (typeof v !== "string") return { ok: false, erreur: "Résumé invalide." };
  const t = v.replace(/\r/g, "").trim();
  if (t.length > LIMITES_MEMOIRE.resumeEntreprise) return { ok: false, erreur: `Résumé : ${LIMITES_MEMOIRE.resumeEntreprise} caractères au plus.` };
  return { ok: true, texte: t || null };
}
