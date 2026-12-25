import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, cleMaitresse, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import {
  estIdFournisseur,
  fournisseurComptes,
  type ComptePropose,
  type IdFournisseur,
  type Jetons,
  type ReseauCompte,
} from "./fournisseurs";
import { ErreurApi, estErreurAutorisation, type Requete } from "./http";
import { effacerAvatar } from "@/lib/comptes/avatars-stockage";
import { urlRetourOAuth } from "@/lib/url-application";

// ============================================================================
// Comptes de publication LinkedIn, TikTok et YouTube (phase 2b, migration 034).
//
// Connexion : /api/auth/<fournisseur>/connecter (state HMAC lié au
// gestionnaire de la session + nonce en cookie httpOnly) → réseau →
// /api/auth/<fournisseur>/callback (state revérifié, code échangé côté
// serveur, comptes listés). Un seul compte : connecté tout de suite ; sinon
// les comptes proposés (jetons chiffrés) attendent 15 min dans
// connexions_publication_en_attente le choix du client.
//
// Jetons : chiffrés (AES-256-GCM), jamais journalisés, jamais envoyés au
// navigateur. Renouvelés avant expiration (jetonValide, et la surveillance du
// job de reprise) ; renouvellement refusé → statut « a_reconnecter » +
// notification. Déconnexion : révocation chez le réseau (au mieux), jetons
// effacés, statut « deconnecte ».
// ============================================================================

export class ErreurCompte extends Error {
  constructor(
    message: string,
    public statut = 400,
    // a_reconnecter : l'autorisation n'est plus valable ; temporaire : réessayer.
    public code: "a_reconnecter" | "temporaire" | "erreur" = "erreur"
  ) {
    super(message);
    this.name = "ErreurCompte";
  }
}

export const CANAUX_PUBLICATION: ReseauCompte[] = ["linkedin", "tiktok", "youtube"];

// --- Application TikTok utilisée ----------------------------------------------------
// Un jeton TikTok n'est valable qu'avec l'application (client key) qui l'a
// délivré : passage des identifiants de la sandbox à ceux de production le
// 25/12/2026. L'empreinte de la client key (SHA-256, 16 caractères, jamais la
// clé) est gardée dans infos_compte.cle_app à la connexion ; un compte sans
// empreinte ou avec une autre empreinte doit être reconnecté.
export const MESSAGE_APP_TIKTOK_CHANGEE =
  "AkilAI utilise désormais son application TikTok officielle : reconnectez votre compte TikTok pour continuer à publier.";

export function empreinteAppTiktok(cle = process.env.TIKTOK_CLIENT_KEY): string | null {
  const c = cle?.trim();
  return c ? createHash("sha256").update(c).digest("hex").slice(0, 16) : null;
}

export function appTiktokChangee(compte: Pick<ComptePublication, "canal" | "infos_compte">, empreinte = empreinteAppTiktok()): boolean {
  if (compte.canal !== "tiktok" || !empreinte) return false;
  return compte.infos_compte?.cle_app !== empreinte;
}

// Comptes TikTok en ligne connectés avec une autre application : « à
// reconnecter » + notification (Paramètres, jetonValide, job de reprise).
export async function marquerComptesTiktokAutreApp(supabase: SupabaseClient, gestionnaireId?: string): Promise<number> {
  const empreinte = empreinteAppTiktok();
  if (!empreinte) return 0;
  let q = supabase.from("channel_accounts").select(COLONNES_COMPTE_PUBLICATION).eq("canal", "tiktok").eq("statut", "en_ligne");
  if (gestionnaireId) q = q.eq("gestionnaire_id", gestionnaireId);
  const { data } = await q.limit(100);
  let n = 0;
  for (const compte of (data ?? []) as ComptePublication[]) {
    if (!appTiktokChangee(compte, empreinte)) continue;
    await marquerCompteAReconnecter(supabase, compte, MESSAGE_APP_TIKTOK_CHANGEE);
    n++;
  }
  return n;
}

export const LIBELLE_RESEAU_COMPTE: Record<ReseauCompte, string> = { linkedin: "LinkedIn", tiktok: "TikTok", youtube: "YouTube" };

// --- state anti-CSRF -------------------------------------------------------------

const DUREE_STATE_MS = 10 * 60 * 1000;

export function cookieNonce(fournisseur: IdFournisseur) {
  return `akilai_pub_nonce_${fournisseur.replace("-", "_")}`;
}

export function cheminCookie(fournisseur: IdFournisseur) {
  return `/api/auth/${fournisseur}`;
}

