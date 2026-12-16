import { appelJson, corpsFormulaire, ErreurApi, type FournisseurApi, type Requete } from "./http";

// ============================================================================
// Fournisseurs OAuth des comptes de publication (phase 2b).
//
// - linkedin : app « AkilAI » (Community Management API, seule dans son
//   app) → pages entreprise dont la personne est administratrice.
//   Variables LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET.
// - linkedin-profil : app « AkilAI Profil » (Sign In with LinkedIn using
//   OpenID Connect + Share on LinkedIn) → profil personnel.
//   Variables LINKEDIN_PROFIL_CLIENT_ID / LINKEDIN_PROFIL_CLIENT_SECRET.
// - tiktok : app TikTok (Login Kit + Content Posting API).
//   Variables TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET.
// - youtube : projet Google Cloud SÉPARÉ « AkilAI YouTube » (jamais celui de
//   Google Agenda). Variables GOOGLE_YOUTUBE_CLIENT_ID /
//   GOOGLE_YOUTUBE_CLIENT_SECRET.
//
// Tous les échanges de code et renouvellements se font côté serveur.
// ============================================================================

export type ReseauCompte = "linkedin" | "tiktok" | "youtube";
export type IdFournisseur = "linkedin" | "linkedin-profil" | "tiktok" | "youtube";
export type TypeCompte = "page" | "profil" | "compte" | "chaine";

export const FOURNISSEURS_COMPTES: IdFournisseur[] = ["linkedin", "linkedin-profil", "tiktok", "youtube"];

export function estIdFournisseur(v: unknown): v is IdFournisseur {
  return typeof v === "string" && (FOURNISSEURS_COMPTES as string[]).includes(v);
}

export type Jetons = {
  accessToken: string;
  expireDansS: number | null;
  refreshToken: string | null;
  refreshExpireDansS: number | null;
  autorisations: string[];
};

export type ComptePropose = {
  compteExterneId: string;
  type: TypeCompte;
  nom: string;
  avatarUrl: string | null;
  infos: Record<string, unknown>;
};

export interface FournisseurComptes {
  id: IdFournisseur;
  reseau: ReseauCompte;
  // Valeur de channel_accounts.fournisseur.
  fournisseurColonne: "linkedin" | "tiktok" | "google";
  libelle: string;
  // Autorisations indispensables (refus si la personne les a décochées).
  autorisationsRequises: string[];
  configure(): boolean;
  urlAutorisation(state: string, redirectUri: string): string;
  echangerCode(code: string, redirectUri: string, requete?: Requete): Promise<Jetons>;
  listerComptes(jetons: Jetons, requete?: Requete): Promise<ComptePropose[]>;
  rafraichir(refreshToken: string, requete?: Requete): Promise<Jetons>;
  revoquer(jeton: string, requete?: Requete): Promise<void>;
}

function variable(nom: string) {
  const v = process.env[nom];
  if (!v) throw new Error(`${nom} n'est pas configurée.`);
  return v;
}

