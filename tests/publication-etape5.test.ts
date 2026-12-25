import { describe, expect, it } from "vitest";
import { BaseMemoire } from "./base-memoire";
import {
  changerDate,
  demanderValidation,
  enregistrerPublication,
  publierMaintenant,
  validerPublication,
} from "@/lib/publication/publications";
import { traiterPublications } from "@/lib/publication/planificateur";
import {
  actionPourErreur,
  controlesVersion,
  droitsBarre,
  LIBELLE_STATUT_PUBLICATION,
  MESSAGE_DEJA_PUBLIEE,
  MESSAGE_EN_COURS,
  MESSAGE_TIKTOK_EN_ATTENTE,
  refusDeplacement,
} from "@/lib/publication/interface-commun";
import { MESSAGE_YOUTUBE_ENVOYEE } from "@/lib/publication/verrou-youtube";
import type { MediaPublication } from "@/lib/canaux/publication/types";

// ============================================================================
// Refonte, étape 5 : Publications. Règles d'affichage partagées (libellés,
// refus de glisser-déposer expliqués, action à faire après une erreur,
// contrôles par réseau, boutons de la barre d'action) et « Publier
// maintenant » de bout en bout sur la base en mémoire.
// ============================================================================

const G = "11111111-1111-4111-8111-111111111111";
const IMG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DEPART = new Date("2026-12-15T10:00:00Z");
const horloge = (d: Date) => ({ maintenant: () => d });

function creerBase(validation: boolean) {
  const base = new BaseMemoire({
    publication_versions: [{ colonnes: ["publication_id", "reseau"] }],
  });
  base.inserer("profils", {
    id: G,
    nom: "Entreprise test",
    est_admin: true,
    compte_test: false,
  });
  base.inserer("parametres_compte", {
    gestionnaire_id: G,
    fuseau_horaire: "Europe/Paris",
    modules_actifs: ["publication"],
    validation_publication: validation,
    publication_simulation: true,
  });
  base.inserer("medias_publication", {
    id: IMG,
    gestionnaire_id: G,
    type: "image",
    statut: "pret",
    chemin: `${G}/originaux/${IMG}.jpg`,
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
    etiquettes: [],
    origine: "importe",
  });
  return { base, supabase: base.client() };
}

const corps = (extra: Record<string, unknown> = {}) => ({
  titre: "Nouveauté",
  texteCommun: "Notre nouvelle carte est arrivée.",
  theme: "nouveauté",
  date: "2026-12-20",
  heure: "11:00",
  versions: [
    {
      reseau: "facebook",
      format: "post",
      texte: "Notre nouvelle carte est arrivée.",
      medias: [{ media_id: IMG, format: "4:5" }],
    },
    {
      reseau: "linkedin",
      format: "post",
      texte: "Notre nouvelle carte est arrivée.",
      medias: [{ media_id: IMG, format: "1.91:1" }],
    },
  ],
  ...extra,
});

describe("Libellés et refus de déplacement", () => {
  it("statuts au féminin dans le calendrier", () => {
    expect(LIBELLE_STATUT_PUBLICATION.planifie).toBe("Programmée");
    expect(LIBELLE_STATUT_PUBLICATION.publie).toBe("Publiée");
    expect(LIBELLE_STATUT_PUBLICATION.en_cours).toBe("En cours");
  });

  it("brouillon, à valider, programmée et échec se déplacent ; les autres sont expliqués", () => {
    for (const s of ["brouillon", "a_valider", "planifie", "echec"] as const)
      expect(refusDeplacement({ statut: s })).toBeNull();
    expect(refusDeplacement({ statut: "attente_confirmation" })).toBe(
      MESSAGE_TIKTOK_EN_ATTENTE,
    );
    expect(refusDeplacement({ statut: "en_cours" })).toBe(MESSAGE_EN_COURS);
    expect(
      refusDeplacement({ statut: "en_cours", reprenable: true }),
    ).toBeNull();
    expect(refusDeplacement({ statut: "publie" })).toBe(MESSAGE_DEJA_PUBLIEE);
    expect(refusDeplacement({ statut: "planifie", youtubeEnvoyee: true })).toBe(
      MESSAGE_YOUTUBE_ENVOYEE,
    );
  });

  it("le serveur renvoie le même message clair (en attente dans TikTok)", async () => {
    const { base, supabase } = creerBase(true);
    const { id } = await enregistrerPublication(
      supabase,
      { id: G },
      corps(),
      horloge(DEPART),
    );
    Object.assign(base.table("publications").find((p) => p.id === id)!, {
      statut: "attente_confirmation",
    });
    const e = await changerDate(
      supabase,
      { id: G },
      { id, date: "2026-12-21", heure: "10:00" },
      horloge(DEPART),
    ).catch((x) => x);
    expect(e).toMatchObject({
      statut: 409,
      message: MESSAGE_TIKTOK_EN_ATTENTE,
    });
  });

  it("un brouillon sans date reçoit la date du jour où il est déposé", async () => {
    const { base, supabase } = creerBase(true);
    const { id } = await enregistrerPublication(
      supabase,
      { id: G },
      corps({ date: null }),
      horloge(DEPART),
    );
    await changerDate(
      supabase,
      { id: G },
      { id, date: "2026-12-18", heure: "10:00" },
      horloge(DEPART),
    );
    expect(base.table("publications").find((p) => p.id === id)!.prevue_le).toBe(
      "2026-12-18T09:00:00.000Z",
    );
  });
});

