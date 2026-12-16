import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { effacerAvatar } from "@/lib/comptes/avatars-stockage";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chiffrerCleApi, cleMaitresse, dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { appelGraph, ErreurGraph, identifiantsApp, VERSION_GRAPH, type Requete } from "./graph";
import { lireAbonnementPage, messageErreurAbonnement, messageErreurGraph } from "./abonnement";

// ============================================================================
// Connexion de Pages Facebook et de comptes Instagram pro (app « AkilAI
// Social », Facebook Login for Business, configuration à jeton
// d'utilisateur : NEXT_PUBLIC_META_SOCIAL_CONFIG_ID).
//
// 1. /api/auth/meta/connecter : state signé (gestionnaire + nonce, 10 min)
//    et nonce dans un cookie httpOnly → dialogue OAuth Meta.
// 2. /api/auth/meta/callback : state vérifié (signature, expiration, nonce
//    du cookie, gestionnaire de la session) ; échange du code côté serveur ;
//    jeton longue durée ; liste des Pages (jeton de Page + compte Instagram
//    relié). Le jeton d'utilisateur n'est jamais stocké : seules les Pages,
//    chiffrées, sont gardées 15 min (meta_connexions_en_attente) le temps que
//    le client choisisse.
// 3. Action metaSocial.connecterPages : pour chaque Page choisie, abonnement
//    de l'app aux webhooks de la Page, puis une ligne channel_accounts
//    « facebook » et, si un compte Instagram pro est relié, une ligne
//    « instagram » (même jeton de Page, chiffré).
//
// Déconnexion : désabonnement, jetons effacés, statut « deconnecte »,
// historique conservé. Jeton refusé par Meta : statut « a_reconnecter » et
// notification au client.
// ============================================================================

export class ErreurMetaSocial extends Error {
  constructor(message: string, public statut = 400) {
    super(message);
    this.name = "ErreurMetaSocial";
  }
}

// Champs de webhook de la Page (Messenger + commentaires). Instagram : les
// champs sont abonnés au niveau de l'app (tableau de bord), l'abonnement de
// la Page reliée installe l'app sur le compte.
export const CHAMPS_PAGE = ["messages", "messaging_postbacks", "message_echoes", "feed"];

const DUREE_STATE_MS = 10 * 60 * 1000;
export const COOKIE_NONCE = "akilai_meta_nonce";

const ORIGINES_AUTORISEES = ["https://app.akilai.sn", "https://akilai-senegal.vercel.app"];

// URL de retour déclarée chez Meta : même origine que la requête si elle est
// déclarée (production ou vercel.app), sinon APP_URL.
export function urlRetour(origine: string) {
  const base =
    ORIGINES_AUTORISEES.includes(origine) || origine.startsWith("http://localhost")
      ? origine
      : (process.env.APP_URL ?? "https://app.akilai.sn").replace(/\/$/, "");
  return `${base}/api/auth/meta/callback`;
}

// --- state anti-CSRF ----------------------------------------------------------

export function nouveauNonce() {
  return randomBytes(16).toString("base64url");
}

function signer(payloadB64: string) {
  return createHmac("sha256", cleMaitresse()).update(`meta-social:${payloadB64}`).digest("base64url");
}

export function signerStateMeta(gestionnaireId: string, nonce: string, maintenant = Date.now()) {
  const payloadB64 = Buffer.from(JSON.stringify({ g: gestionnaireId, n: nonce, exp: maintenant + DUREE_STATE_MS })).toString(
    "base64url"
  );
  return `${payloadB64}.${signer(payloadB64)}`;
}

// Renvoie le gestionnaire si le state est intact, non expiré, lié au nonce du
// cookie ET au gestionnaire de la session.
export function verifierStateMeta(
  state: string | null,
  nonceCookie: string | null | undefined,
  gestionnaireSession: string | null,
  maintenant = Date.now()
): string | null {
  if (!state || !nonceCookie || !gestionnaireSession) return null;
  const [payloadB64, signature] = state.split(".");
  if (!payloadB64 || !signature) return null;
  const attendu = Buffer.from(signer(payloadB64));
  const fourni = Buffer.from(signature);
  if (attendu.length !== fourni.length || !timingSafeEqual(attendu, fourni)) return null;
  try {
    const p = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as { g?: string; n?: string; exp?: number };
    if (typeof p.g !== "string" || typeof p.n !== "string" || typeof p.exp !== "number") return null;
    if (p.exp < maintenant) return null;
    const n1 = Buffer.from(p.n);
    const n2 = Buffer.from(nonceCookie);
    if (n1.length !== n2.length || !timingSafeEqual(n1, n2)) return null;
    if (p.g !== gestionnaireSession) return null;
    return p.g;
  } catch {
    return null;
  }
}

