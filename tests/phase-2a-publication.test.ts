import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { BaseMemoire } from "./base-memoire";
import { planDeclinaison, zoneSure } from "@/lib/publication/recadrage";
import { declinerTousLesFormats } from "@/lib/publication/declinaison";
import { lireInfosVideo, typeReel } from "@/lib/publication/video";
import {
  AVERTISSEMENT_YOUTUBE_SHORT_IMPOSE,
  AVERTISSEMENT_YOUTUBE_VIDEO_CLASSIQUE,
  avertissementFormatYoutube,
  formatYoutubeEffectif,
  verifierVersion,
  type VersionAVerifier,
} from "@/lib/publication/regles";
import type { MediaPublication } from "@/lib/canaux/publication/types";
import {
  annulerPublication,
  changerDate,
  confirmerPublication,
  demanderValidation,
  enregistrerPublication,
  refuserPublication,
  validerPublication,
  ErreurPublication,
} from "@/lib/publication/publications";
import { traiterPublications, DELAIS_NOUVELLES_TENTATIVES_MIN } from "@/lib/publication/planificateur";
import { MESSAGE_ENVOI_YOUTUBE_EN_COURS, MESSAGE_YOUTUBE_ENVOYEE } from "@/lib/publication/verrou-youtube";
import { connecteurSimulation, DOMAINE_SIMULATION } from "@/lib/canaux/publication/simulation";
import { connecteurPublication } from "@/lib/canaux/publication";
import { liensVisibles, lienActif } from "@/lib/dashboard/navigation";

// ============================================================================
// Phase 2a : module de publication. Déclinaison des formats, lecture des
// vidéos, règles par réseau, circuit de validation, planificateur (échéance,
// nouvelles tentatives, échec), simulation (réservée aux comptes admin et de
// test), module inactif masqué. Base en mémoire : le vrai code serveur tourne
// de bout en bout ; seule l'attente de la simulation est raccourcie.
// ============================================================================

const ADMIN = "11111111-1111-4111-8111-111111111111";
const CLIENT = "22222222-2222-4222-8222-222222222222";
const DEPART = new Date("2026-12-15T10:00:00Z");

// ---------------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------------

function boite(type: string, contenu: Buffer) {
  const entete = Buffer.alloc(8);
  entete.writeUInt32BE(8 + contenu.length, 0);
  entete.write(type, 4, "latin1");
  return Buffer.concat([entete, contenu]);
}

function mp4({ largeur, hauteur, duree, echelle = 1000, rotation = false }: { largeur: number; hauteur: number; duree: number; echelle?: number; rotation?: boolean }) {
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(echelle, 12);
  mvhd.writeUInt32BE(Math.round(duree * echelle), 16);
  const tkhd = Buffer.alloc(84);
  // Matrice identité ou rotation de 90° (a = 0, b = 1, c = -1, d = 0).
  tkhd.writeInt32BE(rotation ? 0 : 65536, 40);
  tkhd.writeInt32BE(rotation ? 65536 : 0, 44);
  tkhd.writeInt32BE(rotation ? -65536 : 0, 52);
  tkhd.writeInt32BE(rotation ? 0 : 65536, 56);
  tkhd.writeUInt32BE(largeur * 65536, 76);
  tkhd.writeUInt32BE(hauteur * 65536, 80);
  const ftyp = boite("ftyp", Buffer.from("isom\0\0\0\0isomiso2mp41", "latin1"));
  const moov = boite("moov", Buffer.concat([boite("mvhd", mvhd), boite("trak", boite("tkhd", tkhd))]));
  return Buffer.concat([ftyp, boite("mdat", Buffer.alloc(32)), moov]);
}

function image(id: string, extra: Partial<MediaPublication> = {}): MediaPublication {
  return { id, type: "image", typeMime: "image/jpeg", tailleOctets: 500_000, largeur: 3000, hauteur: 2000, dureeSecondes: null, formats: ["4:5", "1:1", "9:16", "1.91:1"], ...extra };
}
function video(id: string, duree: number, largeur = 1080, hauteur = 1920): MediaPublication {
  return { id, type: "video", typeMime: "video/mp4", tailleOctets: 10_000_000, largeur, hauteur, dureeSecondes: duree, formats: [] };
}
const carte = (...m: MediaPublication[]) => new Map(m.map((x) => [x.id, x]));
const v = (x: Partial<VersionAVerifier> & Pick<VersionAVerifier, "reseau" | "format">): VersionAVerifier => ({ texte: "Bonjour", hashtags: [], medias: [], options: {}, ...x });

