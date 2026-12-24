import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { VERSION_GRAPH } from "./meta-inscription";
import { PHOTO_PROFIL, validerProfilWhatsapp, type ProfilWhatsapp } from "./profil-commun";
import {
  COLONNES_JETON,
  etatJetonClient,
  jetonGestionDepuisLigne,
  marquerJetonClientRefuse,
  type EtatJetonClient,
  type LigneJeton,
  type SourceJeton,
} from "./jeton-compte";

// ============================================================================
// Profil WhatsApp Business d'un numéro, lu et modifié chez Meta avec le jeton
// propre au client obtenu à l'Embedded Signup (jeton-compte.ts : utilisateur
// système d'intégration, gardé chiffré). Sans lui, repli sur le jeton système
// d'AkilAI, qui ne fait que lire le profil d'un compte client : la fiche
// explique alors comment donner l'autorisation (reconnecter le numéro) ou
// modifier depuis l'application WhatsApp Business. Jamais de jeton renvoyé au
// navigateur ni journalisé.
// - GET/POST /{phone_number_id}/whatsapp_business_profile ;
// - photo : Resumable Upload sur l'app WhatsApp (POST /{app}/uploads puis
//   POST /upload:… avec « Authorization: OAuth … ») → profile_picture_handle ;
// - nom d'affichage : champs du numéro (verified_name, name_status…) ;
// - vérification de l'entreprise : business_verification_status du WABA.
// Numéro en coexistence : l'application WhatsApp Business peut aussi
// modifier le profil, la dernière modification l'emporte (relu à chaque
// ouverture de la fiche).
// ============================================================================

const GRAPH = "https://graph.facebook.com";
const CHAMPS_PROFIL = "about,address,description,email,profile_picture_url,websites,vertical";
const CHAMPS_NUMERO = ["verified_name", "name_status", "new_name_status", "new_display_name", "display_phone_number"];
const CHAMPS_WABA = ["business_verification_status", "name"];

export class ErreurProfil extends Error {
  constructor(message: string, readonly statutHttp = 502, readonly code: number | null = null) {
    super(message);
    this.name = "ErreurProfil";
  }
}

export type DepsProfil = { jeton?: string; appId?: string; fetch?: typeof fetch };

export function profilDisponible(deps: DepsProfil = {}) {
  return !!(deps.jeton ?? process.env.META_SYSTEM_USER_TOKEN);
}

function jetonDe(deps: DepsProfil) {
  const jeton = deps.jeton ?? process.env.META_SYSTEM_USER_TOKEN;
  if (!jeton) throw new ErreurProfil("La modification du profil WhatsApp n'est pas encore activée sur AkilAI.", 503);
  return jeton;
}

// Message lisible d'une erreur Graph (jamais le jeton).
function erreurGraph(statut: number, json: Record<string, unknown>): ErreurProfil {
  const e = (json.error ?? {}) as { message?: string; code?: number; error_user_msg?: string; error_user_title?: string };
  const detail = e.error_user_msg ?? e.message ?? `réponse ${statut}`;
  const message =
    e.code === 10 || e.code === 200 || e.code === 190
      ? "AkilAI n'a pas l'autorisation de modifier le profil de ce numéro chez Meta."
      : e.code === 131009 || e.code === 100
        ? `Meta a refusé une valeur du profil : ${detail}`.slice(0, 300)
        : `Meta a refusé la demande${e.code ? ` (code ${e.code})` : ""} : ${detail}`.slice(0, 300);
  return new ErreurProfil(message, 502, e.code ?? null);
}

