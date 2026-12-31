import { normaliser } from "@/lib/restaurant/commandes-commun";

// ============================================================================
// Articles écrits librement par le client, commun à tous les métiers (test
// réel du 31/12 à 19:12 : « 1 crispy chicken », l'IA a transmis la référence
// du Double Cheese et le serveur l'a ajoutée sans la comparer au message).
// Un nom est « certain » s'il est écrit en entier (majuscules, accents, pluriel
// et espaces ignorés). Faute de frappe, morceau de nom ou plusieurs articles
// possibles : le client confirme (« Tu veux dire Crispy Chicken ? »). Jamais un
// article mis à la place d'un autre.
// ============================================================================

export type ArticleCatalogue = { id: string; nom: string; indisponible?: boolean };
export type ArticleEcrit = { id: string; nom: string; quantite: number; indisponible?: boolean };
export type LectureArticles = {
  certains: ArticleEcrit[];
  // Articles possibles pour les mots reconnus sans certitude.
  doutes: ArticleEcrit[];
  // Mots compris nulle part (ni article, ni formule de demande).
  reste: string[];
};

const VIDES = new Set("de du des d la le les l a au aux et".split(" "));
const NOMBRES: Record<string, number> = { un: 1, une: 1, one: 1, deux: 2, two: 2, trois: 3, three: 3, quatre: 4, four: 4, cinq: 5, five: 5, six: 6, sept: 7, seven: 7, huit: 8, eight: 8, neuf: 9, nine: 9, dix: 10, ten: 10, douze: 12 };
const TAILLE = /^(x?\d+x?|cl|ml|g|kg|pcs|pieces?)$/;
const singulier = (m: string) => (m.length > 3 ? m.replace(/[sx]$/, "") : m);

// Mots dits autour d'une demande, à l'écrit comme dans un vocal transcrit
// (test réel du 31/12 à 19:30 : « Pardon, je voudrais aussi rajouter un
// cheeseburger. » partait à l'IA à cause de « pardon »).
const ACCROCHES = "pardon pardonne pardonnez excuse excuses excusez desole desolee desoles finalement enfin bon ben bah beh eh euh heu hum hmm oups attends attend attendez tiens dis dites ecoute ecoutez donc coup fait sinon voila puis apres ensuite et mais hey he hello allo derangement egalement vraiment simplement seulement maintenant vite possible stp svp sorry actually also".split(" ");
const EST_ACCROCHE = new Set([...ACCROCHES, ..."ah oh oui ouais ok d accord alors juste en au du merci mince zut bonjour bonsoir salut coucou non".split(" ")]);
// Tournures entières sans rapport avec l'article.
const TOURNURES = /\b(j ai (juste )?change d avis|avec (ca|cela)|pendant (que )?(j y|tu y|vous y|on y) (pense|suis|es|etes|est)|(tant|pendant) qu (a|on) (faire|y est)|si (c est|ce n est pas trop|tu (peux|veux)|vous (pouvez|voulez)|possible)( possible| tard)?|pour (moi|nous|lui|elle|eux|(mon|ma|mes) [a-z]+)|j ai (encore |tres |trop )?faim|(du|pour le) derangement|une? derniere chose|tout compte fait|en fin de compte)\b/g;
const sansTournures = (t: string) => normaliser(t).replace(TOURNURES, " ").replace(/\s+/g, " ").trim();
// Le message sans ses premiers mots (« ah pardon, et finalement… »).
export function sansAccroche(t: string): string {
  const mots = sansTournures(t).split(" ");
  while (mots.length > 1 && EST_ACCROCHE.has(mots[0])) mots.shift();
  return mots.join(" ");
}

// Mots d'une demande d'ajout ou de commande, sans nom d'article.
const MOTS_DEMANDE = new Set(
  "je j ai avais veux veut voudrais voudrai voulais voulait aimerais aimerai souhaite souhaiterais peux peut pouvez pourrais pourriez possible on est ce que qu il c serait de d du des la le les l un une deux et ah oh oui ouais ok d accord non stp svp s te vous nous plait bonjour bonsoir salut coucou merci mince zut alors juste aussi encore en plus a au aux ma mon mes ta ton votre cette commande commander panier dedans dessus rajouter rajoute rajoutes rajoutez ajouter ajoute ajoutes ajoutez oublie oublier completer complete modifier changer prendre prends prend prendrais prendrai mettre mets met mettez donne donnez donner moi article articles produit produits plat plats chose choses truc trucs autre autres quelque quelques me tu i would like want forgot add to my order something some items please can you and with moins fois cela ca".split(" ").concat(ACCROCHES)
);