export function urlAutorisationMeta(state: string, redirectUri: string) {
  const configId = process.env.NEXT_PUBLIC_META_SOCIAL_CONFIG_ID;
  if (!configId) throw new ErreurMetaSocial("NEXT_PUBLIC_META_SOCIAL_CONFIG_ID n'est pas configurée.", 500);
  const { appId } = identifiantsApp();
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    state,
    config_id: configId,
    response_type: "code",
    override_default_response_type: "true",
  });
  return `https://www.facebook.com/${VERSION_GRAPH}/dialog/oauth?${params}`;
}

// --- Échange du code et liste des Pages -----------------------------------------

export type PageProposee = {
  pageId: string;
  nom: string;
  jeton: string;
  igUserId: string | null;
  igUsername: string | null;
  // La Page peut-elle recevoir et envoyer des messages (tâche MESSAGING) ?
  taches: string[];
};

export async function echangerCodeMeta(code: string, redirectUri: string, requete?: Requete) {
  const { appId, secret } = identifiantsApp();
  const court = await appelGraph<{ access_token?: string }>("oauth/access_token", {
    query: { client_id: appId, client_secret: secret, redirect_uri: redirectUri, code },
    requete,
  });
  if (!court.access_token) throw new ErreurMetaSocial("Meta n'a pas renvoyé de jeton.", 502);
  // Jeton longue durée : les jetons de Page obtenus avec lui n'expirent pas.
  const long = await appelGraph<{ access_token?: string }>("oauth/access_token", {
    query: { grant_type: "fb_exchange_token", client_id: appId, client_secret: secret, fb_exchange_token: court.access_token },
    requete,
  });
  return long.access_token ?? court.access_token;
}

type PageGraph = {
  id: string;
  name?: string;
  access_token?: string;
  tasks?: string[];
  instagram_business_account?: { id: string; username?: string };
};

export async function listerPagesMeta(jetonUtilisateur: string, requete?: Requete) {
  const moi = await appelGraph<{ id?: string }>("me", { jeton: jetonUtilisateur, query: { fields: "id" }, requete });
  if (!moi.id) throw new ErreurMetaSocial("Compte Meta illisible.", 502);
  const comptes = await appelGraph<{ data?: PageGraph[] }>("me/accounts", {
    jeton: jetonUtilisateur,
    query: { fields: "id,name,access_token,tasks,instagram_business_account{id,username}", limit: "100" },
    requete,
  });
  const pages: PageProposee[] = (comptes.data ?? [])
    .filter((p) => p.id && p.access_token)
    .map((p) => ({
      pageId: p.id,
      nom: p.name ?? "Page sans nom",
      jeton: p.access_token!,
      igUserId: p.instagram_business_account?.id ?? null,
      igUsername: p.instagram_business_account?.username ?? null,
      taches: p.tasks ?? [],
    }));
  return { metaUserId: moi.id, pages };
}

// Garde les Pages (chiffrées) 15 min pour le choix du client.
export async function enregistrerPagesEnAttente(
  supabase: SupabaseClient,
  gestionnaireId: string,
  metaUserId: string,
  pages: PageProposee[]
) {
  // Une seule sélection en cours par gestionnaire.
  await supabase.from("meta_connexions_en_attente").delete().eq("gestionnaire_id", gestionnaireId);
  const { data, error } = await supabase
    .from("meta_connexions_en_attente")
    .insert({ gestionnaire_id: gestionnaireId, meta_user_id: metaUserId, pages_chiffrees: chiffrerCleApi(JSON.stringify(pages)) })
    .select("id")
    .single();
  if (error || !data) throw new ErreurMetaSocial("Enregistrement des Pages impossible.", 500);
  return (data as { id: string }).id;
}