export function nouveauNonce() {
  return randomBytes(16).toString("base64url");
}

function signer(fournisseur: IdFournisseur, payloadB64: string) {
  return createHmac("sha256", cleMaitresse()).update(`publication:${fournisseur}:${payloadB64}`).digest("base64url");
}

export function signerState(fournisseur: IdFournisseur, gestionnaireId: string, nonce: string, maintenant = Date.now()) {
  const payloadB64 = Buffer.from(JSON.stringify({ g: gestionnaireId, n: nonce, exp: maintenant + DUREE_STATE_MS })).toString("base64url");
  return `${payloadB64}.${signer(fournisseur, payloadB64)}`;
}

function egal(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// Renvoie le gestionnaire si le state est intact, propre à ce fournisseur, non
// expiré, lié au nonce du cookie ET au gestionnaire de la session.
export function verifierState(
  fournisseur: IdFournisseur,
  state: string | null,
  nonceCookie: string | null | undefined,
  gestionnaireSession: string | null,
  maintenant = Date.now()
): string | null {
  if (!state || !nonceCookie || !gestionnaireSession) return null;
  const [payloadB64, signature] = state.split(".");
  if (!payloadB64 || !signature || !egal(signer(fournisseur, payloadB64), signature)) return null;
  try {
    const p = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as { g?: unknown; n?: unknown; exp?: unknown };
    if (typeof p.g !== "string" || typeof p.n !== "string" || typeof p.exp !== "number") return null;
    if (p.exp < maintenant || !egal(p.n, nonceCookie) || p.g !== gestionnaireSession) return null;
    return p.g;
  } catch {
    return null;
  }
}

// URL de retour déclarée chez chaque réseau, toujours sur APP_URL :
// https://app.akilai.sn/api/auth/<fournisseur>/callback (localhost en développement).
export function urlRetourPublication(fournisseur: IdFournisseur, origine: string) {
  return urlRetourOAuth(`/api/auth/${fournisseur}/callback`, origine);
}

// --- Comptes proposés en attente de choix -----------------------------------------

type Attente = { fournisseur: IdFournisseur; jetons: Jetons; comptes: ComptePropose[] };

export async function enregistrerAttente(supabase: SupabaseClient, gestionnaireId: string, fournisseur: IdFournisseur, jetons: Jetons, comptes: ComptePropose[]) {
  const reseau = fournisseurComptes(fournisseur).reseau;
  await supabase.from("connexions_publication_en_attente").delete().eq("gestionnaire_id", gestionnaireId).eq("reseau", reseau);
  const attente: Attente = { fournisseur, jetons, comptes };
  const { data, error } = await supabase
    .from("connexions_publication_en_attente")
    .insert({ gestionnaire_id: gestionnaireId, reseau, donnees_chiffrees: chiffrerCleApi(JSON.stringify(attente)) })
    .select("id")
    .single();
  if (error || !data) throw new ErreurCompte("Enregistrement des comptes proposés impossible.", 500);
  return (data as { id: string }).id;
}

async function lireAttente(supabase: SupabaseClient, gestionnaireId: string, attenteId: string, maintenant = Date.now()): Promise<Attente> {
  const { data, error } = await supabase
    .from("connexions_publication_en_attente")
    .select("donnees_chiffrees, expire_le")
    .eq("id", attenteId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (error) throw new ErreurCompte("Lecture de la sélection impossible.", 500);
  const ligne = data as { donnees_chiffrees: string; expire_le: string } | null;
  if (!ligne || new Date(ligne.expire_le).getTime() < maintenant) throw new ErreurCompte("La sélection a expiré : relancez la connexion.", 410);
  const attente = JSON.parse(dechiffrerCleApi(ligne.donnees_chiffrees)) as Attente;
  if (!estIdFournisseur(attente.fournisseur)) throw new ErreurCompte("Sélection illisible.", 500);
  return attente;
}

// Comptes proposés sans jeton (affichage dans les Paramètres).
export async function comptesProposesSansJeton(supabase: SupabaseClient, gestionnaireId: string, attenteId: string) {
  try {
    const a = await lireAttente(supabase, gestionnaireId, attenteId);
    return {
      fournisseur: a.fournisseur,
      comptes: a.comptes.map((c) => ({ compteExterneId: c.compteExterneId, nom: c.nom, type: c.type, avatarUrl: c.avatarUrl })),
    };
  } catch {
    return null;
  }
}

// --- Enregistrement des comptes -----------------------------------------------------

function dateDans(secondes: number | null, maintenant: number) {
  return secondes ? new Date(maintenant + secondes * 1000).toISOString() : null;
}

function verifierAutorisations(fournisseur: IdFournisseur, jetons: Jetons) {
  const requises = fournisseurComptes(fournisseur).autorisationsRequises;
  // Certains réseaux ne renvoient pas la liste : on ne refuse que si elle est connue.
  if (jetons.autorisations.length === 0) return;
  const manquantes = requises.filter((a) => !jetons.autorisations.includes(a));
  if (manquantes.length > 0) {
    throw new ErreurCompte("Une autorisation nécessaire à la publication a été décochée : relancez la connexion et acceptez toutes les autorisations demandées.", 400);
  }
}

export async function enregistrerComptes(
  supabase: SupabaseClient,
  gestionnaireId: string,
  fournisseur: IdFournisseur,
  jetons: Jetons,
  comptes: ComptePropose[],
  maintenant = Date.now()
) {
  verifierAutorisations(fournisseur, jetons);
  const f = fournisseurComptes(fournisseur);
  const date = new Date(maintenant).toISOString();
  const connectes: string[] = [];
  for (const compte of comptes) {
    const ligne = {
      gestionnaire_id: gestionnaireId,
      canal: f.reseau,
      fournisseur: f.fournisseurColonne,
      statut: "en_ligne",
      etape: "termine",
      nom: compte.nom.slice(0, 200),
      avatar_url: compte.avatarUrl?.slice(0, 1000) ?? null,
      // Avatar stocké tout de suite après la connexion (avatars.ts).
      avatar_maj_le: null,
      compte_externe_id: compte.compteExterneId,
      type_compte: compte.type,
      infos_compte: { ...compte.infos, app: fournisseur, ...(f.reseau === "tiktok" ? { cle_app: empreinteAppTiktok() } : {}) },
      jeton_chiffre: chiffrerCleApi(jetons.accessToken),
      jeton_expire_le: dateDans(jetons.expireDansS, maintenant),
      refresh_jeton_chiffre: jetons.refreshToken ? chiffrerCleApi(jetons.refreshToken) : null,
      refresh_expire_le: dateDans(jetons.refreshExpireDansS, maintenant),
      autorisations: jetons.autorisations,
      derniere_erreur: null,
      jeton_invalide_le: null,
      alerte_expiration_le: null,
      en_ligne_le: date,
      derniere_verification_le: date,
      updated_at: date,
    };
    const { data: existante } = await supabase
      .from("channel_accounts")
      .select("id")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("canal", f.reseau)
      .eq("compte_externe_id", compte.compteExterneId)
      .maybeSingle();
    const { error } = existante
      ? await supabase.from("channel_accounts").update(ligne).eq("id", (existante as { id: string }).id).eq("gestionnaire_id", gestionnaireId)
      : await supabase.from("channel_accounts").insert(ligne);
    if (error) {
      console.error("[publication] Enregistrement du compte impossible", { fournisseur, code: error.code });
      throw new ErreurCompte("Enregistrement du compte impossible.", 500);
    }
    connectes.push(compte.nom);
    console.info("[publication] Compte de publication connecté", { gestionnaire: gestionnaireId, fournisseur, type: compte.type });
  }
  return connectes;
}

export async function connecterComptesChoisis(supabase: SupabaseClient, gestionnaireId: string, attenteId: unknown, ids: unknown) {
  if (typeof attenteId !== "string" || !/^[0-9a-f-]{36}$/.test(attenteId)) throw new ErreurCompte("Sélection invalide.");
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((x) => typeof x !== "string")) throw new ErreurCompte("Choisissez au moins un compte.");
  const attente = await lireAttente(supabase, gestionnaireId, attenteId);
  const choisis = attente.comptes.filter((c) => (ids as string[]).includes(c.compteExterneId));
  if (choisis.length === 0) throw new ErreurCompte("Choisissez au moins un compte.");
  const noms = await enregistrerComptes(supabase, gestionnaireId, attente.fournisseur, attente.jetons, choisis);
  await supabase.from("connexions_publication_en_attente").delete().eq("id", attenteId).eq("gestionnaire_id", gestionnaireId);
  return { connectes: noms };
}

// --- Lecture et jeton valide ---------------------------------------------------------

export type ComptePublication = {
  id: string;
  gestionnaire_id: string;
  canal: ReseauCompte;
  statut: string;
  nom: string | null;
  compte_externe_id: string;
  type_compte: "page" | "profil" | "compte" | "chaine";
  infos_compte: Record<string, unknown>;
  jeton_chiffre: string | null;
  jeton_expire_le: string | null;
  refresh_jeton_chiffre: string | null;
  refresh_expire_le: string | null;
  alerte_expiration_le: string | null;
};

export const COLONNES_COMPTE_PUBLICATION =
  "id, gestionnaire_id, canal, statut, nom, compte_externe_id, type_compte, infos_compte, jeton_chiffre, jeton_expire_le, refresh_jeton_chiffre, refresh_expire_le, alerte_expiration_le";

export function fournisseurDuCompte(compte: Pick<ComptePublication, "canal" | "infos_compte">): IdFournisseur {
  const app = compte.infos_compte?.app;
  if (estIdFournisseur(app)) return app;
  return compte.canal;
}

export async function lireComptePublication(supabase: SupabaseClient, gestionnaireId: string, id: string): Promise<ComptePublication | null> {
  const { data, error } = await supabase
    .from("channel_accounts")
    .select(COLONNES_COMPTE_PUBLICATION)
    .eq("id", id)
    .eq("gestionnaire_id", gestionnaireId)
    .in("canal", CANAUX_PUBLICATION)
    .maybeSingle();
  if (error) throw new ErreurCompte("Lecture du compte impossible.", 500, "temporaire");
  return data as ComptePublication | null;
}

export type DependancesComptes = { requete?: Requete; maintenant?: () => number };

// Marge avant expiration en deçà de laquelle on renouvelle.
export const MARGE_RENOUVELLEMENT_MS = 5 * 60 * 1000;

// Jetons effacés quand Google (YouTube) refuse l'autorisation : elle n'existe
// plus, inutile de garder des jetons chiffrés morts.
const JETONS_EFFACES = { jeton_chiffre: null, jeton_expire_le: null, refresh_jeton_chiffre: null, refresh_expire_le: null };

export async function marquerCompteAReconnecter(supabase: SupabaseClient, compte: Pick<ComptePublication, "id" | "gestionnaire_id" | "canal" | "nom">, raison: string) {
  const { data } = await supabase
    .from("channel_accounts")
    .update({
      statut: "a_reconnecter",
      jeton_invalide_le: new Date().toISOString(),
      derniere_erreur: raison.slice(0, 500),
      updated_at: new Date().toISOString(),
      ...(compte.canal === "youtube" ? JETONS_EFFACES : {}),
    })
    .eq("id", compte.id)
    .eq("gestionnaire_id", compte.gestionnaire_id)
    .eq("statut", "en_ligne")
    .select("id");
  if (((data ?? []) as unknown[]).length === 0) return;
  console.warn("[publication] Compte de publication à reconnecter", { compte: compte.id, canal: compte.canal });
  const libelle = LIBELLE_RESEAU_COMPTE[compte.canal];
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: compte.gestionnaire_id,
    type: "compte_publication_a_reconnecter",
    titre: `${libelle} à reconnecter`,
    message: `${libelle} n'accepte plus l'accès à ${compte.nom ?? "votre compte"}. Reconnectez-le dans les Paramètres pour que vos publications programmées partent.`,
    lien: "/dashboard/parametres#publication",
  });
  if (error) console.error("[publication] Notification non créée", { compte: compte.id, code: error.code });
}