function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let avant = Array.from({ length: b.length + 1 }, (_, i) => i);
  let avant2: number[] = [];
  for (let i = 1; i <= a.length; i++) {
    const ligne = [i];
    for (let j = 1; j <= b.length; j++) {
      ligne[j] = Math.min(avant[j] + 1, ligne[j - 1] + 1, avant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Deux lettres inversées (« cripsy »).
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) ligne[j] = Math.min(ligne[j], avant2[j - 2] + 1);
    }
    avant2 = avant;
    avant = ligne;
  }
  return avant[b.length];
}
const son = (m: string) => m.replace(/ph/g, "f").replace(/ck|qu|q|c(?![eih])/g, "k").replace(/y/g, "i").replace(/(.)\1+/g, "$1");
// Même mot à une ou deux fautes près.
function proche(a: string, b: string): boolean {
  if (a === b) return true;
  const [x, y] = [son(a), son(b)];
  const l = Math.min(x.length, y.length);
  if (l < 4) return x === y && l >= 3;
  const max = l >= 7 ? 2 : 1;
  return distance(x, y, max) <= max;
}

const estDemande = (m: string) => MOTS_DEMANDE.has(m) || (m.length >= 5 && [...MOTS_DEMANDE].some((d) => d.length >= 5 && distance(m, d, 1) <= 1));

// Ce que le client nomme, une fois la demande retirée ; [] : il veut voir les
// articles (« je voudrai rajouter un article »).
export const motsHorsDemande = (t: string) => sansTournures(t).split(" ").filter((m) => m && !estDemande(m) && !(m in NOMBRES) && !/^\d{1,2}$/.test(m));

// Nom incomplet mais sans faute (« la robe » pour « Robe Awa »).
export function nomPartiel(t: string, nom: string): boolean {
  const n = normaliser(nom).split(" ").map(singulier);
  const vus = motsHorsDemande(t).map(singulier).filter((m) => m.length >= 3);
  return vus.some((m) => n.includes(m)) && !vus.some((m) => !n.includes(m) && n.some((x) => proche(m, x)));
}

type Nom = ArticleCatalogue & { mots: string[]; tailles: string[]; colle: string };
function preparer(catalogue: ArticleCatalogue[]): Nom[] {
  const noms = catalogue.map((a) => {
    const tous = normaliser(a.nom).split(" ").filter((m) => m && !VIDES.has(m)).map(singulier);
    const mots = tous.filter((m) => !TAILLE.test(m));
    return { ...a, tous, mots };
  });
  return noms
    .filter((n) => n.tous.length)
    .map(({ tous, mots, ...a }) => {
      // « Nuggets x9 » s'écrit « nuggets », sauf si seul le nombre distingue
      // deux articles.
      const seul = mots.length > 0 && noms.filter((n) => n.mots.join(" ") === mots.join(" ")).length === 1;
      const retenus = seul ? mots : tous;
      return { ...a, mots: retenus, tailles: tous.filter((m) => !retenus.includes(m)), colle: retenus.join("") };
    });
}

const memesMots = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(" ") === [...b].sort().join(" ");
const estCoca = (n: Nom, mots: string[]) => n.colle === "cocacola" && mots.length === 1 && mots[0] === "coca";