async function graph(chemin: string, init: { methode?: "GET" | "POST"; champs?: string; corps?: unknown }, deps: DepsProfil) {
  const jeton = jetonDe(deps);
  const url = new URL(`${GRAPH}/${VERSION_GRAPH}/${chemin}`);
  if (init.champs) url.searchParams.set("fields", init.champs);
  const rep = await (deps.fetch ?? fetch)(url.toString(), {
    method: init.methode ?? "GET",
    headers: { Authorization: `Bearer ${jeton}`, ...(init.corps ? { "Content-Type": "application/json" } : {}) },
    body: init.corps ? JSON.stringify(init.corps) : undefined,
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const json = (await rep.json().catch(() => ({}))) as Record<string, unknown>;
  if (!rep.ok) throw erreurGraph(rep.status, json);
  return json;
}

// Lecture tolérante : un champ inconnu de cette version (code 100) est retiré.
async function lireChamps(chemin: string, champs: string[], deps: DepsProfil): Promise<Record<string, unknown> | null> {
  let liste = [...champs];
  for (let essai = 0; essai < 4 && liste.length; essai++) {
    try {
      return await graph(chemin, { champs: liste.join(",") }, deps);
    } catch (e) {
      const err = e as ErreurProfil;
      const inconnu = err.code === 100 ? liste.find((c) => err.message.includes(c)) : undefined;
      if (!inconnu) return null;
      liste = liste.filter((c) => c !== inconnu);
    }
  }
  return null;
}

export type CompteProfil = LigneJeton & {
  id: string;
  gestionnaire_id: string;
  numero_e164: string | null;
  phone_number_id: string;
  waba_id: string | null;
  mode: string | null;
};

// Messages quand Meta refuse la modification (droits absents ou retirés).
export function messageAutorisation(source: SourceJeton | null, etat: EtatJetonClient, coexistence: boolean): string {
  const ailleurs = coexistence
    ? "En attendant, vous pouvez modifier le profil depuis votre application WhatsApp Business (Paramètres → Outils professionnels → Profil)."
    : "En attendant, vous pouvez modifier le profil depuis le Gestionnaire WhatsApp de Meta.";
  if (source === "client") {
    return `Meta n'accorde pas à AkilAI le droit de modifier ce profil. Reconnectez le numéro (Paramètres → WhatsApp → « Renouveler l'autorisation Meta ») en acceptant toutes les autorisations demandées. ${ailleurs}`;
  }
  const debut =
    etat === "expire" || etat === "refuse"
      ? "L'autorisation donnée à AkilAI chez Meta pour ce numéro a expiré ou a été retirée."
      : "AkilAI n'a pas encore l'autorisation de modifier le profil de ce numéro chez Meta.";
  return `${debut} Pour la donner, reconnectez une fois le numéro : Paramètres → WhatsApp → « Renouveler l'autorisation Meta » (vos messages et votre assistant continuent de fonctionner). ${ailleurs}`;
}

const CODES_AUTORISATION = new Set([10, 200, 190]);

// Jeton à utiliser pour ce compte (celui fourni par les tests l'emporte).
function jetonPourCompte(c: CompteProfil, deps: DepsProfil): { deps: DepsProfil; source: SourceJeton | null; etat: EtatJetonClient } {
  const etat = etatJetonClient(c);
  if (deps.jeton) return { deps, source: "client", etat };
  const j = jetonGestionDepuisLigne(c);
  return { deps: j ? { ...deps, jeton: j.jeton } : deps, source: j?.source ?? null, etat };
}

// Refus d'autorisation : message expliqué ; jeton du client refusé (190) noté.
async function traduireRefus(supabase: SupabaseClient, c: CompteProfil, e: unknown, source: SourceJeton | null, etat: EtatJetonClient): Promise<never> {
  if (e instanceof ErreurProfil && e.code !== null && CODES_AUTORISATION.has(e.code)) {
    const coexistence = c.mode === "coexistence";
    if (source === "client" && e.code === 190) {
      await marquerJetonClientRefuse(supabase, c.id);
      throw new ErreurProfil(messageAutorisation("akilai", "refuse", coexistence), 403, e.code);
    }
    throw new ErreurProfil(messageAutorisation(source, etat, coexistence), 403, e.code);
  }
  throw e;
}

// Numéro WhatsApp du compte (jamais celui d'AkilAI), avec ses identifiants Meta.
export async function lireCompteProfil(supabase: SupabaseClient, gestionnaireId: string, compteId: string): Promise<CompteProfil> {
  const { data } = await supabase
    .from("channel_accounts")
    .select(`id, gestionnaire_id, numero_e164, phone_number_id, waba_id, mode, ${COLONNES_JETON}`)
    .eq("id", compteId)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("canal", "whatsapp")
    .eq("numero_interne", false)
    .neq("statut", "deconnecte")
    .maybeSingle();
  const c = data as CompteProfil | null;
  if (!c) throw new ErreurProfil("Numéro introuvable.", 404);
  if (!c.phone_number_id) throw new ErreurProfil("Ce numéro n'est pas encore relié à Meta : terminez sa connexion d'abord.", 409);
  return c;
}

export type VueProfilWhatsapp = {
  profil: ProfilWhatsapp;
  photoUrl: string | null;
  coexistence: boolean;
  nomAffichage: string | null;
  statutNom: string | null;
  nouveauNom: string | null;
  statutNouveauNom: string | null;
  verification: string | null;
  // Autorisation de gestion chez Meta : jeton du client valide → modifiable ;
  // sinon avis expliquant comment la donner (la lecture reste possible).
  modifiable: boolean;
  avisAutorisation: string | null;
  lu_le: string;
};

function profilDepuisMeta(d: Record<string, unknown>): { profil: ProfilWhatsapp; photoUrl: string | null } {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    profil: {
      about: s(d.about),
      address: s(d.address),
      description: s(d.description),
      email: s(d.email),
      websites: Array.isArray(d.websites) ? d.websites.filter((w): w is string => typeof w === "string").slice(0, 2) : [],
      vertical: s(d.vertical) === "UNDEFINED" ? "" : s(d.vertical),
    },
    photoUrl: typeof d.profile_picture_url === "string" && d.profile_picture_url.startsWith("https://") ? d.profile_picture_url : null,
  };
}

// Profil actuel chez Meta (une seule lecture, aucune copie en base : l'app
// WhatsApp Business peut le changer à tout moment en coexistence).
export async function lirePhotoProfil(phoneNumberId: string, deps: DepsProfil = {}): Promise<string | null> {
  const json = await graph(`${encodeURIComponent(phoneNumberId)}/whatsapp_business_profile`, { champs: "profile_picture_url" }, deps);
  const d = (Array.isArray(json.data) ? json.data[0] : json) as Record<string, unknown> | undefined;
  return profilDepuisMeta(d ?? {}).photoUrl;
}

export async function lireProfilWhatsapp(supabase: SupabaseClient, gestionnaireId: string, compteId: string, deps: DepsProfil = {}): Promise<VueProfilWhatsapp> {
  const c = await lireCompteProfil(supabase, gestionnaireId, compteId);
  const j = jetonPourCompte(c, deps);
  deps = j.deps;
  const id = encodeURIComponent(c.phone_number_id);
  const [json, numero, waba] = await Promise.all([
    graph(`${id}/whatsapp_business_profile`, { champs: CHAMPS_PROFIL }, deps),
    lireChamps(id, CHAMPS_NUMERO, deps),
    c.waba_id ? lireChamps(encodeURIComponent(c.waba_id), CHAMPS_WABA, deps) : Promise.resolve(null),
  ]);
  const d = (Array.isArray(json.data) ? json.data[0] : json) as Record<string, unknown> | undefined;
  const { profil, photoUrl } = profilDepuisMeta(d ?? {});
  const t = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    profil,
    photoUrl,
    coexistence: c.mode === "coexistence",
    nomAffichage: t(numero?.verified_name),
    statutNom: t(numero?.name_status),
    nouveauNom: t(numero?.new_display_name),
    statutNouveauNom: t(numero?.new_name_status),
    verification: t(waba?.business_verification_status),
    modifiable: j.source === "client",
    avisAutorisation: j.source === "client" ? null : messageAutorisation(j.source, j.etat, c.mode === "coexistence"),
    lu_le: new Date().toISOString(),
  };
}