// Jeton d'accès utilisable (renouvelé si besoin). Lève ErreurCompte :
// a_reconnecter (compte à reconnecter) ou temporaire (réessayer plus tard).
export async function jetonValide(supabase: SupabaseClient, compte: ComptePublication, deps: DependancesComptes = {}): Promise<string> {
  const maintenant = (deps.maintenant ?? Date.now)();
  const libelle = LIBELLE_RESEAU_COMPTE[compte.canal];
  if (compte.statut !== "en_ligne" || !compte.jeton_chiffre) {
    throw new ErreurCompte(`Le compte ${libelle} « ${compte.nom ?? ""} » doit être reconnecté dans les Paramètres.`, 409, "a_reconnecter");
  }
  if (appTiktokChangee(compte)) {
    await marquerCompteAReconnecter(supabase, compte, MESSAGE_APP_TIKTOK_CHANGEE);
    throw new ErreurCompte(MESSAGE_APP_TIKTOK_CHANGEE, 409, "a_reconnecter");
  }
  const expire = compte.jeton_expire_le ? new Date(compte.jeton_expire_le).getTime() : null;
  if (expire === null || expire - maintenant > MARGE_RENOUVELLEMENT_MS) return dechiffrerCleApi(compte.jeton_chiffre);
  return (await renouveler(supabase, compte, deps)).accessToken;
}