describe("Erreurs expliquées avec l'action à faire", () => {
  it("compte à reconnecter → lien vers les Paramètres", () => {
    expect(
      actionPourErreur(
        "linkedin",
        "L'accès à ce compte n'est plus valable : reconnectez-le dans les Paramètres.",
      ),
    ).toEqual({
      libelle: "Reconnecter LinkedIn",
      href: "/dashboard/parametres#publication",
    });
    expect(actionPourErreur("tiktok", "Erreur", "a_reconnecter")?.libelle).toBe(
      "Reconnecter TikTok",
    );
  });
  it("vidéo trop longue, texte trop long, nouvel essai automatique", () => {
    expect(
      actionPourErreur(
        "tiktok",
        "vidéo trop longue (5 min pour 3 min au plus).",
      )?.libelle,
    ).toBe("Choisir une autre vidéo pour TikTok");
    expect(
      actionPourErreur(
        "instagram",
        "Texte trop long : 2 300 caractères pour 2 200 au plus.",
      )?.libelle,
    ).toBe("Raccourcir le texte Instagram");
    expect(
      actionPourErreur(
        "youtube",
        "YouTube ne répond pas pour le moment : nouvel essai automatique.",
      )?.libelle,
    ).toMatch(/Rien à faire/);
    expect(actionPourErreur("facebook", null)).toBeNull();
  });
});

describe("Contrôles résumés par réseau", () => {
  const image = (id: string): MediaPublication => ({
    id,
    type: "image",
    typeMime: "image/jpeg",
    tailleOctets: 1,
    largeur: 1080,
    hauteur: 1350,
    dureeSecondes: null,
    formats: ["4:5"],
  });
  const video = (duree: number): MediaPublication => ({
    id: "v",
    type: "video",
    typeMime: "video/mp4",
    tailleOctets: 20 * 1024 * 1024,
    largeur: 1080,
    hauteur: 1920,
    dureeSecondes: duree,
    formats: [],
  });
  it("nombre d'images d'un carrousel", () => {
    const c = controlesVersion("instagram", "carrousel", [
      image("a"),
      image("b"),
    ]);
    expect(c[0]).toEqual({ libelle: "2/10 images", ok: true });
    expect(
      controlesVersion("instagram", "post", [image("a"), image("b")])[0],
    ).toEqual({ libelle: "2/1 média", ok: false });
  });
  it("durée d'une vidéo par rapport au maximum du format", () => {
    const trop = controlesVersion("facebook", "reel", [video(120)]);
    expect(trop.find((x) => x.libelle.includes("/"))?.ok).toBe(false);
    const ok = controlesVersion("facebook", "reel", [video(30)]);
    expect(ok.every((x) => x.ok)).toBe(true);
  });
  it("aucun média : signalé", () => {
    expect(controlesVersion("tiktok", "video", [])[0]).toEqual({
      libelle: "Vidéo à ajouter",
      ok: false,
    });
  });
});

describe("Barre d'action", () => {
  const base = { modifiable: true, modifie: false, dejaValidee: false };
  it("validation obligatoire : Envoyer à valider, pas de Publier maintenant pour un brouillon", () => {
    expect(
      droitsBarre({ ...base, statut: "brouillon", validationRequise: true }),
    ).toMatchObject({
      envoyerAValider: true,
      programmer: false,
      publierMaintenant: false,
    });
  });
  it("sans validation : Programmer et Publier maintenant", () => {
    expect(
      droitsBarre({ ...base, statut: "brouillon", validationRequise: false }),
    ).toMatchObject({
      envoyerAValider: false,
      programmer: true,
      publierMaintenant: true,
    });
  });
  it("programmée et validée : Publier maintenant ; à valider : Valider", () => {
    expect(
      droitsBarre({ ...base, statut: "planifie", validationRequise: true }),
    ).toMatchObject({ publierMaintenant: true, envoyerAValider: false });
    expect(
      droitsBarre({ ...base, statut: "a_valider", validationRequise: true }),
    ).toMatchObject({ valider: true, publierMaintenant: false });
    expect(
      droitsBarre({
        ...base,
        statut: "planifie",
        validationRequise: true,
        modifie: true,
      }).publierMaintenant,
    ).toBe(false);
  });
});