async function lirePagesEnAttente(supabase: SupabaseClient, gestionnaireId: string, attenteId: string) {
  const { data, error } = await supabase
    .from("meta_connexions_en_attente")
    .select("id, meta_user_id, pages_chiffrees, expire_le")
    .eq("id", attenteId)
    .eq("gestionnaire_id", gestionnaireId)
    .maybeSingle();
  if (error) throw new ErreurMetaSocial("Lecture de la sélection impossible.", 500);
  const ligne = data as { meta_user_id: string; pages_chiffrees: string; expire_le: string } | null;
  if (!ligne || new Date(ligne.expire_le).getTime() < Date.now()) {
    throw new ErreurMetaSocial("La sélection a expiré : relancez la connexion Facebook & Instagram.", 410);
  }
  return { metaUserId: ligne.meta_user_id, pages: JSON.parse(dechiffrerCleApi(ligne.pages_chiffrees)) as PageProposee[] };
}

// Pages proposées, sans jeton (affichage dans les Paramètres).
export async function pagesProposeesSansJeton(supabase: SupabaseClient, gestionnaireId: string, attenteId: string) {
  try {
    const { pages } = await lirePagesEnAttente(supabase, gestionnaireId, attenteId);
    return pages.map(({ pageId, nom, igUserId, igUsername }) => ({ pageId, nom, igUserId, igUsername }));
  } catch {
    return null;
  }
}

async function assistantParDefaut(supabase: SupabaseClient, gestionnaireId: string) {
  const { data } = await supabase
    .from("automatisations")
    .select("id, statut")
    .eq("gestionnaire_id", gestionnaireId)
    .order("created_at", { ascending: true });
  const liste = (data ?? []) as { id: string; statut: string }[];
  return (liste.find((a) => a.statut === "actif") ?? liste[0])?.id ?? null;
}

export type DependancesConnexionMeta = { requete?: Requete };

export async function abonnerPage(pageId: string, jeton: string, requete?: Requete) {
  await appelGraph(`${encodeURIComponent(pageId)}/subscribed_apps`, {
    methode: "POST",
    jeton,
    query: { subscribed_fields: CHAMPS_PAGE.join(",") },
    requete,
  });
}

export async function desabonnerPage(pageId: string, jeton: string, requete?: Requete) {
  await appelGraph(`${encodeURIComponent(pageId)}/subscribed_apps`, { methode: "DELETE", jeton, requete });
}

type LigneExistante = { id: string; gestionnaire_id: string; statut: string };

async function ligneExistante(supabase: SupabaseClient, canal: "facebook" | "instagram", colonne: "page_id" | "ig_user_id", valeur: string) {
  const { data, error } = await supabase
    .from("channel_accounts")
    .select("id, gestionnaire_id, statut")
    .eq("canal", canal)
    .eq(colonne, valeur)
    .maybeSingle();
  if (error) throw new ErreurMetaSocial("Lecture des comptes connectés impossible.", 500);
  return data as LigneExistante | null;
}

// erreur : la Page n'est pas connectée ; avertissement : elle l'est, mais
// l'abonnement aux webhooks est incomplet (affiché aussi sur sa carte).
export type BilanConnexion = {
  pageId: string;
  nom: string;
  instagram: string | null;
  erreur: string | null;
  avertissement: string | null;
};