async function renouveler(supabase: SupabaseClient, compte: ComptePublication, deps: DependancesComptes): Promise<Jetons> {
  const maintenant = (deps.maintenant ?? Date.now)();
  const libelle = LIBELLE_RESEAU_COMPTE[compte.canal];
  const refreshExpire = compte.refresh_expire_le ? new Date(compte.refresh_expire_le).getTime() : null;
  if (!compte.refresh_jeton_chiffre || (refreshExpire !== null && refreshExpire <= maintenant)) {
    const expire = compte.jeton_expire_le ? new Date(compte.jeton_expire_le).getTime() : 0;
    if (expire > maintenant && compte.jeton_chiffre) {
      // Pas de renouvellement possible, mais le jeton vaut encore quelques minutes.
      return { accessToken: dechiffrerCleApi(compte.jeton_chiffre), expireDansS: null, refreshToken: null, refreshExpireDansS: null, autorisations: [] };
    }
    await marquerCompteAReconnecter(supabase, compte, "Autorisation expirée.");
    throw new ErreurCompte(`L'autorisation ${libelle} a expiré : reconnectez le compte dans les Paramètres.`, 409, "a_reconnecter");
  }
  const fournisseur = fournisseurComptes(fournisseurDuCompte(compte));
  let jetons: Jetons;
  try {
    jetons = await fournisseur.rafraichir(dechiffrerCleApi(compte.refresh_jeton_chiffre), deps.requete);
  } catch (e) {
    if (estErreurAutorisation(e) || (e instanceof ErreurApi && e.statut === 400)) {
      await marquerCompteAReconnecter(supabase, compte, "Renouvellement de l'autorisation refusé.");
      throw new ErreurCompte(`${libelle} a refusé le renouvellement de l'autorisation : reconnectez le compte dans les Paramètres.`, 409, "a_reconnecter");
    }
    console.warn("[publication] Renouvellement du jeton impossible", { compte: compte.id, statut: e instanceof ErreurApi ? e.statut : undefined });
    throw new ErreurCompte(`${libelle} ne répond pas pour le moment.`, 503, "temporaire");
  }
  const date = new Date(maintenant).toISOString();
  const maj: Record<string, unknown> = {
    jeton_chiffre: chiffrerCleApi(jetons.accessToken),
    jeton_expire_le: dateDans(jetons.expireDansS, maintenant),
    derniere_verification_le: date,
    updated_at: date,
  };
  // Jeton de renouvellement renouvelé (TikTok, LinkedIn) : on garde le nouveau.
  if (jetons.refreshToken) maj.refresh_jeton_chiffre = chiffrerCleApi(jetons.refreshToken);
  if (jetons.refreshExpireDansS) maj.refresh_expire_le = dateDans(jetons.refreshExpireDansS, maintenant);
  if (jetons.autorisations.length > 0) maj.autorisations = jetons.autorisations;
  // Avatar relu au prochain passage du job de reprise (URL signées des réseaux).
  maj.avatar_maj_le = null;
  // Un autre passage a pu renouveler en même temps : on n'écrase que la version lue.
  const { data } = await supabase
    .from("channel_accounts")
    .update(maj)
    .eq("id", compte.id)
    .eq("gestionnaire_id", compte.gestionnaire_id)
    .eq("jeton_chiffre", compte.jeton_chiffre!)
    .select("id");
  if (((data ?? []) as unknown[]).length === 0) {
    const relu = await lireComptePublication(supabase, compte.gestionnaire_id, compte.id);
    if (relu?.jeton_chiffre && relu.statut === "en_ligne") return { ...jetons, accessToken: dechiffrerCleApi(relu.jeton_chiffre) };
  }
  console.info("[publication] Jeton renouvelé", { compte: compte.id, canal: compte.canal });
  return jetons;
}