// Photo envoyée par le navigateur (déjà réduite) : revérifiée puis
// normalisée en carré JPEG de 640 px.
export async function preparerPhotoProfil(base64: string): Promise<Buffer> {
  const brut = base64.replace(/^data:image\/(jpeg|png);base64,/, "");
  if (!/^[A-Za-z0-9+/=]+$/.test(brut)) throw new ErreurProfil("Photo illisible.", 400);
  const octets = Buffer.from(brut, "base64");
  if (octets.length === 0 || octets.length > PHOTO_PROFIL.octetsEnvoyesMax) throw new ErreurProfil("La photo est trop lourde.", 400);
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(octets).metadata();
  } catch {
    throw new ErreurProfil("Photo illisible.", 400);
  }
  if (meta.format !== "jpeg" && meta.format !== "png") throw new ErreurProfil("La photo doit être au format JPEG ou PNG.", 400);
  if (!meta.width || !meta.height || Math.min(meta.width, meta.height) < PHOTO_PROFIL.coteMin) {
    throw new ErreurProfil(`La photo doit mesurer au moins ${PHOTO_PROFIL.coteMin} × ${PHOTO_PROFIL.coteMin} pixels.`, 400);
  }
  const cote = Math.min(PHOTO_PROFIL.coteEnvoye, meta.width, meta.height);
  return sharp(octets).rotate().resize(cote, cote, { fit: "cover", position: "centre" }).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
}