export async function connecterPages(
  supabase: SupabaseClient,
  gestionnaireId: string,
  attenteId: string,
  pageIds: string[],
  deps: DependancesConnexionMeta = {}
): Promise<BilanConnexion[]> {
  const { metaUserId, pages } = await lirePagesEnAttente(supabase, gestionnaireId, attenteId);
  const choisies = pages.filter((p) => pageIds.includes(p.pageId));
  if (choisies.length === 0) throw new ErreurMetaSocial("Choisissez au moins une Page.");
  const automatisationId = await assistantParDefaut(supabase, gestionnaireId);
  const maintenant = new Date().toISOString();
  const bilan: BilanConnexion[] = [];

  for (const page of choisies) {
    const resultat: BilanConnexion = {
      pageId: page.pageId,
      nom: page.nom,
      instagram: page.igUsername,
      erreur: null,
      avertissement: null,
    };
    try {
      const existantePage = await ligneExistante(supabase, "facebook", "page_id", page.pageId);
      if (existantePage && existantePage.gestionnaire_id !== gestionnaireId) {
        throw new ErreurMetaSocial("Cette Page est déjà reliée à un autre compte AkilAI.", 409);
      }
      const existanteIg = page.igUserId ? await ligneExistante(supabase, "instagram", "ig_user_id", page.igUserId) : null;
      if (existanteIg && existanteIg.gestionnaire_id !== gestionnaireId) {
        throw new ErreurMetaSocial("Ce compte Instagram est déjà relié à un autre compte AkilAI.", 409);
      }

      await abonnerPage(page.pageId, page.jeton, deps.requete);

      // Meta répond « success » même si un champ n'est pas retenu : relecture
      // des champs réellement abonnés pour notre app.
      let abonnementErreur: string | null = null;
      let champsConstates: string[] | null = null;
      let codeMeta: number | null = null;
      try {
        const etat = await lireAbonnementPage(page.pageId, page.jeton, deps.requete);
        champsConstates = etat.champs;
        if (etat.manquants.length > 0) abonnementErreur = messageErreurAbonnement(etat);
      } catch (e) {
        abonnementErreur = messageErreurGraph(e);
        codeMeta = e instanceof ErreurGraph ? (e.code ?? null) : null;
      }
      console.info("[meta-social] Abonnement de la Page vérifié", {
        page: page.pageId,
        champs: champsConstates,
        complet: abonnementErreur === null,
      });
      resultat.avertissement = abonnementErreur;

      const commun = {
        gestionnaire_id: gestionnaireId,
        fournisseur: "meta",
        statut: "en_ligne",
        etape: "termine",
        page_id: page.pageId,
        meta_user_id: metaUserId,
        jeton_chiffre: chiffrerCleApi(page.jeton),
        jeton_invalide_le: null,
        // Avatar stocké tout de suite après la connexion (avatars.ts).
        avatar_maj_le: null,
        derniere_erreur: null,
        meta_connecte_le: maintenant,
        meta_deconnecte_le: null,
        en_ligne_le: maintenant,
      };
      const ecrire = async (existante: LigneExistante | null, ligne: Record<string, unknown>) => {
        if (existante) {
          const { error } = await supabase.from("channel_accounts").update(ligne).eq("id", existante.id);
          if (error) throw new ErreurMetaSocial("Enregistrement de la connexion impossible.", 500);
        } else {
          const { error } = await supabase
            .from("channel_accounts")
            .insert({ ...ligne, automatisation_id: automatisationId });
          if (error) throw new ErreurMetaSocial("Enregistrement de la connexion impossible.", 500);
        }
      };
      await ecrire(existantePage, {
        ...commun,
        canal: "facebook",
        nom: page.nom,
        derniere_verification_le: maintenant,
        meta_abonnement_erreur: abonnementErreur,
        meta_abonnement_le: abonnementErreur ? null : maintenant,
        meta_diagnostic: {
          abonnement_page: {
            verifie_le: maintenant,
            attendus: CHAMPS_PAGE,
            constates: champsConstates,
            apres_reabonnement: null,
            code_meta: codeMeta,
          },
        },
      });
      if (page.igUserId) {
        await ecrire(existanteIg, {
          ...commun,
          canal: "instagram",
          ig_user_id: page.igUserId,
          ig_username: page.igUsername,
          nom: page.igUsername ? `@${page.igUsername}` : page.nom,
        });
      }
      console.info("[meta-social] Page connectée", { gestionnaire: gestionnaireId, page: page.pageId, instagram: !!page.igUserId });
    } catch (erreur) {
      resultat.erreur =
        erreur instanceof ErreurMetaSocial
          ? erreur.message
          : erreur instanceof ErreurGraph
            ? "Meta a refusé l'abonnement de la Page. Vérifiez que vous en êtes administrateur et réessayez."
            : "Connexion de la Page impossible.";
      console.error("[meta-social] Connexion de la Page impossible", {
        page: page.pageId,
        erreur: erreur instanceof Error ? erreur.name : "inconnue",
        code: erreur instanceof ErreurGraph ? erreur.code : undefined,
      });
    }
    bilan.push(resultat);
  }

  await supabase.from("meta_connexions_en_attente").delete().eq("id", attenteId);
  return bilan;
}