// --- Déconnexion ---------------------------------------------------------------------

export async function deconnecterComptePublication(supabase: SupabaseClient, gestionnaireId: string, id: unknown, deps: DependancesComptes = {}) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw new ErreurCompte("Compte invalide.");
  const compte = await lireComptePublication(supabase, gestionnaireId, id);
  if (!compte) throw new ErreurCompte("Compte introuvable.", 404);
  const fournisseur = fournisseurComptes(fournisseurDuCompte(compte));
  // Révocation au mieux : le jeton de renouvellement d'abord (Google révoque
  // alors toute l'autorisation), puis le jeton d'accès.
  for (const chiffre of [compte.refresh_jeton_chiffre, compte.jeton_chiffre]) {
    if (!chiffre) continue;
    try {
      await fournisseur.revoquer(dechiffrerCleApi(chiffre), deps.requete);
      break;
    } catch (e) {
      console.warn("[publication] Révocation impossible", { compte: compte.id, statut: e instanceof ErreurApi ? e.statut : undefined });
    }
  }
  const date = new Date().toISOString();
  const { error } = await supabase
    .from("channel_accounts")
    .update({
      statut: "deconnecte",
      jeton_chiffre: null,
      jeton_expire_le: null,
      refresh_jeton_chiffre: null,
      refresh_expire_le: null,
      autorisations: [],
      alerte_expiration_le: null,
      avatar_chemin: null,
      avatar_maj_le: null,
      updated_at: date,
    })
    .eq("id", compte.id)
    .eq("gestionnaire_id", gestionnaireId);
  if (error) throw new ErreurCompte("Déconnexion impossible.", 500);
  await effacerAvatar(supabase, gestionnaireId, compte.id);
  console.info("[publication] Compte de publication déconnecté", { compte: compte.id, canal: compte.canal });
}