// Resumable Upload sur l'app WhatsApp → handle de la photo.
export async function televerserPhoto(octets: Buffer, deps: DepsProfil = {}): Promise<string> {
  const jeton = jetonDe(deps);
  const appId = deps.appId ?? process.env.META_APP_ID ?? process.env.NEXT_PUBLIC_META_APP_ID;
  if (!appId) throw new ErreurProfil("La modification de la photo n'est pas encore activée sur AkilAI.", 503);
  const f = deps.fetch ?? fetch;
  const debut = new URL(`${GRAPH}/${VERSION_GRAPH}/${encodeURIComponent(appId)}/uploads`);
  debut.searchParams.set("file_name", "profil.jpg");
  debut.searchParams.set("file_length", String(octets.length));
  debut.searchParams.set("file_type", "image/jpeg");
  const rep1 = await f(debut.toString(), { method: "POST", headers: { Authorization: `Bearer ${jeton}` }, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  const j1 = (await rep1.json().catch(() => ({}))) as Record<string, unknown>;
  if (!rep1.ok || typeof j1.id !== "string" || !j1.id.startsWith("upload:")) throw erreurGraph(rep1.status, j1);
  const rep2 = await f(`${GRAPH}/${VERSION_GRAPH}/${j1.id}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${jeton}`, file_offset: "0", "Content-Type": "application/octet-stream" },
    body: new Uint8Array(octets),
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  const j2 = (await rep2.json().catch(() => ({}))) as Record<string, unknown>;
  if (!rep2.ok || typeof j2.h !== "string") throw erreurGraph(rep2.status, j2);
  return j2.h;
}

// Enregistre le profil chez Meta (et la photo si fournie).
export async function modifierProfilWhatsapp(
  supabase: SupabaseClient,
  gestionnaireId: string,
  compteId: string,
  corps: Record<string, unknown>,
  deps: DepsProfil = {}
): Promise<{ photo: boolean }> {
  const v = validerProfilWhatsapp(corps);
  if (!v.ok) throw new ErreurProfil(v.erreur, 400);
  const c = await lireCompteProfil(supabase, gestionnaireId, compteId);
  const j = jetonPourCompte(c, deps);
  const photo = typeof corps.photo === "string" && corps.photo ? await preparerPhotoProfil(corps.photo) : null;
  const p = v.profil;
  let handle: string | null = null;
  try {
    if (photo) handle = await televerserPhoto(photo, j.deps);
    await graph(
      `${encodeURIComponent(c.phone_number_id)}/whatsapp_business_profile`,
      {
        methode: "POST",
        corps: {
          messaging_product: "whatsapp",
          about: p.about,
          address: p.address,
          description: p.description,
          email: p.email,
          websites: p.websites,
          vertical: p.vertical,
          ...(handle ? { profile_picture_handle: handle } : {}),
        },
      },
      j.deps
    );
  } catch (e) {
    await traduireRefus(supabase, c, e, j.source, j.etat);
  }
  // Photo changée : l'avatar affiché dans AkilAI sera relu.
  if (handle) await supabase.from("channel_accounts").update({ avatar_maj_le: null }).eq("id", c.id).eq("gestionnaire_id", gestionnaireId);
  console.info("[whatsapp] Profil modifié", { compte: c.id, photo: !!handle });
  return { photo: !!handle };
}