describe("Publier maintenant", () => {
  it("validation obligatoire : refusé pour un brouillon", async () => {
    const { supabase } = creerBase(true);
    const { id } = await enregistrerPublication(
      supabase,
      { id: G },
      corps(),
      horloge(DEPART),
    );
    await expect(
      publierMaintenant(supabase, { id: G }, id, horloge(DEPART)),
    ).rejects.toThrow(/doit d'abord être validée/);
  });

  it("sans validation : brouillon sans date vérifié, programmé à l'instant puis publié au passage suivant", async () => {
    const { base, supabase } = creerBase(false);
    const { id } = await enregistrerPublication(
      supabase,
      { id: G },
      corps({ date: null }),
      horloge(DEPART),
    );
    const r = await publierMaintenant(supabase, { id: G }, id, horloge(DEPART));
    expect(r.statut).toBe("planifie");
    expect(base.table("publications").find((p) => p.id === id)).toMatchObject({
      statut: "planifie",
      prevue_le: DEPART.toISOString(),
    });
    expect(
      base
        .table("publication_versions")
        .every(
          (v) =>
            v.statut === "planifie" &&
            v.prochain_essai_le === DEPART.toISOString(),
        ),
    ).toBe(true);
    expect(
      base.table("publication_validations").map((h) => h.commentaire),
    ).toContain("Publication immédiate demandée.");
    await traiterPublications(supabase, {
      maintenant: () => new Date(DEPART.getTime() + 60_000),
      attenteSimulationMs: 0,
    });
    expect(
      base.table("publication_versions").every((v) => v.statut === "publie"),
    ).toBe(true);
  });

  it("publication validée et programmée : l'heure est avancée à maintenant", async () => {
    const { base, supabase } = creerBase(true);
    const { id } = await enregistrerPublication(
      supabase,
      { id: G },
      corps(),
      horloge(DEPART),
    );
    await demanderValidation(supabase, { id: G }, id, horloge(DEPART));
    await validerPublication(supabase, { id: G }, id, null, horloge(DEPART));
    await publierMaintenant(supabase, { id: G }, id, horloge(DEPART));
    expect(base.table("publications").find((p) => p.id === id)!.prevue_le).toBe(
      DEPART.toISOString(),
    );
    expect(
      base
        .table("publication_versions")
        .every((v) => v.prochain_essai_le === DEPART.toISOString()),
    ).toBe(true);
    expect(
      base.table("publication_validations").map((h) => h.action),
    ).toContain("changement_date");
  });

  it("validation obligatoire : « Publier maintenant » envoyé à valider sans date, publié dès la validation", async () => {
    const { base, supabase } = creerBase(true);
    const { id } = await enregistrerPublication(
      supabase,
      { id: G },
      corps({ date: null }),
      horloge(DEPART),
    );
    // Sans le mode immédiat, la date reste exigée.
    await expect(
      demanderValidation(supabase, { id: G }, id, horloge(DEPART)),
    ).rejects.toThrow(/date et l'heure/);
    const r = await demanderValidation(supabase, { id: G }, id, horloge(DEPART), true);
    expect(r.statut).toBe("a_valider");
    expect(base.table("publications").find((p) => p.id === id)).toMatchObject({
      statut: "a_valider",
      prevue_le: null,
    });
    const VALIDATION = new Date(DEPART.getTime() + 3 * 3600_000);
    const v = await validerPublication(supabase, { id: G }, id, null, horloge(VALIDATION));
    expect(v).toMatchObject({ statut: "planifie", immediat: true });
    expect(base.table("publications").find((p) => p.id === id)!.prevue_le).toBe(
      VALIDATION.toISOString(),
    );
    expect(
      base
        .table("publication_versions")
        .every((x) => x.statut === "planifie" && x.prochain_essai_le === VALIDATION.toISOString()),
    ).toBe(true);
    await traiterPublications(supabase, {
      maintenant: () => new Date(VALIDATION.getTime() + 60_000),
      attenteSimulationMs: 0,
    });
    expect(
      base.table("publication_versions").every((x) => x.statut === "publie"),
    ).toBe(true);
  });

  it("sans validation : le mode immédiat de « Envoyer » publie tout de suite", async () => {
    const { base, supabase } = creerBase(false);
    const { id } = await enregistrerPublication(supabase, { id: G }, corps({ date: null }), horloge(DEPART));
    await demanderValidation(supabase, { id: G }, id, horloge(DEPART), true);
    expect(base.table("publications").find((p) => p.id === id)).toMatchObject({
      statut: "planifie",
      prevue_le: DEPART.toISOString(),
    });
  });

  it("à valider : il faut d'abord valider ; en attente dans TikTok : refus expliqué", async () => {
    const { base, supabase } = creerBase(true);
    const { id } = await enregistrerPublication(
      supabase,
      { id: G },
      corps(),
      horloge(DEPART),
    );
    await demanderValidation(supabase, { id: G }, id, horloge(DEPART));
    await expect(
      publierMaintenant(supabase, { id: G }, id, horloge(DEPART)),
    ).rejects.toThrow(/validez-la d'abord/);
    Object.assign(base.table("publications").find((p) => p.id === id)!, {
      statut: "attente_confirmation",
    });
    await expect(
      publierMaintenant(supabase, { id: G }, id, horloge(DEPART)),
    ).rejects.toThrow(MESSAGE_TIKTOK_EN_ATTENTE);
  });
});

describe("controlesVersion : texte seul", () => {
  it("une publication LinkedIn sans média reste valable", async () => {
    const { controlesVersion } =
      await import("@/lib/publication/interface-commun");
    const c = controlesVersion("linkedin", "post", []);
    expect(c[0].ok).toBe(true);
  });
});