// --- Déconnexion et jeton invalide --------------------------------------------------

export type CompteSocial = {
  id: string;
  gestionnaire_id: string;
  canal: "facebook" | "instagram";
  page_id: string;
  ig_user_id: string | null;
  nom: string | null;
  statut: string;
  jeton_chiffre: string | null;
  automatisation_id: string | null;
  repondre_commentaires: boolean;
};

export const COLONNES_COMPTE_SOCIAL =
  "id, gestionnaire_id, canal, page_id, ig_user_id, nom, statut, jeton_chiffre, automatisation_id, repondre_commentaires";

export async function deconnecterCompteSocial(
  supabase: SupabaseClient,
  gestionnaireId: string,
  channelAccountId: string,
  deps: DependancesConnexionMeta = {}
) {
  const { data, error } = await supabase
    .from("channel_accounts")
    .select(COLONNES_COMPTE_SOCIAL)
    .eq("id", channelAccountId)
    .eq("gestionnaire_id", gestionnaireId)
    .in("canal", ["facebook", "instagram"])
    .maybeSingle();
  if (error) throw new ErreurMetaSocial("Lecture du compte impossible.", 500);
  const compte = data as CompteSocial | null;
  if (!compte) throw new ErreurMetaSocial("Compte introuvable.", 404);

  // Déconnecter la Page désabonne aussi le compte Instagram qui lui est relié.
  if (compte.canal === "facebook" && compte.jeton_chiffre) {
    try {
      await desabonnerPage(compte.page_id, dechiffrerCleApi(compte.jeton_chiffre), deps.requete);
    } catch (erreur) {
      // Jeton déjà révoqué : la déconnexion continue.
      console.warn("[meta-social] Désabonnement de la Page impossible", {
        compte: compte.id,
        code: erreur instanceof ErreurGraph ? erreur.code : undefined,
      });
    }
  }
  let requete = supabase
    .from("channel_accounts")
    .update({ statut: "deconnecte", jeton_chiffre: null, meta_deconnecte_le: new Date().toISOString(), avatar_chemin: null, avatar_maj_le: null })
    .eq("gestionnaire_id", gestionnaireId);
  requete = compte.canal === "facebook" ? requete.eq("page_id", compte.page_id).in("canal", ["facebook", "instagram"]) : requete.eq("id", compte.id);
  const { data: deconnectes, error: erreurMaj } = await requete.select("id");
  if (erreurMaj) throw new ErreurMetaSocial("Déconnexion impossible.", 500);
  for (const d of (deconnectes ?? []) as { id: string }[]) await effacerAvatar(supabase, gestionnaireId, d.id);
  console.info("[meta-social] Compte déconnecté", { compte: compte.id, canal: compte.canal });
}

// Meta refuse le jeton de Page : la Page et son compte Instagram passent « à
// reconnecter », le client est prévenu une seule fois.
export async function marquerAReconnecter(supabase: SupabaseClient, compte: Pick<CompteSocial, "id" | "gestionnaire_id" | "page_id" | "statut" | "nom">) {
  const { data } = await supabase
    .from("channel_accounts")
    .update({ statut: "a_reconnecter", jeton_invalide_le: new Date().toISOString() })
    .eq("gestionnaire_id", compte.gestionnaire_id)
    .eq("page_id", compte.page_id)
    .in("canal", ["facebook", "instagram"])
    .eq("statut", "en_ligne")
    .select("id");
  if (((data ?? []) as unknown[]).length === 0) return;
  console.warn("[meta-social] Jeton refusé : compte à reconnecter", { compte: compte.id });
  const { error } = await supabase.from("notifications").insert({
    gestionnaire_id: compte.gestionnaire_id,
    type: "meta_a_reconnecter",
    titre: "Facebook & Instagram à reconnecter",
    message: `Meta n'accepte plus l'accès à ${compte.nom ?? "votre Page"} (mot de passe changé, accès retiré…). Reconnectez Facebook & Instagram pour continuer à recevoir et répondre aux messages.`,
    lien: "/dashboard/parametres#facebook-instagram",
  });
  if (error) console.error("[meta-social] Notification non créée", { compte: compte.id, code: error.code });
}