function nombre(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function separerAutorisations(v: unknown, separateur: RegExp): string[] {
  return typeof v === "string" ? v.split(separateur).map((s) => s.trim()).filter(Boolean) : [];
}

// --- LinkedIn -------------------------------------------------------------------

// Version mensuelle de l'API LinkedIn (en-tête LinkedIn-Version, AAAAMM).
// LinkedIn garde chaque version au moins un an : à avancer régulièrement.
export function versionLinkedIn() {
  return process.env.LINKEDIN_API_VERSION || "202611";
}

// Logo d'une page LinkedIn : logoV2 (urn:li:digitalmediaAsset:…) → Images
// API (urn:li:image:…, même identifiant) → downloadUrl signée. Au mieux :
// null si illisible (les initiales s'affichent).
async function logoPageLinkedIn(jeton: string, asset: string | undefined, requete?: Requete): Promise<string | null> {
  const id = asset?.split(":").pop();
  if (!id) return null;
  try {
    const { corps } = await appelJson<{ downloadUrl?: string }>(
      "linkedin",
      `https://api.linkedin.com/rest/images/${encodeURIComponent(`urn:li:image:${id}`)}`,
      { headers: entetesLinkedIn(jeton) },
      requete
    );
    return corps.downloadUrl ?? null;
  } catch {
    return null;
  }
}

export function entetesLinkedIn(jeton: string): Record<string, string> {
  return {
    Authorization: `Bearer ${jeton}`,
    "LinkedIn-Version": versionLinkedIn(),
    "X-Restli-Protocol-Version": "2.0.0",
  };
}

type ReponseJetonOAuth = {
  access_token?: string;
  expires_in?: number | string;
  refresh_token?: string;
  refresh_token_expires_in?: number | string;
  refresh_expires_in?: number | string;
  scope?: string;
  open_id?: string;
};

function jetonsDepuis(fournisseur: FournisseurApi, r: ReponseJetonOAuth, separateur: RegExp, refreshPrecedent: string | null = null): Jetons {
  if (!r.access_token) throw new ErreurApi(fournisseur, 502, "sans_jeton", "Aucun jeton renvoyé.");
  return {
    accessToken: r.access_token,
    expireDansS: nombre(r.expires_in),
    refreshToken: r.refresh_token ?? refreshPrecedent,
    refreshExpireDansS: nombre(r.refresh_token_expires_in ?? r.refresh_expires_in),
    autorisations: separerAutorisations(r.scope, separateur),
  };
}

export const AUTORISATIONS_LINKEDIN_PAGE = ["rw_organization_admin", "w_organization_social"];

function fournisseurLinkedIn(profil: boolean): FournisseurComptes {
  const idVar = profil ? "LINKEDIN_PROFIL_CLIENT_ID" : "LINKEDIN_CLIENT_ID";
  const secretVar = profil ? "LINKEDIN_PROFIL_CLIENT_SECRET" : "LINKEDIN_CLIENT_SECRET";
  // Page entreprise (Community Management API), strict nécessaire :
  // - rw_organization_admin : pages administrées (organizationAcls), nom et
  //   logo de la page (organizations/{id}, images), statistiques des
  //   publications (organizationalEntityShareStatistics) ;
  // - w_organization_social : envoi des images et vidéos (initializeUpload,
  //   finalizeUpload, état de traitement) et création des publications (posts).
  // r_organization_social n'est pas demandé : AkilAI ne lit ni les
  // publications ni les commentaires des pages. La programmation est faite
  // par le planificateur d'AkilAI, sans portée LinkedIn dédiée.
  const autorisations = profil ? ["openid", "profile", "w_member_social"] : AUTORISATIONS_LINKEDIN_PAGE;
  return {
    id: profil ? "linkedin-profil" : "linkedin",
    reseau: "linkedin",
    fournisseurColonne: "linkedin",
    libelle: profil ? "LinkedIn (profil)" : "LinkedIn (page)",
    autorisationsRequises: profil ? ["w_member_social"] : ["w_organization_social", "rw_organization_admin"],
    configure: () => !!process.env[idVar] && !!process.env[secretVar],
    urlAutorisation(state, redirectUri) {
      const p = new URLSearchParams({
        response_type: "code",
        client_id: variable(idVar),
        redirect_uri: redirectUri,
        state,
        scope: autorisations.join(" "),
      });
      return `https://www.linkedin.com/oauth/v2/authorization?${p}`;
    },
    async echangerCode(code, redirectUri, requete) {
      const { corps } = await appelJson<ReponseJetonOAuth>(
        "linkedin",
        "https://www.linkedin.com/oauth/v2/accessToken",
        corpsFormulaire({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: variable(idVar), client_secret: variable(secretVar) }),
        requete
      );
      return jetonsDepuis("linkedin", corps, /[\s,]+/);
    },
    async rafraichir(refreshToken, requete) {
      const { corps } = await appelJson<ReponseJetonOAuth>(
        "linkedin",
        "https://www.linkedin.com/oauth/v2/accessToken",
        corpsFormulaire({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: variable(idVar), client_secret: variable(secretVar) }),
        requete
      );
      return jetonsDepuis("linkedin", corps, /[\s,]+/, refreshToken);
    },
    async revoquer(jeton, requete) {
      await appelJson(
        "linkedin",
        "https://www.linkedin.com/oauth/v2/revoke",
        corpsFormulaire({ token: jeton, client_id: variable(idVar), client_secret: variable(secretVar) }),
        requete
      );
    },
    async listerComptes(jetons, requete) {
      if (profil) {
        const { corps } = await appelJson<{ sub?: string; name?: string; picture?: string }>(
          "linkedin",
          "https://api.linkedin.com/v2/userinfo",
          { headers: { Authorization: `Bearer ${jetons.accessToken}` } },
          requete
        );
        if (!corps.sub) return [];
        return [{ compteExterneId: `urn:li:person:${corps.sub}`, type: "profil", nom: corps.name || "Profil LinkedIn", avatarUrl: corps.picture ?? null, infos: {} }];
      }
      // Pages dont la personne est administratrice (ou administratrice de contenu).
      const { corps } = await appelJson<{ elements?: { organization?: string; role?: string; state?: string }[] }>(
        "linkedin",
        "https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&state=APPROVED&count=100",
        { headers: entetesLinkedIn(jetons.accessToken) },
        requete
      );
      const urns = [
        ...new Set(
          (corps.elements ?? [])
            .filter((e) => e.organization?.startsWith("urn:li:organization:") && ["ADMINISTRATOR", "CONTENT_ADMINISTRATOR"].includes(e.role ?? ""))
            .map((e) => e.organization!)
        ),
      ].slice(0, 50);
      const comptes: ComptePropose[] = [];
      for (const urn of urns) {
        const id = urn.split(":").pop()!;
        let nom = `Page ${id}`;
        let vanity: string | null = null;
        let avatarUrl: string | null = null;
        try {
          const { corps: org } = await appelJson<{ localizedName?: string; vanityName?: string; logoV2?: { original?: string; cropped?: string } }>(
            "linkedin",
            `https://api.linkedin.com/rest/organizations/${encodeURIComponent(id)}`,
            { headers: entetesLinkedIn(jetons.accessToken) },
            requete
          );
          nom = org.localizedName || nom;
          vanity = org.vanityName ?? null;
          avatarUrl = await logoPageLinkedIn(jetons.accessToken, org.logoV2?.cropped ?? org.logoV2?.original, requete);
        } catch {
          // Nom illisible : la page reste proposée avec son numéro.
        }
        comptes.push({ compteExterneId: urn, type: "page", nom, avatarUrl, infos: { vanity } });
      }
      return comptes;
    },
  };
}

// --- TikTok ------------------------------------------------------------------------

// Strict nécessaire (paramètre scope de l'URL d'autorisation) :
// - user.info.basic : /v2/user/info (open_id, nom affiché, avatar du compte) ;
// - video.upload : envoi en brouillon dans l'app TikTok (inbox/video/init,
//   content/init en MEDIA_UPLOAD) et suivi par status/fetch ;
// - video.publish : publication directe (video/init, content/init en
//   DIRECT_POST) et creator_info/query (pseudo, visibilités, durée max).
// video.list n'est pas demandé : AkilAI ne relève pas les statistiques TikTok.
export const AUTORISATIONS_TIKTOK = ["user.info.basic", "video.upload", "video.publish"];

const tiktok: FournisseurComptes = {
  id: "tiktok",
  reseau: "tiktok",
  fournisseurColonne: "tiktok",
  libelle: "TikTok",
  autorisationsRequises: ["video.upload"],
  configure: () => !!process.env.TIKTOK_CLIENT_KEY && !!process.env.TIKTOK_CLIENT_SECRET,
  urlAutorisation(state, redirectUri) {
    const p = new URLSearchParams({
      client_key: variable("TIKTOK_CLIENT_KEY"),
      response_type: "code",
      scope: AUTORISATIONS_TIKTOK.join(","),
      redirect_uri: redirectUri,
      state,
    });
    return `https://www.tiktok.com/v2/auth/authorize/?${p}`;
  },
  async echangerCode(code, redirectUri, requete) {
    const { corps } = await appelJson<ReponseJetonOAuth>(
      "tiktok",
      "https://open.tiktokapis.com/v2/oauth/token/",
      corpsFormulaire({ client_key: variable("TIKTOK_CLIENT_KEY"), client_secret: variable("TIKTOK_CLIENT_SECRET"), code, grant_type: "authorization_code", redirect_uri: redirectUri }),
      requete
    );
    return jetonsDepuis("tiktok", corps, /[\s,]+/);
  },
  async rafraichir(refreshToken, requete) {
    // Le jeton de renouvellement peut changer à chaque renouvellement.
    const { corps } = await appelJson<ReponseJetonOAuth>(
      "tiktok",
      "https://open.tiktokapis.com/v2/oauth/token/",
      corpsFormulaire({ client_key: variable("TIKTOK_CLIENT_KEY"), client_secret: variable("TIKTOK_CLIENT_SECRET"), grant_type: "refresh_token", refresh_token: refreshToken }),
      requete
    );
    return jetonsDepuis("tiktok", corps, /[\s,]+/, refreshToken);
  },
  async revoquer(jeton, requete) {
    await appelJson(
      "tiktok",
      "https://open.tiktokapis.com/v2/oauth/revoke/",
      corpsFormulaire({ client_key: variable("TIKTOK_CLIENT_KEY"), client_secret: variable("TIKTOK_CLIENT_SECRET"), token: jeton }),
      requete
    );
  },
  async listerComptes(jetons, requete) {
    const { corps } = await appelJson<{ data?: { user?: { open_id?: string; display_name?: string; avatar_url?: string } } }>(
      "tiktok",
      "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url",
      { headers: { Authorization: `Bearer ${jetons.accessToken}` } },
      requete
    );
    const u = corps.data?.user;
    if (!u?.open_id) return [];
    let username: string | null = null;
    try {
      username = (await lireInfosCreateurTiktok(jetons.accessToken, requete)).username;
    } catch {
      // Sans video.publish : le nom d'utilisateur n'est pas lisible.
    }
    return [{ compteExterneId: u.open_id, type: "compte", nom: username ? `@${username}` : u.display_name || "Compte TikTok", avatarUrl: u.avatar_url ?? null, infos: { username, display_name: u.display_name ?? null } }];
  },
};

// Informations du créateur exigées par les règles d'interface de TikTok avant
// chaque publication directe (nom, options de confidentialité, interactions
// désactivées, durée maximale).
export type InfosCreateurTiktok = {
  username: string | null;
  nickname: string | null;
  avatarUrl: string | null;
  confidentialites: string[];
  commentairesDesactives: boolean;
  duoDesactive: boolean;
  stitchDesactive: boolean;
  dureeMaxSecondes: number | null;
};

export async function lireInfosCreateurTiktok(jeton: string, requete?: Requete): Promise<InfosCreateurTiktok> {
  const { corps } = await appelJson<{
    data?: {
      creator_username?: string;
      creator_nickname?: string;
      creator_avatar_url?: string;
      privacy_level_options?: string[];
      comment_disabled?: boolean;
      duet_disabled?: boolean;
      stitch_disabled?: boolean;
      max_video_post_duration_sec?: number;
    };
  }>(
    "tiktok",
    "https://open.tiktokapis.com/v2/post/publish/creator_info/query/",
    { method: "POST", headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json; charset=UTF-8" }, body: "{}" },
    requete
  );
  const d = corps.data ?? {};
  return {
    username: d.creator_username ?? null,
    nickname: d.creator_nickname ?? null,
    avatarUrl: d.creator_avatar_url ?? null,
    confidentialites: Array.isArray(d.privacy_level_options) ? d.privacy_level_options : [],
    commentairesDesactives: d.comment_disabled === true,
    duoDesactive: d.duet_disabled === true,
    stitchDesactive: d.stitch_disabled === true,
    dureeMaxSecondes: nombre(d.max_video_post_duration_sec),
  };
}

// --- YouTube (projet Google Cloud « AkilAI YouTube ») -------------------------------

export const AUTORISATIONS_YOUTUBE = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];

const youtube: FournisseurComptes = {
  id: "youtube",
  reseau: "youtube",
  fournisseurColonne: "google",
  libelle: "YouTube",
  autorisationsRequises: ["https://www.googleapis.com/auth/youtube.upload"],
  configure: () => !!process.env.GOOGLE_YOUTUBE_CLIENT_ID && !!process.env.GOOGLE_YOUTUBE_CLIENT_SECRET,
  urlAutorisation(state, redirectUri) {
    const p = new URLSearchParams({
      client_id: variable("GOOGLE_YOUTUBE_CLIENT_ID"),
      redirect_uri: redirectUri,
      response_type: "code",
      scope: AUTORISATIONS_YOUTUBE.join(" "),
      access_type: "offline",
      prompt: "consent select_account",
      include_granted_scopes: "false",
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
  },
  async echangerCode(code, redirectUri, requete) {
    const { corps } = await appelJson<ReponseJetonOAuth>(
      "youtube",
      "https://oauth2.googleapis.com/token",
      corpsFormulaire({
        code,
        client_id: variable("GOOGLE_YOUTUBE_CLIENT_ID"),
        client_secret: variable("GOOGLE_YOUTUBE_CLIENT_SECRET"),
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
      requete
    );
    return jetonsDepuis("youtube", corps, /\s+/);
  },
  async rafraichir(refreshToken, requete) {
    const { corps } = await appelJson<ReponseJetonOAuth>(
      "youtube",
      "https://oauth2.googleapis.com/token",
      corpsFormulaire({
        client_id: variable("GOOGLE_YOUTUBE_CLIENT_ID"),
        client_secret: variable("GOOGLE_YOUTUBE_CLIENT_SECRET"),
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      requete
    );
    return jetonsDepuis("youtube", corps, /\s+/, refreshToken);
  },
  async revoquer(jeton, requete) {
    await appelJson("youtube", "https://oauth2.googleapis.com/revoke", corpsFormulaire({ token: jeton }), requete);
  },
  async listerComptes(jetons, requete) {
    const { corps } = await appelJson<{
      items?: { id?: string; snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } } }[];
    }>("youtube", "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${jetons.accessToken}` } }, requete);
    return (corps.items ?? [])
      .filter((c) => c.id)
      .map((c) => ({
        compteExterneId: c.id!,
        type: "chaine" as const,
        nom: c.snippet?.title || "Chaîne YouTube",
        avatarUrl: c.snippet?.thumbnails?.default?.url ?? null,
        infos: { custom_url: c.snippet?.customUrl ?? null },
      }));
  },
};

const REGISTRE: Record<IdFournisseur, FournisseurComptes> = {
  linkedin: fournisseurLinkedIn(false),
  "linkedin-profil": fournisseurLinkedIn(true),
  tiktok,
  youtube,
};

export function fournisseurComptes(id: IdFournisseur): FournisseurComptes {
  return REGISTRE[id];
}
