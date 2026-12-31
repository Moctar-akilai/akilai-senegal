import { memeAdresse, type MemoireContact } from "@/lib/contacts/memoire-commun";
import {
  adresseComplete,
  fraisAuTarifPrestataire,
  normaliser,
  separerAdresse,
  zonePour,
  type AdresseLivraison,
  type Langue,
  type ModeCommande,
  type Panier,
  type ReglagesCommande,
  type ZoneLivraison,
} from "@/lib/restaurant/commandes-commun";
import { geocoderAdresseVerifiee, paysEtablissement, rueSaisie, type geocoderAdresse, type ResultatGeocodage } from "./geocodage";
import type { Interactif } from "./interactifs";

// ============================================================================
// Étape « adresse de livraison » d'une commande WhatsApp, UNIQUE pour tous les
// métiers (Restaurant, Commerce…) : questions, adresse habituelle, réponses
// libres, code postal et quartier, recherche contrôlée sur la carte,
// confirmation par le client, zones. Aucun métier n'en écrit sa version :
// seuls les mots changent (`mots`).
// Règle : aucune adresse n'arrive au récapitulatif sans position connue
// (trouvée sur la carte et confirmée, partagée, ou d'une commande passée).
// ============================================================================

export type PanierAdresse = Pick<Panier, "mode" | "adresse" | "creneau" | "table_nom" | "adresse_habituelle_refusee" | "recap_empreinte" | "recap_le">;
export type ContexteEtapeAdresse = {
  panier: PanierAdresse;
  livraison: ReglagesCommande["livraison"];
  modes: readonly ModeCommande[];
  // Position de l'établissement (zones par distance, pays).
  origine: { latitude: number; longitude: number } | null;
  devise: string;
  canal: string;
  tutoiement: boolean;
  interactifs: boolean;
  memoire: MemoireContact;
  positionClient: { latitude: number; longitude: number; adresse: string | null } | null;
  positionDuMessage: boolean;
  geocodage: boolean;
  // Nommé dans « Je ne livre pas encore… » (plusieurs établissements).
  nomEtablissement: string | null;
  // Rue écrite sans ville : cherchée d'abord dans cette ville.
  villeProche?: string | null;
  mots: { retrait: string; lieu: string };
};
export type EtapeAdresse = "adresse_habituelle" | "adresse" | "code_postal" | "quartier" | "hors_zone" | "position" | "confirmation_adresse";
export const ETAPES_ADRESSE: readonly string[] = ["adresse_habituelle", "adresse", "code_postal", "quartier", "hors_zone", "position", "confirmation_adresse"] satisfies EtapeAdresse[];
type Localisation = { latitude: number; longitude: number; label: string; adresse: string };
export type QuestionAdresse = { etape: EtapeAdresse; texte: string; rappel: string; explication: string; interactif: Interactif | null; localisation: Localisation | null };
type Recherche = { geocoder?: typeof geocoderAdresse; langue?: Langue };

const texte = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const joindre = (...parties: (string | null | undefined)[]) => parties.map((p) => (p ?? "").trim()).filter(Boolean).join(" ");

// --- Lecture de ce que le client écrit ---------------------------------------------

const OUI = /^(oui|ouais|ouai|ok|okay|d accord|dac|ca marche|tout est (bon|correct|ok|parfait|juste)|c est tout bon|c est (bien )?(ca|elle|celle la|la bonne|bon|correct|parfait)|exact|exactement|parfait|correct|tout a fait|yes|yep|yeah|sure|that s right|je confirme|confirme|confirmer|valide|valider|go|top|super|nickel|impeccable|bien sur|vas y|vas y stp|allez|allez y|volontiers|je veux bien|avec plaisir|pourquoi pas|carrement|ajoute|ajoute le|ajoute la|ajoute moi ca|ajouter)( (merci|c est (bien )?(ca|bon|parfait)|parfait|top|super|oui|ok|merci beaucoup|volontiers|vas y|stp|svp|s il te plait|avec plaisir|je veux bien))*$/;
const NON = /^(non|nan|no|nope|pas (ca|bon|la bonne|celle la)|c est pas (ca|bon|la bonne|celle la)|ce n est pas (ca|la bonne)|faux|erreur|mauvaise adresse|corriger|a corriger|modifier|changer)( .*)?$/;
export const reponseOui = (t: string) => OUI.test(normaliser(t));
export const reponseNon = (t: string) => NON.test(normaliser(t));

// Adresse probable : un numéro et un mot de voie, ou un code postal.
export function ressembleAdresse(t: string): boolean {
  const n = normaliser(t);
  if (/\b\d{5}\b/.test(n)) return true;
  return /\d/.test(n) && /\b(rue|avenue|av|bd|boulevard|chemin|ch|allees?|impasse|place|pl|route|rte|quai|cours|square|sq|residence|res|lotissement|villa|cite|passage|voie|street|st|road|rd|lane|cite|quartier|immeuble|batiment|bat)\b/.test(n);
}

