import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EN } from "@/lib/i18n/en";
import { AUTORISATIONS_YOUTUBE, fournisseurComptes } from "@/lib/publication/comptes/fournisseurs";
import { CAPACITES_PUBLICATION, CONFIDENTIALITES_YOUTUBE, FORMATS_IMAGE } from "@/lib/canaux/publication/capacites";
import { LIBELLE_STATUT_PUBLICATION, MESSAGE_ANNULEE, MESSAGE_DEJA_PUBLIEE, MESSAGE_EN_COURS } from "@/lib/publication/interface-commun";
import { AVERTISSEMENT_YOUTUBE_SHORT_IMPOSE, AVERTISSEMENT_YOUTUBE_VIDEO_CLASSIQUE } from "@/lib/publication/regles";
import { MESSAGE_ENVOI_YOUTUBE_EN_COURS, MESSAGE_YOUTUBE_ENVOYEE } from "@/lib/publication/verrou-youtube";
import { limitesActuelles } from "@/lib/publication/comptes/limites";

// Vérification Google OAuth du projet « AkilAI YouTube » : portées demandées,
// aucun appel YouTube hors envoi de vidéo et lecture, interface en anglais.

function fichiers(dossier: string): string[] {
  return readdirSync(dossier).flatMap((n) => {
    const c = join(dossier, n);
    return statSync(c).isDirectory() ? fichiers(c) : /\.(ts|tsx)$/.test(n) ? [c] : [];
  });
}
const SOURCES = fichiers("src").filter((f) => !f.startsWith(join("src", "types")));

describe("YouTube : autorisations demandées à Google", () => {
  it("exactement youtube.upload et youtube.readonly", () => {
    expect(AUTORISATIONS_YOUTUBE).toEqual(["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"]);
    const ancien = process.env.GOOGLE_YOUTUBE_CLIENT_ID;
    process.env.GOOGLE_YOUTUBE_CLIENT_ID = "test";
    try {
      const url = new URL(fournisseurComptes("youtube")!.urlAutorisation("etat", "https://app.akilai.sn/api/auth/youtube/callback"));
      expect(url.searchParams.get("scope")!.split(" ")).toEqual(AUTORISATIONS_YOUTUBE);
      expect(url.searchParams.get("include_granted_scopes")).toBe("false");
    } finally {
      if (ancien === undefined) delete process.env.GOOGLE_YOUTUBE_CLIENT_ID;
      else process.env.GOOGLE_YOUTUBE_CLIENT_ID = ancien;
    }
  });

  it("aucune autre portée YouTube et aucun appel aux commentaires YouTube dans le code", () => {
    for (const f of SOURCES) {
      const s = readFileSync(f, "utf8");
      expect(s, f).not.toMatch(/auth\/youtube(?:\.force-ssl|\.partner|\.channel-memberships|["' ])/);
      expect(s, f).not.toMatch(/auth\/youtubepartner/);
      expect(s, f).not.toMatch(/youtube\/v3\/(commentThreads|comments)/);
    }
  });
});

describe("YouTube : écrans en anglais", () => {
  it("statuts, confidentialités, formats, règles et messages YouTube traduits", () => {
    const yt = CAPACITES_PUBLICATION.youtube;
    const libelles = [
      ...Object.values(LIBELLE_STATUT_PUBLICATION),
      ...Object.values(CONFIDENTIALITES_YOUTUBE),
      ...Object.values(yt.formats).map((f) => f!.libelle),
      ...Object.values(FORMATS_IMAGE).map((f) => f.libelle),
      ...yt.remarques,
      AVERTISSEMENT_YOUTUBE_SHORT_IMPOSE,
      AVERTISSEMENT_YOUTUBE_VIDEO_CLASSIQUE,
      MESSAGE_YOUTUBE_ENVOYEE,
      MESSAGE_ENVOI_YOUTUBE_EN_COURS,
      MESSAGE_EN_COURS,
      MESSAGE_DEJA_PUBLIEE,
      MESSAGE_ANNULEE,
      ...limitesActuelles("youtube"),
    ];
    expect(libelles.filter((l) => !(l in EN))).toEqual([]);
  });
});