export function lireArticlesEcrits(texte: string, catalogue: ArticleCatalogue[]): LectureArticles {
  const noms = preparer(catalogue);
  const tous = sansTournures(texte).split(" ").filter(Boolean);
  const utiles = tous.map((m, i) => ({ m: singulier(m), i })).filter((x) => !VIDES.has(x.m));

  // Noms écrits en entier, du plus long au plus court.
  type Trouve = { noms: Nom[]; de: number; a: number };
  const trouves: Trouve[] = [];
  for (let de = 0; de < utiles.length; de++)
    for (let a = de; a < Math.min(utiles.length, de + 8); a++) {
      const mots = utiles.slice(de, a + 1).map((x) => x.m);
      const colle = mots.join("");
      const n = noms.filter((x) => memesMots(x.mots, mots) || (x.colle === colle && colle.length >= 4) || estCoca(x, mots));
      if (n.length) trouves.push({ noms: n, de, a });
    }
  trouves.sort((x, y) => y.a - y.de - (x.a - x.de) || x.de - y.de);
  const pris = new Set<number>();
  const certains: ArticleEcrit[] = [];
  const rangs = new Map<string, number>();
  const doutes = new Map<string, ArticleEcrit>();
  const place = (de: number, a: number, tailles: string[]) => {
    let fin = a;
    while (tailles.length && utiles[fin + 1] && tailles.includes(utiles[fin + 1].m)) fin++;
    for (let k = de; k <= fin; k++) pris.add(k);
    // Quantité juste avant (« 2 », « deux », « 2x ») ou juste après (« x2 »).
    const nombre = (k: number, apres = false) => {
      const m = utiles[k]?.m;
      if (!m || pris.has(k)) return null;
      const chiffre = (apres ? /^(?:x(\d{1,2})|(\d{1,2})x)$/ : /^x?(\d{1,2})x?$/).exec(m);
      const v = chiffre ? Number(chiffre[1] ?? chiffre[2]) : apres ? undefined : NOMBRES[tous[utiles[k].i]];
      if (!v) return null;
      pris.add(k);
      return v;
    };
    if (utiles[de - 1]?.m === "x" && /^\d{1,2}$/.test(utiles[de - 2]?.m ?? "")) {
      pris.add(de - 1);
      return nombre(de - 2) ?? 1;
    }
    return nombre(de - 1) ?? nombre(fin + 1, true) ?? 1;
  };
  for (const t of trouves) {
    if (Array.from({ length: t.a - t.de + 1 }, (_, k) => t.de + k).some((k) => pris.has(k))) continue;
    // « double cheese burger » : Double Cheese ou Cheese Burger ?
    const rivaux = trouves.filter((o) => o.a - o.de === t.a - t.de && o.de <= t.a && o.a >= t.de).flatMap((o) => o.noms);
    const [de, a] = rivaux.length > t.noms.length ? [t.de, Math.max(...trouves.filter((o) => o.a - o.de === t.a - t.de && o.de <= t.a && o.a >= t.de).map((o) => o.a))] : [t.de, t.a];
    const quantite = place(de, a, t.noms[0].tailles);
    const uniques = [...new Map(rivaux.map((n) => [n.id, n])).values()];
    const ligne = (n: Nom): ArticleEcrit => ({ id: n.id, nom: n.nom, quantite, ...(n.indisponible ? { indisponible: true } : {}) });
    if (uniques.length === 1) {
      const deja = certains.find((c) => c.id === uniques[0].id);
      if (deja) deja.quantite += quantite;
      else certains.push(ligne(uniques[0]));
      rangs.set(uniques[0].id, Math.min(t.de, rangs.get(uniques[0].id) ?? t.de));
    } else for (const n of uniques) doutes.set(n.id, ligne(n));
  }

  // Dans l'ordre du message.
  certains.sort((x, y) => rangs.get(x.id)! - rangs.get(y.id)!);

  // Mots qui restent : noms avec une faute ou incomplets.
  const libres = utiles.map((x, k) => ({ ...x, k })).filter((x) => !pris.has(x.k) && !MOTS_DEMANDE.has(tous[x.i]) && !TAILLE.test(x.m) && !(tous[x.i] in NOMBRES));
  const notes = noms.map((n) => {
    const vus = libres.filter((x) => n.mots.some((m) => proche(x.m, m)) || (x.m.length >= 7 && proche(x.m, n.colle)));
    // « menu » seul désigne le menu, pas une formule.
    return { n, vus: vus.some((x) => !["menu", "carte"].includes(x.m)) ? vus : [], colle: vus.some((x) => x.m.length >= 7 && proche(x.m, n.colle)) };
  });
  const poids = (x: (typeof notes)[number]) => (x.colle ? x.n.mots.length : x.vus.length);
  const max = Math.max(0, ...notes.map(poids));
  const restants = new Set(libres.map((x) => x.k));
  if (max > 0) {
    const retenus = notes.filter((x) => poids(x) === max);
    // Nom complet à une faute près : préféré à un nom plus long.
    const complets = retenus.filter((x) => poids(x) === x.n.mots.length);
    const choisis = (complets.length ? complets : retenus).slice(0, 10);
    const ks = choisis[0].vus.map((x) => x.k);
    const quantite = place(Math.min(...ks), Math.max(...ks), []);
    for (const x of choisis) {
      for (const v of x.vus) restants.delete(v.k);
      doutes.set(x.n.id, { id: x.n.id, nom: x.n.nom, quantite, ...(x.n.indisponible ? { indisponible: true } : {}) });
    }
  }
  return { certains, doutes: [...doutes.values()], reste: utiles.filter((_, k) => restants.has(k) && !pris.has(k)).map((x) => tous[x.i]).filter((m) => !estDemande(m)) };
}