// Réponse libre à « Je te livre au … comme d'habitude, ou tu passes la
// récupérer ? » (test du 29/12 à 16:41 : « Oui a cette adresse » n'était pas
// reconnu). null : les règles ne suffisent pas (l'IA classe en secours).
export type ReponseMode = "livraison_habituelle" | "livraison" | "a_emporter" | "sur_place" | "autre_adresse";
export function reponseModeLibre(t: string, habituelle: boolean): ReponseMode | null {
  const n = normaliser(t);
  if (!n || t.includes("?")) return null;
  if (ressembleAdresse(t)) return "autre_adresse";
  const livr = /\b(livr\w*|delivery|deliver)\b/.test(n);
  const retrait =
    /\b(je passe|passer? (la |le )?(prendre|chercher|recuperer)|je (viens|viendrai|vais venir|passerai)|venir (la |le )?(chercher|prendre|recuperer)|je (la |le )?(recupere|recupererai|prends|prendrai)|recuperer|emporter|retrait|a emporter|take ?away|pick ?up|collect|chercher)\b/.test(n);
  if (retrait && !livr) return "a_emporter";
  if (/\b(sur place|au restaurant|manger la bas|dine in|eat in)\b/.test(n) && !livr) return "sur_place";
  if (/\b(autre adresse|ailleurs|pas (a |chez )?(cette|la meme) adresse|nouvelle adresse|une autre)\b/.test(n)) return "autre_adresse";
  if (/^(non|nan|no|nope|pas)\b/.test(n)) return null;
  const habituelleTexte = /\b(meme adresse|cette adresse|a l adresse|chez moi|a la maison|domicile|comme d hab\w*|comme d habitude|comme la derniere fois|comme toujours|comme avant|pareil|la bas|la meme|ici meme)\b/.test(n);
  const accord = /^(oui|ouais|ouai|ouep|ok|okay|okey|d accord|dac|parfait|volontiers|yes|yep|yeah|sure|top|super|nickel|go|carrement|bien sur|exact|exactement|ca marche|vas y|allez|avec plaisir|stp|svp|s il te plait|merci|livre|livrez)\b/.test(n);
  if (habituelle && (habituelleTexte || (accord && n.split(" ").length <= 8))) return "livraison_habituelle";
  if (livr) return habituelle ? "livraison_habituelle" : "livraison";
  return null;
}