const IMG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function creerBase(options: { admin?: boolean; compteTest?: boolean; simulation?: boolean; modules?: string[]; validation?: boolean; gestionnaire?: string } = {}) {
  const g = options.gestionnaire ?? ADMIN;
  const base = new BaseMemoire({ publication_versions: [{ colonnes: ["publication_id", "reseau"] }] });
  base.inserer("profils", { id: g, nom: "Entreprise test", est_admin: options.admin ?? true, compte_test: options.compteTest ?? false });
  base.inserer("parametres_compte", {
    gestionnaire_id: g,
    fuseau_horaire: "Europe/Paris",
    modules_actifs: options.modules ?? ["publication"],
    validation_publication: options.validation ?? true,
    publication_simulation: options.simulation ?? true,
  });
  base.inserer("medias_publication", {
    id: IMG,
    gestionnaire_id: g,
    type: "image",
    statut: "pret",
    chemin: `${g}/originaux/${IMG}.jpg`,
    type_mime: "image/jpeg",
    taille_octets: 400_000,
    largeur: 3000,
    hauteur: 2000,
    duree_secondes: null,
    formats: {
      "4:5": { chemin: "x", largeur: 1080, hauteur: 1350, mode: "fond_flou" },
      "1:1": { chemin: "x", largeur: 1080, hauteur: 1080, mode: "fond_flou" },
      "9:16": { chemin: "x", largeur: 1080, hauteur: 1920, mode: "fond_flou" },
      "1.91:1": { chemin: "x", largeur: 1200, hauteur: 628, mode: "recadrage" },
    },
    etiquettes: ["produit"],
    origine: "importe",
  });
  base.inserer("medias_publication", {
    id: VID,
    gestionnaire_id: g,
    type: "video",
    statut: "pret",
    chemin: `${g}/originaux/${VID}.mp4`,
    type_mime: "video/mp4",
    taille_octets: 9_000_000,
    largeur: 1080,
    hauteur: 1920,
    duree_secondes: 20,
    formats: {},
    etiquettes: [],
    origine: "importe",
  });
  return { base, supabase: base.client(), g };
}

// Publication pour Facebook, Instagram et TikTok, demain 11:00 à Paris.
function corpsTroisReseaux(extra: Record<string, unknown> = {}) {
  return {
    titre: "Promo de Noël",
    texteCommun: "Nos coffrets de Noël sont arrivés !",
    theme: "promotion",
    date: "2026-12-16",
    heure: "11:00",
    versions: [
      { reseau: "facebook", format: "post", texte: "Nos coffrets de Noël sont arrivés !", hashtags: ["noel"], medias: [{ media_id: IMG, format: "4:5" }] },
      { reseau: "instagram", format: "post", texte: "Coffrets de Noël 🎁", hashtags: ["#noel", "cadeaux"], medias: [{ media_id: IMG, format: "4:5" }] },
      { reseau: "tiktok", format: "video", texte: "Nos coffrets", medias: [{ media_id: VID, format: "original" }], options: { confidentialite: "PUBLIC_TO_EVERYONE" } },
    ],
    ...extra,
  };
}

const horloge = (d: Date) => ({ maintenant: () => d });

// ---------------------------------------------------------------------------
// Déclinaison des formats
// ---------------------------------------------------------------------------