// Le message ne fait que demander des articles (« tu peux rajouter un crispy
// chicken », « 1 crispy chicken ») : le serveur s'en occupe, sans l'IA.
export function demandeSimple(texte: string, l: LectureArticles): boolean {
  // « Ah non, rajoute un coca » : « non » n'annule rien.
  const n = /\b(r?aj+out\w*|mets|mettez)\b/.test(normaliser(texte)) ? sansAccroche(texte) : sansTournures(texte);
  if (l.reste.length || (!l.certains.length && !l.doutes.length)) return false;
  if (/\b(chang\w*|modif\w*|remplac\w*|place|plutot|lieu|pas|non|sans|avec)\b/.test(n)) return false;
  return !texte.includes("?") || /\b(r?ajou\w*|veux|voudrai\w*|aimerai\w*|prends?|mets|mettre|peux|peut|pouvez|encore|add)\b/.test(n);
}

// --- « Tu veux dire Crispy Chicken ? » ------------------------------------------

export function texteConfirmerArticle(articles: ArticleEcrit[], { tu, en }: { tu: boolean; en?: boolean }): string {
  if (articles.length > 1) return en ? "Which one do you mean? 👇" : tu ? "Je veux être sûr de bien noter : tu veux dire lequel ? 👇" : "Je veux être sûr de bien noter : vous voulez dire lequel ? 👇";
  const [a] = articles;
  const nom = `${a.quantite > 1 ? `${a.quantite} × ` : ""}${a.nom}`;
  return en ? `Do you mean ${nom}?` : `${tu ? "Tu veux" : "Vous voulez"} dire ${nom} ?`;
}

// Article de la dernière question posée, pour un « oui » écrit.
export function articleAConfirmer(dernierEnvoi: string | null | undefined, catalogue: ArticleCatalogue[]): ArticleEcrit | null {
  const m = /(?:Tu veux dire|Vous voulez dire|Do you mean) (?:(\d{1,2}) × )?(.+?)\s?\?/.exec(dernierEnvoi ?? "");
  const a = m && catalogue.find((x) => normaliser(x.nom) === normaliser(m[2]));
  return a ? { id: a.id, nom: a.nom, quantite: Number(m![1]) || 1 } : null;
}

// --- Contrôle d'une référence choisie par l'IA --------------------------------------

export type ControleArticle = { ok: true } | { remplacer: ArticleEcrit } | { indisponible: string } | { confirmer: ArticleEcrit[] };

// L'article que l'IA veut ajouter est-il celui que le client a écrit ?
// `echanges` : derniers messages, du plus récent au plus ancien ; `connus` :
// mots d'options (« L », « sans glaçons ») ; `partiel` : « la robe » suffit
// quand un seul article du catalogue la porte (boutique, produits décrits).
export function controlerArticle(a: ArticleEcrit, texte: string, catalogue: ArticleCatalogue[], o: { echanges: string[]; connus?: (mot: string) => boolean; dejaPris?: string[]; partiel?: boolean }): ControleArticle {
  const l = lireArticlesEcrits(texte, catalogue);
  if (l.certains.some((c) => c.id === a.id)) return { ok: true };
  const nommes = (t: string) => lireArticlesEcrits(t, catalogue).certains.map((c) => c.id);
  // « Oui, et aussi un crispy chicken » : l'article proposé juste avant.
  const propose = o.echanges[0] ? nommes(o.echanges[0]) : [];
  const accepte = /^(oui|ouais|ok|yes|d accord|vas y|volontiers)\b/.test(normaliser(texte));
  if (accepte && propose.includes(a.id)) return { ok: true };
  if (o.partiel && l.doutes.length === 1 && l.doutes[0].id === a.id && nomPartiel(texte, a.nom)) return { ok: true };
  if (l.doutes.length) return { confirmer: l.doutes };
  const libres = l.certains.filter((c) => !o.dejaPris?.includes(c.id));
  if (libres.length) return libres[0].indisponible ? { indisponible: libres[0].nom } : { remplacer: libres[0] };
  if (!l.certains.length) {
    if (propose.length === 1 && propose[0] === a.id) return { ok: true };
    if (l.reste.every((m) => o.connus?.(m)) && o.echanges.some((t) => nommes(t).includes(a.id))) return { ok: true };
  }
  return { confirmer: [a] };
}