// --- Surveillance (job de reprise) ------------------------------------------------------

export const AVANCE_RENOUVELLEMENT_MS = 30 * 60 * 1000;
export const AVANCE_ALERTE_MS = 7 * 24 * 60 * 60 * 1000;

// Renouvelle les jetons qui expirent dans la demi-heure ; prévient une fois
// quand l'autorisation elle-même arrive à échéance (pas de renouvellement
// possible, ou jeton de renouvellement bientôt expiré).
export async function surveillerComptesPublication(supabase: SupabaseClient, deps: DependancesComptes = {}) {
  const maintenant = (deps.maintenant ?? Date.now)();
  const bilan = { renouveles: 0, a_reconnecter: 0, alertes: 0 };
  bilan.a_reconnecter += await marquerComptesTiktokAutreApp(supabase);
  const { data } = await supabase
    .from("channel_accounts")
    .select(COLONNES_COMPTE_PUBLICATION)
    .in("canal", CANAUX_PUBLICATION)
    .eq("statut", "en_ligne")
    .lt("jeton_expire_le", new Date(maintenant + AVANCE_ALERTE_MS).toISOString())
    .order("jeton_expire_le", { ascending: true })
    .limit(30);
  for (const compte of (data ?? []) as ComptePublication[]) {
    const expire = compte.jeton_expire_le ? new Date(compte.jeton_expire_le).getTime() : Infinity;
    if (compte.refresh_jeton_chiffre && expire - maintenant < AVANCE_RENOUVELLEMENT_MS) {
      try {
        await renouveler(supabase, compte, deps);
        bilan.renouveles++;
      } catch (e) {
        if (e instanceof ErreurCompte && e.code === "a_reconnecter") bilan.a_reconnecter++;
      }
      continue;
    }
    if (!compte.refresh_jeton_chiffre && expire <= maintenant) {
      await marquerCompteAReconnecter(supabase, compte, "Autorisation expirée.");
      bilan.a_reconnecter++;
      continue;
    }
    // Échéance de l'autorisation elle-même : alerte unique.
    const echeance = compte.refresh_jeton_chiffre ? (compte.refresh_expire_le ? new Date(compte.refresh_expire_le).getTime() : Infinity) : expire;
    if (!compte.alerte_expiration_le && echeance - maintenant < AVANCE_ALERTE_MS) {
      const libelle = LIBELLE_RESEAU_COMPTE[compte.canal];
      await supabase.from("channel_accounts").update({ alerte_expiration_le: new Date(maintenant).toISOString() }).eq("id", compte.id);
      await supabase.from("notifications").insert({
        gestionnaire_id: compte.gestionnaire_id,
        type: "compte_publication_a_reconnecter",
        titre: `${libelle} : autorisation bientôt expirée`,
        message: `L'autorisation donnée à AkilAI pour ${compte.nom ?? "votre compte"} expire le ${new Date(echeance).toLocaleDateString("fr-FR")}. Reconnectez le compte dans les Paramètres avant cette date.`,
        lien: "/dashboard/parametres#publication",
      });
      bilan.alertes++;
    }
  }
  // Sélections abandonnées.
  await supabase.from("connexions_publication_en_attente").delete().lt("expire_le", new Date(maintenant).toISOString());
  return bilan;
}