describe("Déclinaison des photos", () => {
  it("recadrage centré quand la perte est faible", () => {
    const plan = planDeclinaison(3000, 2000, "1.91:1");
    expect(plan.mode).toBe("recadrage");
    if (plan.mode !== "recadrage") return;
    // 3000 × 628 / 1200 = 1570 px de haut, centré.
    expect(plan.extraction.width).toBe(3000);
    expect(plan.extraction.height).toBe(1570);
    expect(plan.extraction.top).toBe(215);
  });

  it("image entière dans la zone sûre sur fond flou quand le recadrage couperait trop", () => {
    const plan = planDeclinaison(3000, 2000, "9:16");
    expect(plan.mode).toBe("fond_flou");
    if (plan.mode !== "fond_flou") return;
    const zone = zoneSure("9:16");
    expect(zone).toEqual({ left: 0, top: 250, width: 1080, height: 1420 });
    expect(plan.image.top).toBeGreaterThanOrEqual(250);
    expect(plan.image.top + plan.image.height).toBeLessThanOrEqual(1920 - 250);
    expect(plan.image.width).toBe(1080);
    expect(plan.image.left).toBe(0);
  });

  it("portrait 4:5 déjà au bon format : recadrage sans perte", () => {
    const plan = planDeclinaison(1080, 1350, "4:5");
    expect(plan).toMatchObject({ mode: "recadrage", extraction: { left: 0, top: 0, width: 1080, height: 1350 } });
  });

  it("produit les quatre formats aux tailles du cahier des charges (JPEG)", async () => {
    const source = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: { r: 200, g: 120, b: 40 } } }).png().toBuffer();
    const r = await declinerTousLesFormats(source);
    expect(r).toMatchObject({ largeur: 1600, hauteur: 1200 });
    const tailles = Object.fromEntries(r.formats.map((f) => [f.format, [f.largeur, f.hauteur]]));
    expect(tailles).toEqual({ "4:5": [1080, 1350], "1:1": [1080, 1080], "9:16": [1080, 1920], "1.91:1": [1200, 628] });
    for (const f of r.formats) {
      const meta = await sharp(f.donnees).metadata();
      expect(meta.format).toBe("jpeg");
      expect([meta.width, meta.height]).toEqual([f.largeur, f.hauteur]);
    }
  });

  it("applique l'orientation EXIF avant de décliner", async () => {
    const source = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#336699" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const r = await declinerTousLesFormats(source);
    expect(r).toMatchObject({ largeur: 200, hauteur: 400 });
  });
});