// Mots d'une phrase qui ne font pas partie de l'adresse.
const HORS_ADRESSE = new Set(
  "non nan no nope oui ok alors bon ben mais en fait finalement plutot plus pas merci desole pardon stp svp je j tu te t me m moi peux veux voudrais prefere aimerais faut faudrait livre livrer livrez livres livraison amene envoie envoyer mets mettre change changer corrige corriger c est ce sera serait cette mon ma mes nouvelle autre une l adresse la-bas chez au aux a sur vers suis habite habitons loge trouve on nous sommes est bonjour bonsoir salut coucou hello voici ici dans pres cote".split(" ")
);
const NUMERO_ET_VOIE = /(?<![\p{L}\d])\d{1,4}\s*(?:bis|ter|quater|[a-d])?\s*,?\s+(?:rue|r|avenue|av|ave|boulevard|bd|blvd|chemin|ch|all[ée]es?|impasse|place|pl|route|rte|quai|cours|r[ée]sidence|lotissement|villa|cit[ée]|passage|sentier|voie|square|faubourg|esplanade|street|st|road|rd)(?![\p{L}])/iu;
const FIN_POLIE = /[\s,.!]*(?<![\p{L}\d])(?:stp|svp|s['’ ]?il (?:te|vous) pla[iî]t|merci(?: beaucoup| bien)?|please|plut[oô]t|finalement)[\s.!]*$/iu;

// « Non au 10 rue de la faourette stp » → « 10 rue de la faourette » ;
// « c'est 31100 » → « 31100 ». Une adresse seule n'est jamais changée. (Test
// réel du 31/12, #007 : « Non au 10 rue… » gardé tel quel, donc introuvable.)
export function nettoyerAdresse(t: string | null | undefined): string {
  const brut = (t ?? "").replace(/\s+/g, " ").trim();
  let x = brut;
  while (FIN_POLIE.test(x)) x = x.replace(FIN_POLIE, "");
  const code = /\bcode postal\b\D*(\d{5}\b.*)$/i.exec(x);
  if (code && !NUMERO_ET_VOIE.test(x)) return code[1].trim();
  const premier = (y: string) => /^([\p{L}]+(?:-(?:moi|la|le|les|bas))*)(?:[\s'’,:.!-]+|$)/u.exec(y);
  const inutile = (m: RegExpExecArray | null) => !!m && HORS_ADRESSE.has(normaliser(m[1]).split(" ")[0]);
  if (inutile(premier(x))) {
    const voie = NUMERO_ET_VOIE.exec(x);
    if (voie) x = x.slice(voie.index);
    else for (let m = premier(x); inutile(m); m = premier(x)) x = x.slice(m![0].length);
  }
  return x.trim() || brut;
}

// Adresse à chercher dans une phrase : « Je suis au 15 rue de la faourette »
// → « 15 rue de la faourette » (test réel du 31/12 à 13:00 : la phrase entière
// était comparée à la rue trouvée, donc refusée).
export function adresseDansPhrase(t: string): string {
  const x = nettoyerAdresse(t);
  const voie = NUMERO_ET_VOIE.exec(x);
  return voie ? x.slice(voie.index).trim() : x;
}

// « 75018 », « 75018 Paris », « Paris », « Toulouse 31000 » : code postal
// ou ville seuls, qui complètent l'adresse déjà écrite.
export function estComplementAdresse(t: string): boolean {
  const x = t.replace(/\s+/g, " ").trim();
  if (!x || x.length > 60 || /\b(rue|avenue|av|bd|boulevard|chemin|allee|allée|impasse|place|route|quai|cours)\b/i.test(x)) return false;
  return /^\d{5}(\s+[A-Za-zÀ-ÿ'’ -]{2,50})?$/.test(x) || /^[A-Za-zÀ-ÿ'’ -]{2,50}(\s+\d{5})?$/.test(x);
}

// Résultat d'un géocodage contrôlé appliqué à l'adresse du panier : rue,
// code postal et ville viennent tous du même résultat (récapitulatif
// identique à l'adresse confirmée sur la carte).
export function adresseGeocodee(base: AdresseLivraison, g: ResultatGeocodage): AdresseLivraison {
  const n = numeroRue(g, base.texte);
  return {
    ...base,
    texte: n.rue ?? base.texte,
    code_postal: g.code_postal ?? base.code_postal,
    ville: g.ville ?? base.ville ?? null,
    latitude: g.latitude,
    longitude: g.longitude,
    adresse_geocodee: n.libelle,
    confirmee: false,
    introuvable: null,
    villes_possibles: null,
  };
}

// Rue trouvée sans numéro (le service ne connaît que la rue) : le numéro
// écrit par le client est gardé devant, sur la carte comme au récapitulatif.
export function numeroRue(g: ResultatGeocodage, saisie: string | null | undefined): { rue: string | null; libelle: string } {
  const num = /^\s*(\d+\s*(?:bis|ter|[a-z])?)\b/i.exec(saisie ?? "")?.[1]?.trim();
  if (!g.rue || /^\d/.test(g.rue) || !num) return { rue: g.rue ?? null, libelle: g.adresse };
  return { rue: `${num} ${g.rue}`, libelle: g.adresse.startsWith(g.rue) ? `${num} ${g.adresse}` : g.adresse };
}

// --- Zones -----------------------------------------------------------------------------

// Zones par code postal ou par quartier : l'adresse ne les nomme pas
// (information manquante, pas une adresse hors zone).
export function infoZoneManquante(adresse: { texte: string | null; quartier: string | null; code_postal: string | null }, zones: ZoneLivraison[]): "code_postal" | "quartier" | null {
  const types = new Set(zones.map((z) => z.type));
  if (types.has("rayon")) return null;
  const code = adresse.code_postal?.trim() || /\b\d{5}\b/.exec(adresse.texte ?? "")?.[0];
  if (types.has("codes_postaux") && !code) return "code_postal";
  if (types.has("quartiers") && !types.has("codes_postaux") && !adresse.quartier?.trim()) return "quartier";
  return null;
}

// Question d'adresse adaptée aux zones de livraison réglées : code postal,
// quartier ou adresse complète (rayon : position WhatsApp).
export function questionAdresse(livraison: ReglagesCommande["livraison"], canal: string, tutoiement = false): { consigne: string; question: string } {
  const r = questionAdresseVous(livraison, canal);
  return tutoiement ? { ...r, question: auTutoiement(r.question) } : r;
}

// Passe une question du serveur au tutoiement (phrases connues seulement).
export function auTutoiement(t: string): string {
  return t
    .replace(/Pouvez-vous m'indiquer/g, "Peux-tu m'indiquer")
    .replace(/pouvez-vous m'indiquer/g, "peux-tu m'indiquer")
    .replace(/Pouvez-vous partager votre localisation/g, "Peux-tu partager ta localisation")
    .replace(/Que souhaitez-vous commander \?/g, "Qu'est-ce que tu veux commander ?")
    .replace(/Souhaitez-vous votre commande/g, "Tu veux ta commande")
    .replace(/Souhaitez-vous/g, "Tu préfères")
    .replace(/Comment souhaitez-vous payer/g, "Comment veux-tu payer")
    .replace(/Pour quelle heure souhaitez-vous votre commande/g, "Pour quelle heure veux-tu ta commande")
    .replace(/Vous pouvez aussi venir chercher votre commande/g, "Tu peux aussi venir chercher ta commande")
    .replace(/Vous pouvez aussi partager votre localisation/g, "Tu peux aussi partager ta localisation")
    .replace(/Vous pouvez écrire votre commande/g, "Tu peux écrire ta commande")
    .replace(/Quelle est votre adresse/g, "Quelle est ton adresse")
    .replace(/vérifier que je livre chez vous/g, "vérifier que je livre chez toi");
}

function questionAdresseVous(livraison: ReglagesCommande["livraison"], canal: string): { consigne: string; question: string } {
  if (fraisAuTarifPrestataire(livraison)) {
    return { consigne: "adresse complète : numéro, rue, code postal et ville", question: "Quelle est l'adresse de livraison complète (numéro, rue, code postal et ville) ?" };
  }
  const types = new Set(livraison.zones.map((z) => z.type));
  const parties: string[] = [];
  if (types.has("codes_postaux")) parties.push("l'adresse complète avec le code postal");
  if (types.has("quartiers")) parties.push("le quartier et l'adresse précise");
  if (types.has("rayon")) parties.push(canal === "whatsapp" ? "l'adresse complète et le partage de sa localisation WhatsApp (pour vérifier la distance)" : "l'adresse complète");
  if (parties.length === 0) parties.push("l'adresse complète");
  const consigne = parties.join(", ou ");
  const question =
    types.size === 1 && types.has("codes_postaux")
      ? "Quelle est votre adresse de livraison complète, avec le code postal ?"
      : types.size === 1 && types.has("quartiers")
        ? "Dans quel quartier faut-il livrer, et à quelle adresse précise ?"
        : types.size === 1 && types.has("rayon")
          ? canal === "whatsapp"
            ? "Quelle est votre adresse de livraison complète ? Vous pouvez aussi partager votre localisation WhatsApp."
            : "Quelle est votre adresse de livraison complète ?"
          : `Pour la livraison, pouvez-vous m'indiquer ${consigne} ?`;
  return { consigne, question };
}

// Zone de livraison de l'adresse, et ce qui manque pour livrer.
export function evaluerAdresse(c: ContexteEtapeAdresse): { zone: ZoneLivraison | null; manque: string | null } {
  const a = c.panier.adresse;
  if (!a?.texte) return { zone: null, manque: `l'adresse de livraison (${questionAdresse(c.livraison, c.canal).consigne})` };
  return evaluerLieu(c, a);
}

function evaluerLieu(c: ContexteEtapeAdresse, a: AdresseLivraison): { zone: ZoneLivraison | null; manque: string | null } {
  const introuvable = { zone: null, manque: "une adresse localisable (rue introuvable telle qu'écrite : demander la ville ou le code postal)" };
  // Aucun résultat, ou adresse jamais recherchée : le renseignement de zone
  // manquant est demandé d'abord (il aide la recherche).
  const sansPosition = c.geocodage && !!a.texte && a.latitude == null;
  if (a.introuvable && (a.introuvable !== "introuvable" || a.villes_possibles?.length)) return introuvable;
  // Tarif du prestataire : la livraison est vérifiée par le devis du
  // récapitulatif.
  if (fraisAuTarifPrestataire(c.livraison)) return { zone: null, manque: null };
  const res = zonePour(a, c.livraison.zones, c.origine);
  // Le code postal seul ne prouve pas que l'adresse existe (#007). Un
  // quartier nommé suffit : beaucoup d'adresses de Dakar sont absentes des cartes.
  if ("zone" in res) return (sansPosition || a.introuvable) && res.zone.type !== "quartiers" ? introuvable : { zone: res.zone, manque: null };
  const info = res.erreur === "hors_zone" ? infoZoneManquante(a, c.livraison.zones) : null;
  return {
    zone: null,
    manque:
      res.erreur === "position_requise"
        ? "la position du client (lui demander de partager sa localisation WhatsApp)"
        : info === "code_postal"
          ? "le code postal de l'adresse de livraison"
          : info === "quartier"
            ? "le quartier de livraison"
            : `une adresse dans une zone de livraison couverte (${questionAdresse(c.livraison, c.canal).consigne})`,
  };
}

// --- Recherche sur la carte --------------------------------------------------------------

// Place sur la carte l'adresse du panier qui n'a pas de position. Rue
// différente de celle écrite, résultat peu sûr ou aucun résultat : adresse
// « introuvable », jamais gardée telle quelle. true : le panier a changé.
export async function situerAdresse(c: ContexteEtapeAdresse, o: Recherche = {}): Promise<boolean> {
  const p = c.panier;
  const a = p.adresse;
  if (!c.geocodage || p.mode === "a_emporter" || p.mode === "sur_place" || !a?.texte || a.latitude != null || a.introuvable) return false;
  const adresse = { ...a, texte: nettoyerAdresse(a.texte) };
  // Quartier d'une zone écrit dans l'adresse : la rue trouvée ne le dit plus.
  const cite = ` ${normaliser(adresse.texte)} `;
  const quartier = a.quartier ?? c.livraison.zones.flatMap((z) => (z.type === "quartiers" ? z.valeurs : [])).find((v) => normaliser(v) && cite.includes(` ${normaliser(v)} `)) ?? null;
  const opts = { pays: paysEtablissement(c.origine, c.devise), langue: o.langue, geocoder: o.geocoder };
  const complete = adresseComplete(adresse);
  let v: Awaited<ReturnType<typeof geocoderAdresseVerifiee>> | null = null;
  const ville = c.villeProche;
  if (ville && rueSaisie(adresse.texte) && !a.code_postal && !complete.includes(",") && !` ${normaliser(complete)} `.includes(` ${normaliser(ville)} `)) {
    const pres = await geocoderAdresseVerifiee(`${complete}, ${ville}`, opts);
    if ("ok" in pres && normaliser(pres.ok.ville ?? "") === normaliser(ville)) v = pres;
  }
  v ??= await geocoderAdresseVerifiee(complete, opts);
  p.adresse = "ok" in v ? { ...adresseGeocodee(adresse, v.ok), quartier } : { ...adresse, latitude: null, longitude: null, confirmee: null, introuvable: v.refus };
  return true;
}

// Adresse, code postal, ville ou quartier donnés par le client (message
// libre, bouton ou outil de l'IA), ou position partagée. `localisation` :
// carte à lui envoyer pour confirmation.
export async function appliquerAdresse(c: ContexteEtapeAdresse, args: { adresse?: unknown; code_postal?: unknown; ville?: unknown; quartier?: unknown }, o: Recherche = {}): Promise<{ localisation: Localisation | null }> {
  const p = c.panier;
  // « 6 rue de la pomme 31000 Toulouse » : code postal et ville lus
  // par le serveur dans l'adresse.
  let brutAdresse = nettoyerAdresse(texte(args.adresse, 200));
  // « 75018 Paris » ou « Paris » après une adresse introuvable :
  // complète la rue déjà écrite.
  const complement = !!brutAdresse && !!p.adresse?.texte && estComplementAdresse(brutAdresse) ? separerAdresse(`${p.adresse.texte} ${brutAdresse}`) : null;
  const villeSeule = complement && !complement.code_postal ? brutAdresse : "";
  if (complement) brutAdresse = "";
  const lue = brutAdresse ? separerAdresse(brutAdresse) : null;
  const adresse = lue?.texte ?? "";
  const quartier = texte(args.quartier, 60);
  const code = texte(args.code_postal, 10) || lue?.code_postal || complement?.code_postal || "";
  const ville = texte(args.ville, 60) || lue?.ville || complement?.ville || villeSeule || "";
  const position = p.mode === "livraison" ? c.positionClient : null;
  const placee = p.adresse?.latitude != null;
  if (adresse) {
    // Nouvelle rue : rien n'est repris de l'adresse précédente (ni code
    // postal, ni ville, ni position), qui fausserait la recherche (test
    // réel du 29/12 : « 7 rue de la pomme, 31000 Paris »).
    p.adresse = { texte: adresse, quartier: quartier || null, code_postal: code || null, ville: ville || null, latitude: null, longitude: null, zone: null };
  } else if (p.adresse && placee && !ville && (quartier || code) && (!code || !p.adresse.code_postal)) {
    // Position déjà connue : seul le renseignement de zone manquait.
    p.adresse = { ...p.adresse, quartier: quartier || p.adresse.quartier, code_postal: code || p.adresse.code_postal, zone: null };
    return { localisation: null };
  } else if (quartier || code || ville) {
    p.adresse = {
      texte: p.adresse?.texte || c.positionClient?.adresse || null,
      quartier: quartier || p.adresse?.quartier || null,
      code_postal: code || (ville ? null : p.adresse?.code_postal) || null,
      ville: ville || (code ? null : p.adresse?.ville) || null,
      latitude: null,
      longitude: null,
      zone: null,
      completee: !!p.adresse?.texte && !!(code || ville),
    };
  } else if (position && c.positionDuMessage) {
    // Position que le client vient de partager : exacte. L'adresse écrite
    // que je ne trouvais pas est gardée pour le livreur.
    const ecrite = p.adresse?.introuvable || (p.adresse && !placee) ? p.adresse : null;
    p.adresse = { texte: ecrite?.texte ?? position.adresse ?? "Position partagée", quartier: ecrite?.quartier ?? null, code_postal: ecrite?.code_postal ?? null, ville: ecrite?.ville ?? null, latitude: position.latitude, longitude: position.longitude, zone: null };
  } else if (position && p.adresse && p.adresse.latitude == null && !p.adresse.introuvable) {
    p.adresse = { ...p.adresse, latitude: position.latitude, longitude: position.longitude };
  }
  // Adresse saisie (sans position partagée) recherchée par le serveur, puis
  // confirmée par le client sur une carte avant le calcul des frais.
  // Position partagée : déjà exacte, rien à confirmer.
  const habituelle = c.memoire.adresse;
  if (p.adresse && !adresse && !code && !ville && !quartier && c.positionClient && p.adresse.latitude === c.positionClient.latitude) p.adresse.confirmee = true;
  // Adresse identique à l'adresse habituelle (déjà confirmée sur la
  // carte lors d'une commande précédente) : pas de nouvelle carte.
  else if (p.adresse && habituelle && memeAdresse(p.adresse, habituelle) && (!c.geocodage || (habituelle.latitude ?? p.adresse.latitude) != null)) {
    p.adresse = { ...p.adresse, code_postal: p.adresse.code_postal ?? habituelle.code_postal, ville: p.adresse.ville ?? habituelle.ville ?? null, quartier: p.adresse.quartier ?? habituelle.quartier, latitude: habituelle.latitude ?? p.adresse.latitude, longitude: habituelle.longitude ?? p.adresse.longitude, confirmee: true };
  } else if (p.adresse && (adresse || code || ville) && (await situerAdresse(c, o)) && p.adresse.latitude != null && p.adresse.longitude != null) {
    return { localisation: { latitude: p.adresse.latitude, longitude: p.adresse.longitude, label: o.langue === "en" ? "Delivery address" : "Adresse de livraison", adresse: p.adresse.adresse_geocodee ?? adresseComplete(p.adresse) } };
  }
  return { localisation: null };
}

export const boutonsConfirmationAdresse = (langue: Langue): Interactif => ({ type: "boutons", boutons: [{ id: "ADRESSE_OK", titre: langue === "en" ? "That's right" : "C'est bien ça" }, { id: "ADRESSE_KO", titre: langue === "en" ? "Change it" : "Corriger" }] });

// Ce que l'IA doit savoir de l'adresse enregistrée (la question est posée
// par le serveur). Note aussi la zone sur l'adresse.
export function erreursAdresse(c: ContexteEtapeAdresse): string[] {
  const a = c.panier.adresse;
  if (!a || c.panier.mode !== "livraison") return [];
  const { zone, manque } = evaluerLieu(c, a);
  a.zone = zone?.nom ?? null;
  if (!manque) return [];
  if (manque.startsWith("une adresse localisable")) return ["Adresse introuvable telle qu'écrite : demande au client la ville ou le code postal (le serveur pose la question)."];
  if (manque.startsWith("la position")) return ["Adresse enregistrée. Pour vérifier la distance, demande au client de partager sa localisation WhatsApp."];
  if (manque.startsWith("le code postal")) return ["Adresse enregistrée, mais sans code postal : demande le code postal, puis appelle preciser avec code_postal (le serveur vérifiera la zone et les frais)."];
  if (manque.startsWith("le quartier")) return ["Adresse enregistrée, mais sans quartier : demande le quartier, puis appelle preciser avec quartier."];
  return ["Cette adresse est hors de nos zones de livraison : propose la vente à emporter si elle est proposée."];
}

// --- Boutons -----------------------------------------------------------------------------

export function appliquerChoixAdresse(id: string, panier: PanierAdresse, modes: readonly ModeCommande[], memoire: MemoireContact): { type: "adresse"; succes: boolean; texte: string } | null {
  // Adresse habituelle (mémoire client) : reprise telle quelle, déjà
  // confirmée lors d'une commande précédente (pas de nouvelle carte).
  if (id === "ADRESSE_HABITUELLE" && memoire.adresse?.texte) {
    const h = memoire.adresse;
    if (panier.mode !== "livraison" && modes.includes("livraison")) {
      panier.mode = "livraison";
      panier.creneau = null;
      panier.table_nom = null;
    }
    panier.adresse = { texte: h.texte, quartier: h.quartier, code_postal: h.code_postal, ville: h.ville ?? null, latitude: h.latitude, longitude: h.longitude, zone: null, confirmee: true };
    panier.recap_empreinte = null;
    panier.recap_le = null;
    return { type: "adresse", succes: true, texte: `Adresse habituelle choisie par le client : ${adresseComplete(panier.adresse)}` };
  }
  if (id === "ADRESSE_AUTRE") {
    panier.adresse_habituelle_refusee = true;
    panier.adresse = null;
    return { type: "adresse", succes: false, texte: "Le client veut être livré à une autre adresse : demande-la (numéro, rue, code postal et ville)." };
  }
  // Confirmation de l'adresse trouvée par le géocodage (carte envoyée).
  if (id === "ADRESSE_OK" && panier.adresse && panier.adresse.confirmee === false) {
    panier.adresse.confirmee = true;
    panier.recap_empreinte = null;
    panier.recap_le = null;
    return { type: "adresse", succes: true, texte: `Adresse confirmée par le client : ${adresseComplete(panier.adresse)}` };
  }
  if (id === "ADRESSE_KO" && panier.adresse) {
    panier.adresse = null;
    return { type: "adresse", succes: false, texte: "Le client veut corriger son adresse : redemande-la (numéro, rue, code postal et ville) ou propose-lui de partager sa localisation." };
  }
  return null;
}

// --- Questions ----------------------------------------------------------------------------

// Question d'adresse à poser maintenant ; null : l'adresse est complète,
// placée sur la carte, confirmée et livrée.
export function questionEtapeAdresse(c: ContexteEtapeAdresse, langue: Langue = "fr"): QuestionAdresse | null {
  const p = c.panier;
  const en = langue === "en";
  const T = (tu: string, vous: string, anglais: string) => (en ? anglais : c.tutoiement ? tu : vous);
  const q = (etape: EtapeAdresse, texte: string, rappel: string, explication: string, interactif: Interactif | null = null, localisation: Localisation | null = null): QuestionAdresse => ({ etape, texte, rappel, explication, interactif: c.interactifs ? interactif : null, localisation });
  const boutons = (liste: { id: string; titre: string }[]): Interactif | null => (liste.length ? { type: "boutons", boutons: liste.slice(0, 3) } : null);
  const { manque: attendu } = evaluerAdresse(c);
  const manque = (debut: string) => !!attendu?.startsWith(debut);
  const retrait = c.modes.includes("a_emporter");
  const boutonRetrait = retrait ? [{ id: "MODE:a_emporter", titre: en ? "Pick up" : c.mots.retrait }] : [];
  const exempleCp = c.livraison.zones.find((z) => z.type === "codes_postaux")?.valeurs[0] ?? null;
  // Adresse habituelle (dernière adresse confirmée, mémoire client) :
  // proposée avec deux boutons, sans nouvelle carte si le client l'accepte.
  const habituelle = c.memoire.adresse;
  if (!p.adresse?.texte && habituelle?.texte && !p.adresse_habituelle_refusee) {
    const adr = adresseComplete({ ...habituelle, texte: nettoyerAdresse(habituelle.texte) });
    const livrer = /^\d/.test(adr) ? `Livrer au ${adr} ?` : `Livrer à l'adresse ${adr} ?`;
    return q(
      "adresse_habituelle",
      en ? `Deliver to ${adr}?` : livrer,
      T(`Il me manque juste l'adresse : ${livrer.charAt(0).toLowerCase() + livrer.slice(1)}`, `Il me manque juste l'adresse : ${livrer.charAt(0).toLowerCase() + livrer.slice(1)}`, `I just need the address: deliver to ${adr}?`),
      T(
        `La dernière fois, tu as été livré au ${adr}. Touche « Oui, livrer ici » pour la même adresse, ou « Autre adresse » pour en donner une nouvelle.`,
        `La dernière fois, vous avez été livré au ${adr}. Touchez « Oui, livrer ici » pour la même adresse, ou « Autre adresse » pour en donner une nouvelle.`,
        `Last time we delivered to ${adr}. Tap "Yes, deliver here" for the same address, or "Other address".`
      ),
      boutons([
        { id: "ADRESSE_HABITUELLE", titre: en ? "Yes, deliver here" : "Oui, livrer ici" },
        { id: "ADRESSE_AUTRE", titre: en ? "Other address" : "Autre adresse" },
        ...(retrait ? [{ id: "MODE:a_emporter", titre: en ? "Takeaway" : c.mots.retrait }] : []),
      ])
    );
  }
  if (!p.adresse?.texte) {
    const question = questionAdresse(c.livraison, c.canal, c.tutoiement).question;
    return q(
      "adresse",
      en ? "What is your full delivery address (number, street, postcode and city)?" : question,
      T("Il me manque juste ton adresse de livraison : numéro, rue, code postal et ville.", "Il me manque juste votre adresse de livraison : numéro, rue, code postal et ville.", "I just need your delivery address: number, street, postcode and city."),
      T(
        `Écris ton adresse de livraison comme sur une enveloppe : numéro, rue, code postal et ville${exempleCp ? `, par exemple « 12 rue de la Paix ${exempleCp} »` : ""}.${retrait ? " Tu peux aussi passer la récupérer." : ""}`,
        `Écrivez votre adresse de livraison comme sur une enveloppe : numéro, rue, code postal et ville${exempleCp ? `, par exemple « 12 rue de la Paix ${exempleCp} »` : ""}.${retrait ? " Vous pouvez aussi passer la récupérer." : ""}`,
        `Type your delivery address like on an envelope: number, street, postcode and city.${retrait ? " You can also pick up your order." : ""}`
      )
    );
  }
  if (manque("le code postal")) {
    return q(
      "code_postal",
      T("Quel est le code postal de ton adresse de livraison ?", "Quel est le code postal de votre adresse de livraison ?", "What is the postcode of your delivery address?"),
      T("Il me manque juste le code postal de ton adresse de livraison.", "Il me manque juste le code postal de votre adresse de livraison.", "I just need the postcode of your delivery address."),
      T(`Pour vérifier que je livre chez toi, écris seulement le code postal de ton adresse${exempleCp ? `, par exemple « ${exempleCp} »` : ""}.`, `Pour vérifier que je livre chez vous, écrivez seulement le code postal de votre adresse${exempleCp ? `, par exemple « ${exempleCp} »` : ""}.`, "To check that we deliver to you, just type your postcode.")
    );
  }
  if (manque("le quartier")) {
    return q(
      "quartier",
      T("Dans quel quartier faut-il livrer ?", "Dans quel quartier faut-il livrer ?", "Which area should we deliver to?"),
      T("Il me manque juste ton quartier de livraison.", "Il me manque juste votre quartier de livraison.", "I just need your delivery area."),
      T("Pour vérifier que je livre chez toi, écris seulement le nom de ton quartier.", "Pour vérifier que je livre chez vous, écrivez seulement le nom de votre quartier.", "To check that we deliver to you, just type the name of your area.")
    );
  }
  if (manque("une adresse localisable") && p.adresse?.villes_possibles?.length) {
    const ecrite = (p.adresse.texte ?? "").trim();
    const villes = p.adresse.villes_possibles;
    const et = villes.length === 2 ? villes.join(en ? " and " : " et ") : villes.join(", ");
    return q(
      "adresse",
      T(`Dans quelle ville ? Je trouve « ${ecrite} » à ${et}.`, `Dans quelle ville ? Je trouve « ${ecrite} » à ${et}.`, `Which town? I can find "${ecrite}" in ${et}.`),
      T(`Il me manque juste la ville de ton adresse : ${et} ?`, `Il me manque juste la ville de votre adresse : ${et} ?`, `I just need the town of your address: ${et}?`),
      T(`« ${ecrite} » existe à ${et}. Touche ta ville, ou écris-la avec le code postal.`, `« ${ecrite} » existe à ${et}. Touchez votre ville, ou écrivez-la avec le code postal.`, `"${ecrite}" exists in ${et}. Tap your town, or type it with the postcode.`),
      boutons(villes.map((v) => ({ id: `VILLE:${v}`, titre: v.slice(0, 20) })))
    );
  }
  if (manque("une adresse localisable")) {
    const ecrite = (p.adresse?.texte ?? "").trim();
    // Déjà complétée par la ville ou le code postal : les redemander ne servirait à rien.
    if (p.adresse?.completee || p.adresse?.ville) {
      const complete = adresseComplete(p.adresse);
      const suite = T("Réécris-moi ton adresse (numéro, rue, code postal et ville), ou partage ta position.", "Réécrivez-moi votre adresse (numéro, rue, code postal et ville), ou partagez votre position.", "Type your address again (number, street, postcode and town), or share your location.");
      return q(
        "adresse",
        joindre(T(`Je ne trouve pas « ${complete} » 🤔`, `Je ne trouve pas « ${complete} » 🤔`, `I can't find "${complete}" 🤔`), suite),
        T("Il me manque juste une adresse que je trouve sur la carte, ou ta position.", "Il me manque juste une adresse que je trouve sur la carte, ou votre position.", "I just need an address I can find on the map, or your location."),
        joindre(suite, T("Pour ta position : touche le trombone (ou le +), puis « Localisation ».", "Pour votre position : touchez le trombone (ou le +), puis « Localisation ».", 'For your location: tap the paperclip (or +), then "Location".'))
      );
    }
    return q(
      "adresse",
      T(
        `Je ne trouve pas « ${ecrite} » 🤔 Tu peux me donner la ville ou le code postal ?`,
        `Je ne trouve pas « ${ecrite} » 🤔 Pouvez-vous me donner la ville ou le code postal ?`,
        `I can't find "${ecrite}" 🤔 Could you give me the town or postcode?`
      ),
      T("Il me manque juste la ville ou le code postal de ton adresse.", "Il me manque juste la ville ou le code postal de votre adresse.", "I just need the town or postcode of your address."),
      T(
        `Je n'ai pas trouvé « ${ecrite} » sur la carte. Écris-moi la ville ou le code postal, ou l'adresse complète (numéro, rue, code postal et ville).`,
        `Je n'ai pas trouvé « ${ecrite} » sur la carte. Écrivez-moi la ville ou le code postal, ou l'adresse complète (numéro, rue, code postal et ville).`,
        `I couldn't find "${ecrite}" on the map. Type the town or postcode, or the full address (number, street, postcode and town).`
      )
    );
  }
  if (manque("une adresse dans une zone")) {
    // Plusieurs établissements : le retrait proposé est celui du plus
    // proche (l'établissement du panier a été choisi d'après l'adresse).
    const chez = c.nomEtablissement;
    const venir = chez ? T(` venir la chercher à ${c.mots.lieu} de ${chez}`, ` venir la chercher à ${c.mots.lieu} de ${chez}`, ` pick it up at my ${chez} restaurant`) : T(" venir chercher ta commande", " venir chercher votre commande", " pick up your order");
    const texteHorsZone = retrait
      ? T(`Je ne livre pas encore à cette adresse 😔 Tu peux me donner une autre adresse, partager ta position, ou${venir}.`, `Je ne livre pas encore à cette adresse 😔 Vous pouvez me donner une autre adresse, partager votre position, ou${venir}.`, `I don't deliver to this address yet 😔 You can give me another address, share your location, or${venir}.`)
      : T("Je ne livre pas encore à cette adresse 😔 Tu peux me donner une autre adresse ou partager ta position.", "Je ne livre pas encore à cette adresse 😔 Vous pouvez me donner une autre adresse ou partager votre position.", "I don't deliver to this address yet 😔 You can give me another address or share your location.");
    return q(
      "hors_zone",
      texteHorsZone,
      texteHorsZone,
      T(
        `Ton adresse est en dehors de ma zone de livraison. Écris une autre adresse, partage ta position${retrait ? ", ou touche « ${c.mots.retrait} » pour venir chercher ta commande" : ""}.`,
        `Votre adresse est en dehors de ma zone de livraison. Écrivez une autre adresse, partagez votre position${retrait ? ", ou touchez « ${c.mots.retrait} » pour venir chercher votre commande" : ""}.`,
        `Your address is outside our delivery area. Type another address, share your location${retrait ? ', or tap "Pick up"' : ""}.`
      ),
      boutons(boutonRetrait)
    );
  }
  if (manque("la position du client")) {
    return q(
      "position",
      T("Peux-tu partager ta localisation WhatsApp, pour vérifier que je livre chez toi ?", "Pouvez-vous partager votre localisation WhatsApp, pour vérifier que je livre chez vous ?", "Could you share your WhatsApp location so we can check that we deliver to you?"),
      T("Il me manque juste ta localisation WhatsApp, pour vérifier la distance.", "Il me manque juste votre localisation WhatsApp, pour vérifier la distance.", "I just need your WhatsApp location to check the distance."),
      T("Touche le trombone (ou le +) en bas de WhatsApp, puis « Localisation », et envoie ta position actuelle.", "Touchez le trombone (ou le +) en bas de WhatsApp, puis « Localisation », et envoyez votre position actuelle.", 'Tap the paperclip (or +) in WhatsApp, then "Location", and send your current location.')
    );
  }
  if (p.adresse?.confirmee === false) {
    const adr = p.adresse.adresse_geocodee ?? adresseComplete(p.adresse);
    const loc = p.adresse.latitude != null && p.adresse.longitude != null ? { latitude: p.adresse.latitude, longitude: p.adresse.longitude, label: en ? "Delivery address" : "Adresse de livraison", adresse: adr } : null;
    return q(
      "confirmation_adresse",
      T(`Voici ton adresse sur la carte : ${adr}. C'est bien ça ?`, `Voici votre adresse sur la carte : ${adr}. Est-ce bien cela ?`, `Here is your address on the map: ${adr}. Is that right?`),
      T(`Il me manque juste la confirmation de ton adresse : ${adr}. C'est bien ça ?`, `Il me manque juste la confirmation de votre adresse : ${adr}. Est-ce bien cela ?`, `I just need you to confirm your address: ${adr}. Is that right?`),
      T(`J'ai trouvé ton adresse sur la carte : ${adr}. Si c'est la bonne, touche « C'est bien ça ». Sinon, touche « Corriger » et écris-la de nouveau.`, `J'ai trouvé votre adresse sur la carte : ${adr}. Si c'est la bonne, touchez « C'est bien ça ». Sinon, touchez « Corriger » et écrivez-la de nouveau.`, `I found your address on the map: ${adr}. If it's right, tap "That's right". Otherwise tap "Change it" and type it again.`),
      boutons([{ id: "ADRESSE_OK", titre: en ? "That's right" : "C'est bien ça" }, { id: "ADRESSE_KO", titre: en ? "Change it" : "Corriger" }]),
      loc
    );
  }
  return null;
}

// --- Réponse libre pendant l'étape -----------------------------------------------------------

// Le client écrit au lieu de toucher un bouton. `preciser` enregistre ce
// qu'il donne (appliquerAdresse). Résultat : « precisee » → poser la suite ;
// « confirmee » ou « refusee » → panier à sauver ; « rappel » → reposer la
// question ; « ia » → message sans rapport avec l'étape (`hors`).
export async function repondreEtapeAdresse(
  c: ContexteEtapeAdresse,
  etape: EtapeAdresse,
  msg: string,
  hors: boolean,
  preciser: (args: { adresse?: string; code_postal?: string; quartier?: string }) => Promise<boolean>
): Promise<"precisee" | "confirmee" | "refusee" | "rappel" | "ia"> {
  const p = c.panier;
  const sinon = hors ? "ia" : "rappel";
  switch (etape) {
    case "confirmation_adresse": {
      if (p.mode === "livraison" && p.adresse && p.adresse.confirmee === false) {
        if (reponseOui(msg)) {
          p.adresse.confirmee = true;
          return "confirmee";
        }
        if (reponseNon(msg) && !ressembleAdresse(msg)) {
          p.adresse = null;
          return "refusee";
        }
      }
      if (!ressembleAdresse(msg)) return sinon;
      const ok = await preciser({ adresse: msg });
      return !p.adresse?.texte && !ok ? "rappel" : "precisee";
    }
    case "adresse_habituelle": {
      if (p.mode !== "livraison") return "rappel";
      if ((reponseOui(msg) || reponseModeLibre(msg, true) === "livraison_habituelle") && c.memoire.adresse?.texte && !ressembleAdresse(msg)) {
        appliquerChoixAdresse("ADRESSE_HABITUELLE", p, c.modes, c.memoire);
        return "confirmee";
      }
      if (ressembleAdresse(msg)) {
        p.adresse_habituelle_refusee = true;
        await preciser({ adresse: msg });
        return "precisee";
      }
      if (reponseNon(msg)) {
        appliquerChoixAdresse("ADRESSE_AUTRE", p, c.modes, c.memoire);
        return "refusee";
      }
      return sinon;
    }
    case "adresse":
    case "hors_zone":
    case "position":
      if (p.mode !== "livraison") return "rappel";
      if (hors && !ressembleAdresse(msg)) return "ia";
      if (!/[a-z]/i.test(msg) && !/\b\d{5}\b/.test(msg)) return "rappel";
      await preciser({ adresse: msg });
      return "precisee";
    case "code_postal": {
      if (p.mode !== "livraison") return "rappel";
      const cp = /\b\d{4,5}\b/.exec(msg)?.[0];
      if (ressembleAdresse(msg) && /[a-z]{3}/i.test(msg)) await preciser({ adresse: msg });
      else if (cp) await preciser({ code_postal: cp });
      else return sinon;
      return "precisee";
    }
    case "quartier":
      if (p.mode !== "livraison") return "rappel";
      if (hors || msg.length > 80) return sinon;
      await preciser({ quartier: msg });
      return "precisee";
  }
}