describe("Vidéos : durée et dimensions", () => {
  it("lit la durée et la taille d'un MP4 (moov en fin de fichier)", () => {
    expect(lireInfosVideo(mp4({ largeur: 1080, hauteur: 1920, duree: 15.5 }))).toEqual({ largeur: 1080, hauteur: 1920, dureeSecondes: 15.5 });
  });
  it("tient compte de la rotation d'une vidéo filmée au téléphone", () => {
    expect(lireInfosVideo(mp4({ largeur: 1920, hauteur: 1080, duree: 8, rotation: true }))).toMatchObject({ largeur: 1080, hauteur: 1920 });
  });
  it("fichier illisible : rien d'inventé", () => {
    expect(lireInfosVideo(Buffer.from("pas une vidéo du tout"))).toEqual({ largeur: null, hauteur: null, dureeSecondes: null });
  });
  it("vérifie la signature réelle des fichiers", async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).png().toBuffer();
    expect(typeReel(png)).toBe("image/png");
    expect(typeReel(mp4({ largeur: 10, hauteur: 10, duree: 1 }))).toBe("video/mp4");
    expect(typeReel(Buffer.from("<html><body>pas une image</body></html>"))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Règles par réseau
// ---------------------------------------------------------------------------

describe("Validations par réseau", () => {
  const medias = carte(image(IMG), video(VID, 20));

  it("versions correctes : aucune erreur", () => {
    expect(verifierVersion(v({ reseau: "instagram", format: "post", medias: [{ media_id: IMG, format: "4:5" }] }), medias).erreurs).toEqual([]);
    expect(verifierVersion(v({ reseau: "facebook", format: "post" }), medias).erreurs).toEqual([]);
    expect(verifierVersion(v({ reseau: "linkedin", format: "post", medias: [{ media_id: IMG, format: "1.91:1" }] }), medias).erreurs).toEqual([]);
    expect(
      verifierVersion(v({ reseau: "youtube", format: "short", medias: [{ media_id: VID, format: "original" }], options: { titre: "Coffrets", pour_enfants: false } }), medias).erreurs
    ).toEqual([]);
  });

  it("Instagram : photo obligatoire, carrousel de 10 au plus, texte de 2 200 caractères", () => {
    expect(verifierVersion(v({ reseau: "instagram", format: "post" }), medias).erreurs[0]).toMatch(/^Instagram refusera cette publication : il faut une photo/);
    const onze = Array.from({ length: 11 }, () => ({ media_id: IMG, format: "4:5" as const }));
    expect(verifierVersion(v({ reseau: "instagram", format: "carrousel", medias: onze }), medias).erreurs.join(" ")).toMatch(/11 médias pour 10 au plus/);
    const long = verifierVersion(v({ reseau: "instagram", format: "post", texte: "a".repeat(2190), hashtags: ["noel", "cadeau"], medias: [{ media_id: IMG, format: "4:5" }] }), medias);
    expect(long.erreurs.join(" ")).toMatch(/texte trop long \(2205 caractères pour 2200 au plus, hashtags compris\)/);
  });

  it("Instagram : une photo PNG d'origine est refusée, le format décliné passe", () => {
    const png = carte(image(IMG, { typeMime: "image/png" }));
    expect(verifierVersion(v({ reseau: "instagram", format: "post", medias: [{ media_id: IMG, format: "original" }] }), png).erreurs.join(" ")).toMatch(/format de photo non accepté/);
    expect(verifierVersion(v({ reseau: "instagram", format: "post", medias: [{ media_id: IMG, format: "4:5" }] }), png).erreurs).toEqual([]);
  });

  it("durées des vidéos : Reel Facebook 90 s, vidéo TikTok 3 s minimum", () => {
    const longue = carte(video(VID, 120));
    expect(verifierVersion(v({ reseau: "facebook", format: "reel", medias: [{ media_id: VID, format: "original" }] }), longue).erreurs.join(" ")).toMatch(/vidéo trop longue \(2 min pour 1 min 30 s au plus\)/);
    const courte = carte(video(VID, 2));
    expect(
      verifierVersion(v({ reseau: "tiktok", format: "video", medias: [{ media_id: VID, format: "original" }], options: { confidentialite: "SELF_ONLY" } }), courte).erreurs.join(" ")
    ).toMatch(/vidéo trop courte/);
  });

  it("YouTube classe lui-même Short ou vidéo : avertissement sous le sélecteur, rien n'est bloqué", () => {
    const options = { titre: "x", pour_enfants: false };
    const verticaleCourte = video(VID, 45, 1080, 1920);
    const carree = video(VID, 180, 1080, 1080);
    const verticaleLongue = video(VID, 200, 1080, 1920);
    const paysage = video(VID, 30, 1920, 1080);
    expect(formatYoutubeEffectif(verticaleCourte)).toBe("short");
    expect(formatYoutubeEffectif(carree)).toBe("short"); // carrée, 3 min pile
    expect(formatYoutubeEffectif(verticaleLongue)).toBe("video");
    expect(formatYoutubeEffectif(paysage)).toBe("video");
    expect(formatYoutubeEffectif({ largeur: null, hauteur: 1920, dureeSecondes: 30 })).toBeNull();
    // « Vidéo » choisie, fichier vertical ou carré de 3 min ou moins.
    expect(avertissementFormatYoutube("video", verticaleCourte)).toBe(AVERTISSEMENT_YOUTUBE_SHORT_IMPOSE);
    expect(avertissementFormatYoutube("video", carree)).toBe(AVERTISSEMENT_YOUTUBE_SHORT_IMPOSE);
    expect(avertissementFormatYoutube("video", paysage)).toBeNull();
    // « Short » choisi, fichier horizontal ou de plus de 3 min.
    expect(avertissementFormatYoutube("short", paysage)).toBe(AVERTISSEMENT_YOUTUBE_VIDEO_CLASSIQUE);
    expect(avertissementFormatYoutube("short", verticaleLongue)).toBe(AVERTISSEMENT_YOUTUBE_VIDEO_CLASSIQUE);
    expect(avertissementFormatYoutube("short", verticaleCourte)).toBeNull();
    // Informatif seulement : aucune erreur de proportions ni de durée.
    for (const [format, m] of [["video", verticaleCourte], ["short", paysage], ["short", verticaleLongue]] as const) {
      const r = verifierVersion(v({ reseau: "youtube", format, medias: [{ media_id: VID, format: "original" }], options }), carte(m));
      expect(r.erreurs).toEqual([]);
    }
  });

  it("TikTok : confidentialité obligatoire ; YouTube : titre et public visé obligatoires", () => {
    // Phase 2b : exigé en publication directe seulement (brouillon par défaut).
    expect(verifierVersion(v({ reseau: "tiktok", format: "video", medias: [{ media_id: VID, format: "original" }], options: { mode_tiktok: "direct" } }), medias).erreurs.join(" ")).toMatch(/TikTok l'exige/);
    expect(verifierVersion(v({ reseau: "tiktok", format: "video", medias: [{ media_id: VID, format: "original" }] }), medias).erreurs.join(" ")).not.toMatch(/TikTok l'exige/);
    const yt = verifierVersion(v({ reseau: "youtube", format: "video", medias: [{ media_id: VID, format: "original" }] }), medias).erreurs.join(" ");
    expect(yt).toMatch(/le titre est obligatoire/);
    expect(yt).toMatch(/conçue pour les enfants/);
    expect(
      verifierVersion(v({ reseau: "youtube", format: "video", texte: "<script>", medias: [{ media_id: VID, format: "original" }], options: { titre: "ok", pour_enfants: false } }), medias).erreurs.join(" ")
    ).toMatch(/« < » et « > » sont interdits/);
  });

  it("LinkedIn et Facebook : pas de photos et vidéo mélangées, texte obligatoire sans média", () => {
    expect(
      verifierVersion(v({ reseau: "linkedin", format: "post", medias: [{ media_id: IMG, format: "1.91:1" }, { media_id: VID, format: "original" }] }), medias).erreurs.join(" ")
    ).toMatch(/ne peuvent pas être mélangées/);
    expect(verifierVersion(v({ reseau: "facebook", format: "post", texte: "" }), medias).erreurs.join(" ")).toMatch(/doit avoir un texte/);
  });
});

// ---------------------------------------------------------------------------
// Module inactif
// ---------------------------------------------------------------------------

describe("Modules à la carte", () => {
  it("module inactif : liens masqués dans le menu", () => {
    expect(liensVisibles([]).some((l) => l.href.startsWith("/dashboard/publication"))).toBe(false);
    expect(liensVisibles(["publication"]).map((l) => l.href)).toContain("/dashboard/publication");
    expect(lienActif(liensVisibles(["publication"]), "/dashboard/publication/medias")).toBe("/dashboard/publication/medias");
    expect(lienActif(liensVisibles(["publication"]), "/dashboard/publication/1234")).toBe("/dashboard/publication");
  });

  it("module inactif : actions refusées côté serveur", async () => {
    const { supabase, g } = creerBase({ modules: [] });
    await expect(enregistrerPublication(supabase, { id: g }, corpsTroisReseaux(), horloge(DEPART))).rejects.toMatchObject({ statut: 403 });
  });
});

// ---------------------------------------------------------------------------
// Circuit de validation
// ---------------------------------------------------------------------------

describe("Circuit de validation", () => {
  it("brouillon → à valider → refus (commentaire obligatoire) → à valider → validé → planifié", async () => {
    const { base, supabase, g } = creerBase();
    const { id } = await enregistrerPublication(supabase, { id: g }, corpsTroisReseaux(), horloge(DEPART));
    const pub = () => base.table("publications").find((p) => p.id === id)!;
    expect(pub()).toMatchObject({ statut: "brouillon", prevue_le: "2026-12-16T10:00:00.000Z", fuseau_horaire: "Europe/Paris" });
    expect(base.table("publication_versions").find((x) => x.reseau === "instagram")!.hashtags).toEqual(["noel", "cadeaux"]);

    await demanderValidation(supabase, { id: g }, id, horloge(DEPART));
    expect(pub().statut).toBe("a_valider");
    expect(base.table("notifications").map((n) => n.type)).toContain("publication_a_valider");

    await expect(refuserPublication(supabase, { id: g }, id, "  ", horloge(DEPART))).rejects.toThrow(/Expliquez/);
    await refuserPublication(supabase, { id: g }, id, "Changer la photo", horloge(DEPART));
    expect(pub()).toMatchObject({ statut: "brouillon", refus_commentaire: "Changer la photo" });
    expect(base.table("notifications").map((n) => n.type)).toContain("publication_refusee");

    await demanderValidation(supabase, { id: g }, id, horloge(DEPART));
    await validerPublication(supabase, { id: g }, id, "OK pour moi", horloge(DEPART));
    expect(pub()).toMatchObject({ statut: "planifie", validee_par: g });
    for (const ver of base.table("publication_versions")) expect(ver).toMatchObject({ statut: "planifie", prochain_essai_le: "2026-12-16T10:00:00.000Z", tentatives: 0 });

    const historique = base.table("publication_validations").map((h) => [h.action, h.commentaire]);
    expect(historique).toEqual([
      ["demande", null],
      ["refus", "Changer la photo"],
      ["demande", null],
      ["validation", "OK pour moi"],
    ]);
    expect(base.table("notifications").map((n) => n.type)).toContain("publication_validee");
  });

  it("refuse d'envoyer à valider une publication qu'un réseau refusera", async () => {
    const { supabase, g } = creerBase();
    const corps = corpsTroisReseaux();
    // Publication directe sans confidentialité choisie (règle d'interface TikTok).
    (corps.versions[2] as Record<string, unknown>).options = { mode_tiktok: "direct" };
    const { id } = await enregistrerPublication(supabase, { id: g }, corps, horloge(DEPART));
    const e = await demanderValidation(supabase, { id: g }, id, horloge(DEPART)).catch((x) => x);
    expect(e).toBeInstanceOf(ErreurPublication);
    expect(e.message).toMatch(/^TikTok refusera cette publication/);
  });

  it("date passée : refusée", async () => {
    const { supabase, g } = creerBase();
    const { id } = await enregistrerPublication(supabase, { id: g }, corpsTroisReseaux({ date: "2026-12-14" }), horloge(DEPART));
    await expect(demanderValidation(supabase, { id: g }, id, horloge(DEPART))).rejects.toThrow(/date de publication est passée/);
  });

  it("validation désactivée pour le compte : planification directe", async () => {
    const { base, supabase, g } = creerBase({ validation: false });
    const { id } = await enregistrerPublication(supabase, { id: g }, corpsTroisReseaux(), horloge(DEPART));
    const r = await demanderValidation(supabase, { id: g }, id, horloge(DEPART));
    expect(r.statut).toBe("planifie");
    expect(base.table("publication_validations").map((h) => h.action)).toEqual(["planification"]);
  });

  it("modifier une publication validée la repasse en brouillon ; changer sa date demande confirmation", async () => {
    const { base, supabase, g } = creerBase();
    const { id } = await enregistrerPublication(supabase, { id: g }, corpsTroisReseaux(), horloge(DEPART));
    await demanderValidation(supabase, { id: g }, id, horloge(DEPART));
    await validerPublication(supabase, { id: g }, id, null, horloge(DEPART));

    const e = await changerDate(supabase, { id: g }, { id, date: "2026-12-17", heure: "09:30" }, horloge(DEPART)).catch((x) => x);
    expect(e).toMatchObject({ statut: 409, details: { confirmation: true } });
    await changerDate(supabase, { id: g }, { id, date: "2026-12-17", heure: "09:30", confirme: true }, horloge(DEPART));
    const pub = base.table("publications").find((p) => p.id === id)!;
    expect(pub).toMatchObject({ statut: "planifie", prevue_le: "2026-12-17T08:30:00.000Z" });
    expect(base.table("publication_versions").every((x) => x.prochain_essai_le === "2026-12-17T08:30:00.000Z")).toBe(true);

    await enregistrerPublication(supabase, { id: g }, { ...corpsTroisReseaux(), id }, horloge(DEPART));
    expect(base.table("publications").find((p) => p.id === id)!.statut).toBe("brouillon");
    expect(base.table("publication_versions").every((x) => x.statut === "brouillon")).toBe(true);
    expect(base.table("publication_validations").map((h) => h.action)).toEqual(["demande", "validation", "changement_date", "retour_brouillon"]);
  });
});

// ---------------------------------------------------------------------------
// Planificateur et simulation
// ---------------------------------------------------------------------------

async function planifiee(options: Parameters<typeof creerBase>[0] = {}, corps = corpsTroisReseaux()) {
  const ctx = creerBase(options);
  const { id } = await enregistrerPublication(ctx.supabase, { id: ctx.g }, corps, horloge(DEPART));
  await demanderValidation(ctx.supabase, { id: ctx.g }, id, horloge(DEPART));
  await validerPublication(ctx.supabase, { id: ctx.g }, id, null, horloge(DEPART));
  return { ...ctx, id };
}

describe("Planificateur", () => {
  it("rien avant l'échéance ; à l'heure : Facebook et Instagram publiés (simulation), TikTok en attente de confirmation", async () => {
    const { base, supabase, g, id } = await planifiee();
    const notifierEquipe = vi.fn(async () => ({ envoyes: 1, raison: null }));
    const deps = { attenteSimulationMs: 0, notifierEquipe };

    const avant = await traiterPublications(supabase, { ...deps, maintenant: () => new Date("2026-12-16T09:59:00Z") });
    expect(avant.publiees).toBe(0);

    const bilan = await traiterPublications(supabase, { ...deps, maintenant: () => new Date("2026-12-16T10:00:30Z") });
    expect(bilan).toMatchObject({ publiees: 2, a_confirmer: 1, echecs: 0 });
    const version = (r: string) => base.table("publication_versions").find((x) => x.reseau === r)!;
    expect(version("facebook")).toMatchObject({ statut: "publie", simulation: true });
    expect(String(version("instagram").lien_publie)).toMatch(new RegExp(`^${DOMAINE_SIMULATION}/instagram/sim_instagram_`));
    expect(version("tiktok").statut).toBe("attente_confirmation");
    expect(version("tiktok").lien_publie ?? null).toBeNull();
    expect(base.table("publications").find((p) => p.id === id)!.statut).toBe("attente_confirmation");
    expect(base.table("notifications").map((n) => n.type)).toContain("publication_a_confirmer");
    expect(notifierEquipe).toHaveBeenCalledWith(supabase, expect.objectContaining({ gestionnaireId: g, reseau: "TikTok", titre: "Promo de Noël" }));
    expect(base.table("publication_statistiques")).toHaveLength(2);

    // Rien à refaire au passage suivant.
    expect((await traiterPublications(supabase, { ...deps, maintenant: () => new Date("2026-12-16T10:01:30Z") })).publiees).toBe(0);

    await confirmerPublication(supabase, { id: g }, version("tiktok").id, horloge(new Date("2026-12-16T10:05:00Z")));
    expect(version("tiktok")).toMatchObject({ statut: "publie" });
    expect(base.table("publications").find((p) => p.id === id)!.statut).toBe("publie");
    expect(base.table("notifications").map((n) => n.type)).toContain("publication_publiee");
  });

  it("échec simulé : 3 nouvelles tentatives espacées, puis « échec » avec la raison et une notification", async () => {
    const corps = corpsTroisReseaux();
    (corps as { versions: unknown[] }).versions = [{ ...corps.versions[0], simulation_echec: true }];
    const { base, supabase, id } = await planifiee({}, corps);
    const version = () => base.table("publication_versions")[0];
    let t = new Date("2026-12-16T10:00:00Z").getTime();
    const passage = () => traiterPublications(supabase, { attenteSimulationMs: 0, maintenant: () => new Date(t) });

    await passage();
    expect(version()).toMatchObject({ statut: "planifie", tentatives: 1, code_erreur: "echec_simule" });
    for (const [i, delai] of DELAIS_NOUVELLES_TENTATIVES_MIN.entries()) {
      // Avant le délai : rien.
      t += delai * 60_000 - 1000;
      await passage();
      expect(version().tentatives).toBe(i + 1);
      t += 1000;
      await passage();
    }
    expect(version()).toMatchObject({ statut: "echec", tentatives: 4 });
    expect(String(version().erreur)).toMatch(/Échec simulé : Facebook n'a pas répondu/);
    expect(base.table("publications").find((p) => p.id === id)!.statut).toBe("echec");
    const notif = base.table("notifications").find((n) => n.type === "publication_echec")!;
    expect(notif.titre).toBe("Échec de publication sur Facebook");
  });

  it("version restée « en cours » plus de 10 min : échec, jamais republiée", async () => {
    const { base, supabase } = await planifiee();
    const ver = base.table("publication_versions")[0];
    Object.assign(ver, { statut: "en_cours", reserve_le: "2026-12-16T10:00:00Z" });
    const bilan = await traiterPublications(supabase, { attenteSimulationMs: 0, maintenant: () => new Date("2026-12-16T10:11:00Z") });
    expect(bilan.interrompues).toBe(1);
    expect(ver).toMatchObject({ statut: "echec", code_erreur: "interrompue" });
  });

  it("annulée avant l'heure : rien n'est publié", async () => {
    const { base, supabase, g, id } = await planifiee();
    await annulerPublication(supabase, { id: g }, id, horloge(DEPART));
    const bilan = await traiterPublications(supabase, { attenteSimulationMs: 0, maintenant: () => new Date("2026-12-16T10:01:00Z") });
    expect(bilan.publiees).toBe(0);
    expect(base.table("publication_versions").every((x) => x.statut === "annule")).toBe(true);
  });
});

describe("Verrou YouTube : vidéo déjà envoyée", () => {
  // Publication planifiée dont le planificateur a commencé l'envoi anticipé :
  // une version devient YouTube, la publication passe « en cours ».
  async function avecEnvoiYoutube(identifiant: string | null) {
    const ctx = await planifiee();
    const ver = ctx.base.table("publication_versions")[0];
    Object.assign(ver, { reseau: "youtube", format: "video" });
    Object.assign(ctx.base.table("publications").find((p) => p.id === ctx.id)!, { statut: "en_cours" });
    ctx.base.inserer("envois_media", {
      version_id: ver.id,
      gestionnaire_id: ctx.g,
      media_id: "00000000-0000-4000-8000-0000000000aa",
      reseau: "youtube",
      statut: identifiant ? "pret" : "en_cours",
      taille_octets: 1000,
      identifiant_externe: identifiant,
    });
    return ctx;
  }

  it("envoi terminé : annulation, changement de date et modification refusés, lien YouTube Studio", async () => {
    const { supabase, g, id, base } = await avecEnvoiYoutube("vid123");
    const annul = await annulerPublication(supabase, { id: g }, id, horloge(DEPART)).catch((x) => x);
    expect(annul.message).toBe(MESSAGE_YOUTUBE_ENVOYEE);
    expect(annul.statut).toBe(409);
    expect(annul.details).toEqual({ youtube_studio: "https://studio.youtube.com/video/vid123/edit" });
    const date = await changerDate(supabase, { id: g }, { id, date: "2026-12-17", heure: "09:30", confirme: true }, horloge(DEPART)).catch((x) => x);
    expect(date.message).toBe(MESSAGE_YOUTUBE_ENVOYEE);
    const modif = await enregistrerPublication(supabase, { id: g }, { ...corpsTroisReseaux(), id }, horloge(DEPART)).catch((x) => x);
    expect(modif.message).toBe(MESSAGE_YOUTUBE_ENVOYEE);
    // Rien n'a bougé.
    expect(base.table("publications").find((p) => p.id === id)!.statut).toBe("en_cours");
    expect(base.table("envois_media")).toHaveLength(1);
  });

  it("envoi commencé mais vidéo pas encore chez YouTube : annulation libre, envoi oublié", async () => {
    const { supabase, g, id, base } = await avecEnvoiYoutube(null);
    await annulerPublication(supabase, { id: g }, id, horloge(DEPART));
    expect(base.table("publications").find((p) => p.id === id)!.statut).toBe("annule");
    expect(base.table("publication_versions").every((x) => x.statut === "annule")).toBe(true);
    expect(base.table("envois_media")).toHaveLength(0);
  });

  it("envoi en train de se faire (version réservée par le planificateur) : réessayer dans une minute", async () => {
    const { supabase, g, id, base } = await avecEnvoiYoutube(null);
    Object.assign(base.table("publication_versions")[0], { statut: "en_cours" });
    const e = await annulerPublication(supabase, { id: g }, id, horloge(DEPART)).catch((x) => x);
    expect(e.message).toBe(MESSAGE_ENVOI_YOUTUBE_EN_COURS);
  });
});

describe("Simulation réservée aux comptes admin et de test", () => {
  it("compte client avec la simulation demandée : planification refusée (connecteur pas encore disponible)", async () => {
    const { supabase, g } = creerBase({ admin: false, compteTest: false, simulation: true, gestionnaire: CLIENT });
    const { id } = await enregistrerPublication(supabase, { id: g }, corpsTroisReseaux(), horloge(DEPART));
    await expect(demanderValidation(supabase, { id: g }, id, horloge(DEPART))).rejects.toThrow(/n'est pas encore disponible/);
  });

  it("compte de test : simulation utilisée ; client : même une version planifiée de force échoue proprement", async () => {
    const test = await planifiee({ admin: false, compteTest: true, gestionnaire: CLIENT });
    await traiterPublications(test.supabase, { attenteSimulationMs: 0, notifierEquipe: async () => ({ envoyes: 0, raison: "desactive" as const }), maintenant: () => new Date("2026-12-16T10:01:00Z") });
    expect(test.base.table("publication_versions").find((x) => x.reseau === "facebook")!.statut).toBe("publie");

    // Le backoffice retire le compte de test : la simulation s'arrête.
    const client = await planifiee({ admin: false, compteTest: true, gestionnaire: CLIENT });
    client.base.table("profils")[0].compte_test = false;
    await traiterPublications(client.supabase, { attenteSimulationMs: 0, maintenant: () => new Date("2026-12-16T10:01:00Z") });
    const fb = client.base.table("publication_versions").find((x) => x.reseau === "facebook")!;
    expect(fb).toMatchObject({ statut: "echec", code_erreur: "connecteur_indisponible" });
    expect(fb.simulation ?? false).toBe(false);
  });

  it("le connecteur de simulation applique les vraies règles de format", async () => {
    const c = connecteurSimulation("instagram", { attenteMs: 0 });
    const r = await c.publier(
      { id: "v", publicationId: "p", gestionnaireId: ADMIN, reseau: "instagram", format: "post", channelAccountId: null, texte: "x", hashtags: [], medias: [], options: {} },
      []
    );
    expect(r).toMatchObject({ ok: false, code: "format_refuse", definitif: true });
    expect(connecteurPublication("youtube", { simulation: false }).simulation).toBe(false);
  });
});
