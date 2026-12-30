"use client";

import { useMemo, useRef, useState } from "react";
import { sousDossiers, type DossierMedia } from "@/lib/publication/dossiers-commun";
import { FilAriane } from "./medias/DossiersMediatheque";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Folder,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImagePlus,
  Send,
  Upload,
  X,
  Zap,
  CalendarClock,
} from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  CAPACITES_PUBLICATION,
  CONFIDENTIALITES_YOUTUBE,
  FORMATS_IMAGE,
} from "@/lib/canaux/publication/capacites";
import {
  RESEAUX,
  type ChoixMedia,
  type FormatImage,
  type FormatMedia,
  type FormatPublication,
  type MediaPublication,
  type Reseau,
  type StatutPublication,
} from "@/lib/canaux/publication/types";
import {
  FORMAT_PAR_DEFAUT,
  LIBELLE_RESEAU,
  lireHashtags,
  longueur,
  texteFinal,
  verifierVersion,
  avertissementFormatYoutube,
  ecartsCreateurTiktok,
} from "@/lib/publication/regles";
import {
  actionPourErreur,
  renvoiTiktokBrouillonPossible,
  controlesVersion,
  droitsBarre,
  LIBELLE_STATUT_PUBLICATION,
  TON_STATUT_PUBLICATION,
} from "@/lib/publication/interface-commun";
import { afficherMessage, Bouton, CLASSES_CHAMP, Modale, notifier, Pastille } from "@/components/ui";
import type { MediaClient } from "./donnees";
import { Apercu, type MediaApercu } from "./Apercu";
import { BandeauSimulation } from "./BandeauSimulation";
import {
  DeclarationTiktok,
  estContenuDeMarque,
  OptionsTiktok,
} from "./OptionsTiktok";
import { AvatarCompte } from "../AvatarCompte";
import { useInfosTiktok, type EtatTiktok } from "./useInfosTiktok";
import {
  dureeLisible,
  importerFichier,
  ListeEnvois,
  TYPES_ACCEPTES,
  Vignette,
  type Envoi,
} from "./medias/Mediatheque";
import { IconeReseau } from "./IconeReseau";
import { classeFiltre } from "./filtres";
import {
  lienYoutubeStudio,
  MESSAGE_YOUTUBE_ENVOYEE,
} from "@/lib/publication/verrou-youtube";
import { useLangue, useT } from "@/lib/i18n/contexte";
import { localeDe, traduire, type Langue } from "@/lib/i18n/langue";

// Erreur de vérification « YouTube refusera cette publication : … » :
// préfixe et motif traduits séparément (motif inconnu gardé en français).
function traduireErreur(langue: Langue, e: string): string {
  if (langue === "fr") return e;
  const m = /^(.+?) refusera cette publication : (.*)$/.exec(e);
  if (!m) return traduire(langue, e);
  return traduire(langue, "{reseau} refusera cette publication : {motif}", { reseau: m[1], motif: traduire(langue, m[2]) });
}

// ============================================================================
// Éditeur de publication (refonte, étape 5).
// Ordinateur : deux colonnes. À gauche, le contenu commun (titre, thème,
// texte, réseaux, médias communs), puis un onglet par réseau (format, compte,
// texte adapté, hashtags, médias et recadrage, options propres au réseau)
// avec ses contrôles résumés, puis la programmation. À droite, l'aperçu du
// réseau choisi (téléphone pour les formats verticaux).
// Téléphone : quatre étapes (Contenu → Réseaux → Aperçu → Programmation).
// Barre d'action collée en bas : Enregistrer le brouillon · Envoyer à valider
// · Programmer · Publier maintenant, selon le statut et le circuit de
// validation. Toute la logique existante est gardée : vérifications par
// réseau (verifierVersion, creator_info TikTok), verrou YouTube, reprise
// d'une publication « en cours » sans rien de parti, validation et refus,
// réessai, annulation, suppression, résultats et statistiques par réseau.
// Publication directe TikTok : la déclaration (DeclarationTiktok) est
// affichée juste au-dessus des boutons d'envoi ; le clic vaut consentement.
// ============================================================================

export type VersionEditeur = {
  id?: string;
  reseau: Reseau;
  format: FormatPublication;
  channel_account_id: string | null;
  texte: string;
  hashtags: string[];
  medias: ChoixMedia[];
  options: Record<string, unknown>;
  simulation_echec: boolean;
  statut?: StatutPublication;
  lien_publie?: string | null;
  erreur?: string | null;
  code_erreur?: string | null;
  publie_le?: string | null;
  tentatives?: number;
  simulation?: boolean;
  statistiques?: {
    portee: number | null;
    reactions: number | null;
    commentaires: number | null;
    vues: number | null;
    releve_le: string;
  } | null;
  // Dernier état relu chez le réseau (TikTok).
  suivi?: {
    statut: string | null;
    raison: string | null;
    releve_le: string;
  } | null;
};

export type PublicationEditeur = {
  id: string;
  titre: string | null;
  texte_commun: string;
  theme: string | null;
  statut: StatutPublication;
  date: string;
  heure: string;
  refus_commentaire: string | null;
  validee_le: string | null;
};

export type EvenementHistorique = {
  action: string;
  commentaire: string | null;
  date: string;
};

// avatarUrl : avatar stocké chez nous (URL signée), jamais l'URL du réseau.
type Compte = {
  id: string;
  canal: string;
  nom: string;
  avatarUrl: string | null;
};

const LIBELLE_ACTION: Record<string, string> = {
  demande: "Envoyée à valider",
  validation: "Validée",
  refus: "Refusée",
  planification: "Programmée",
  changement_date: "Date changée",
  retour_brouillon: "Repassée en brouillon",
  annulation: "Annulée",
  confirmation: "Confirmée",
};

// Message affiché après l'envoi d'une publication directe TikTok.
const MESSAGE_DELAI_TIKTOK =
  "À l'heure prévue, le contenu est envoyé à TikTok : il peut ensuite mettre quelques minutes à être traité et à apparaître sur votre profil TikTok. Le statut reste affiché sur cette publication.";

// Suivi relevé chez TikTok, en clair.
const SUIVI_TIKTOK: Record<string, string> = {
  PROCESSING_UPLOAD: "TikTok traite le contenu",
  PROCESSING_DOWNLOAD: "TikTok récupère et traite le contenu",
  SEND_TO_USER_INBOX: "TikTok a envoyé une notification dans l'application",
  PUBLISH_COMPLETE: "TikTok confirme la publication",
  FAILED: "TikTok a refusé la publication",
};

const MODIFIABLES: StatutPublication[] = [
  "brouillon",
  "a_valider",
  "planifie",
  "echec",
];
const ETAPES = ["Contenu", "Réseaux", "Aperçu", "Programmation"] as const;
const THEMES = [
  "promotion",
  "nouveauté",
  "conseil",
  "coulisses",
  "événement",
  "témoignage",
];
const CHAMP = `${CLASSES_CHAMP} min-h-10 py-2`;
const LIBELLE = "mb-1.5 block text-sm font-medium text-encre";

type CibleMedias = Reseau | "tous" | "miniature";

function versionVide(reseau: Reseau, texte: string): VersionEditeur {
  return {
    reseau,
    format: FORMAT_PAR_DEFAUT[reseau],
    channel_account_id: null,
    texte,
    hashtags: [],
    medias: [],
    options: reseau === "youtube" ? { confidentialite: "public" } : {},
    simulation_echec: false,
  };
}

export function Editeur({
  publication: publicationInitiale,
  nouvelle = false,
  versionsInitiales,
  historique,
  medias,
  comptes,
  simulation,
  validationRequise,
  fuseauLibelle,
  nomEntreprise,
  aujourdhui,
  reseaux = RESEAUX,
  videoYoutube = null,
  reprenable = false,
  dossiers = [],
  choixImmediat = false,
}: {
  // Choix « Publier maintenant » / « Programmer » en haut de la Programmation
  // (faux pour les comptes d'examen : écran inchangé).
  choixImmediat?: boolean;
  // Dossiers de la médiathèque (migration 070) ; vide pour les comptes d'examen.
  dossiers?: DossierMedia[];
  // Vidéo déjà envoyée à YouTube : publication verrouillée (YouTube Studio).
  videoYoutube?: string | null;
  // Envoi anticipé commencé mais rien n'est encore parti : modifiable et annulable.
  reprenable?: boolean;
  // Réseaux proposés (compte d'examen : son seul réseau).
  reseaux?: readonly Reseau[];
  // Pour une nouvelle publication, seules les valeurs de départ (date) servent.
  publication: PublicationEditeur | null;
  nouvelle?: boolean;
  versionsInitiales: VersionEditeur[];
  historique: EvenementHistorique[];
  medias: MediaClient[];
  comptes: Compte[];
  simulation: boolean;
  validationRequise: boolean;
  fuseauLibelle: string;
  nomEntreprise: string;
  aujourdhui: string;
}) {
  const router = useRouter();
  const tr = useT();
  const langue = useLangue();
  const publication = nouvelle ? null : publicationInitiale;
  const statut = publication?.statut ?? "brouillon";
  const modifiable =
    !videoYoutube && (MODIFIABLES.includes(statut) || reprenable);
  const [titre, setTitre] = useState(publication?.titre ?? "");
  const [texteCommun, setTexteCommun] = useState(
    publication?.texte_commun ?? "",
  );
  const [theme, setTheme] = useState(publication?.theme ?? "");
  const [date, setDate] = useState(publicationInitiale?.date ?? "");
  const [heure, setHeure] = useState(publicationInitiale?.heure ?? "10:00");
  // « Publier maintenant » : sans date (envoi tout de suite, ou dès la
  // validation si elle est obligatoire). Proposé par défaut sans date prévue.
  const [mode, setMode] = useState<"maintenant" | "programmer">(
    publicationInitiale?.date ? "programmer" : "maintenant",
  );
  const choixVisible =
    choixImmediat && modifiable && (statut === "brouillon" || statut === "echec");
  // Publication envoyée à valider avec « Publier maintenant » (sans date).
  const attenteImmediate =
    choixImmediat && statut === "a_valider" && !publicationInitiale?.date;
  const immediat = choixVisible ? mode === "maintenant" : attenteImmediate;
  const [versions, setVersions] = useState<VersionEditeur[]>(versionsInitiales);
  const [onglet, setOnglet] = useState<Reseau | null>(
    versionsInitiales[0]?.reseau ?? null,
  );
  const [synchro, setSynchro] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      versionsInitiales.map((v) => [
        v.reseau,
        v.texte === (publication?.texte_commun ?? ""),
      ]),
    ),
  );
  const [choixMedias, setChoixMedias] = useState<CibleMedias | null>(null);
  const [occupe, setOccupe] = useState(false);
  // Message gardé dans la barre d'action seulement après un envoi en
  // publication directe TikTok (délai de traitement, exigé par TikTok) ; les
  // autres retours passent par les notifications de l'application.
  const [messageTiktok, setMessageTiktok] = useState<string | null>(null);
  const setMessage = (m: { ok: boolean; texte: string } | null) => {
    if (!m) return setMessageTiktok(null);
    if (m.ok && m.texte.includes(MESSAGE_DELAI_TIKTOK)) setMessageTiktok(m.texte);
    afficherMessage({ ok: m.ok, texte: m.texte });
  };
  const [refus, setRefus] = useState("");
  const [modifie, setModifie] = useState(false);
  const [etape, setEtape] = useState(0);
  const haut = useRef<HTMLDivElement>(null);

  const mediasPrets = medias.filter((m) => m.statut === "pret");
  const carteMedias = useMemo(
    () =>
      new Map<string, MediaPublication>(
        mediasPrets.map((m) => [
          m.id,
          {
            id: m.id,
            type: m.type,
            typeMime: m.typeMime,
            tailleOctets: m.tailleOctets,
            largeur: m.largeur,
            hauteur: m.hauteur,
            dureeSecondes: m.dureeSecondes,
            formats: m.formats,
          },
        ]),
      ),
    [mediasPrets],
  );
  const parId = useMemo(() => new Map(medias.map((m) => [m.id, m])), [medias]);
  // Publication directe TikTok : réglages du compte de destination relus chez
  // TikTok (creator_info) ; tant qu'ils ne sont pas lus, ou si TikTok refuse,
  // l'envoi est bloqué.
  const versionTiktok = versions.find((v) => v.reseau === "tiktok");
  const tiktokDirect = versionTiktok?.options.mode_tiktok === "direct";
  const etatTiktok = useInfosTiktok(
    tiktokDirect ? (versionTiktok?.channel_account_id ?? null) : null,
  );
  const dureeTiktok =
    versionTiktok?.medias
      .map((c) => parId.get(c.media_id))
      .find((m) => m?.type === "video")?.dureeSecondes ?? null;
  const erreursTiktok =
    !tiktokDirect || !etatTiktok
      ? []
      : etatTiktok.erreur
        ? [etatTiktok.erreur]
        : etatTiktok.infos
          ? ecartsCreateurTiktok(
              versionTiktok!.options,
              etatTiktok.infos,
              dureeTiktok,
            )
          : [];
  const verifications = Object.fromEntries(
    versions.map((v) => {
      // La déclaration TikTok est acceptée par le clic sur le bouton d'envoi,
      // juste sous le texte de déclaration (consentement enregistré à ce moment).
      const r = verifierVersion(
        v.reseau === "tiktok"
          ? { ...v, options: { ...v.options, consentement_tiktok: true } }
          : v,
        carteMedias,
      );
      return [
        v.reseau,
        v.reseau === "tiktok"
          ? { ...r, erreurs: [...erreursTiktok, ...r.erreurs] }
          : r,
      ];
    }),
  );
  const chargementTiktok = !!etatTiktok?.chargement;
  // Raison pour laquelle « Programmer » / « Envoyer à valider » / « Publier
  // maintenant » / « Valider » est désactivé : au survol (ordinateur) et en
  // texte visible sous les boutons (téléphone).
  const premiereErreur = versions.flatMap((v) =>
    verifications[v.reseau].erreurs.map((e) =>
      e.includes(LIBELLE_RESEAU[v.reseau])
        ? traduireErreur(langue, e)
        : `${LIBELLE_RESEAU[v.reseau]}${tr(" : ")}${traduireErreur(langue, e)}`,
    ),
  )[0];
  const raisonSansDate =
    versions.length === 0
      ? tr("Choisissez au moins un réseau.")
      : chargementTiktok
        ? "Vérification du compte TikTok en cours…"
        : (premiereErreur ?? null);
  const raisonEnvoi =
    raisonSansDate ??
    (!date && !immediat ? tr("Choisissez la date de publication.") : null);
  const raisonValidation = chargementTiktok
    ? "Vérification du compte TikTok en cours…"
    : erreursTiktok[0]
      ? `TikTok : ${erreursTiktok[0]}`
      : null;
  const erreursTotales =
    Object.values(verifications).reduce((n, r) => n + r.erreurs.length, 0) +
    (date || immediat ? 0 : 1);
  const version = versions.find((v) => v.reseau === onglet) ?? null;
  const droits = droitsBarre({
    statut,
    modifiable,
    validationRequise,
    modifie,
    dejaValidee: !!publication?.validee_le,
  });
  const reessai = statut === "echec" && !!publication?.validee_le && !modifie;
  const annulable =
    !!publication &&
    !videoYoutube &&
    ([
      "brouillon",
      "a_valider",
      "planifie",
      "echec",
      "attente_confirmation",
    ].includes(statut) ||
      reprenable);
  const supprimable = !!publication && ["brouillon", "annule"].includes(statut);
  // Mode « Publier maintenant » : un seul bouton principal (Publier
  // maintenant, ou Envoyer à valider si la validation est obligatoire).
  const envoiImmediat =
    choixVisible && immediat && (droits.envoyerAValider || droits.programmer);
  const envoiPossible =
    droits.envoyerAValider ||
    droits.programmer ||
    droits.publierMaintenant ||
    droits.valider;
  const raisonAffichee = modifiable
    ? envoiImmediat
      ? raisonSansDate
      : droits.valider
      ? raisonValidation
      : droits.envoyerAValider || droits.programmer
        ? raisonEnvoi
        : droits.publierMaintenant
          ? raisonSansDate
          : null
    : null;
  const avecResultats =
    !!publication &&
    versions.some(
      (v) => v.statut && v.statut !== "brouillon" && v.statut !== "a_valider",
    );

  function maj(reseau: Reseau, changement: Partial<VersionEditeur>) {
    setModifie(true);
    setVersions((l) =>
      l.map((v) => (v.reseau === reseau ? { ...v, ...changement } : v)),
    );
  }
  function majOption(reseau: Reseau, cle: string, valeur: unknown) {
    majOptions(reseau, { [cle]: valeur });
  }
  function majOptions(reseau: Reseau, changements: Record<string, unknown>) {
    setModifie(true);
    setVersions((l) =>
      l.map((v) =>
        v.reseau === reseau
          ? { ...v, options: { ...v.options, ...changements } }
          : v,
      ),
    );
  }
  function changerTexteCommun(t: string) {
    setModifie(true);
    setTexteCommun(t);
    setVersions((l) =>
      l.map((v) => (synchro[v.reseau] ? { ...v, texte: t } : v)),
    );
  }
  function basculerReseau(r: Reseau) {
    setModifie(true);
    if (versions.some((v) => v.reseau === r)) {
      const reste = versions.filter((v) => v.reseau !== r);
      setVersions(reste);
      if (onglet === r) setOnglet(reste[0]?.reseau ?? null);
    } else {
      // Les médias communs déjà choisis sont repris s'ils conviennent au format.
      const nouvelleVersion = versionVide(r, texteCommun);
      const regle = CAPACITES_PUBLICATION[r].formats[nouvelleVersion.format];
      const communs = mediasCommuns(versions)
        .map((id) => parId.get(id))
        .filter(
          (m): m is MediaClient =>
            !!m &&
            ((m.type === "image" && !!regle?.images) ||
              (m.type === "video" && !!regle?.videos)),
        )
        .slice(0, regle?.maxMedias ?? 0)
        .map(
          (m) =>
            ({
              media_id: m.id,
              format:
                m.type === "image" ? (regle?.formatImage ?? "4:5") : "original",
            }) as ChoixMedia,
        );
      setVersions(
        [...versions, { ...nouvelleVersion, medias: communs }].sort(
          (a, b) => RESEAUX.indexOf(a.reseau) - RESEAUX.indexOf(b.reseau),
        ),
      );
      setSynchro((s) => ({ ...s, [r]: true }));
      setOnglet(r);
    }
  }
  function ajouterMedia(m: MediaClient) {
    if (choixMedias === "miniature") {
      majOption("youtube", "miniature_id", m.id);
    } else if (choixMedias === "tous") {
      setModifie(true);
      setVersions((l) =>
        l.map((v) => {
          const regle = CAPACITES_PUBLICATION[v.reseau].formats[v.format];
          const accepte =
            (m.type === "image" && regle?.images) ||
            (m.type === "video" && regle?.videos);
          if (
            !regle ||
            !accepte ||
            v.medias.length >= regle.maxMedias ||
            v.medias.some((c) => c.media_id === m.id)
          )
            return v;
          return {
            ...v,
            medias: [
              ...v.medias,
              {
                media_id: m.id,
                format:
                  m.type === "image"
                    ? (regle.formatImage ?? "4:5")
                    : "original",
              },
            ],
          };
        }),
      );
    } else if (choixMedias) {
      const v = versions.find((x) => x.reseau === choixMedias)!;
      const regle = CAPACITES_PUBLICATION[v.reseau].formats[v.format];
      const format: FormatMedia =
        m.type === "image" ? (regle?.formatImage ?? "4:5") : "original";
      maj(v.reseau, { medias: [...v.medias, { media_id: m.id, format }] });
    }
    setChoixMedias(null);
  }
  function retirerPartout(id: string) {
    setModifie(true);
    setVersions((l) =>
      l.map((v) => ({
        ...v,
        medias: v.medias.filter((c) => c.media_id !== id),
      })),
    );
  }

  async function enregistrer(
    liste: VersionEditeur[] = versions,
  ): Promise<string | null> {
    const r = await ecrireDashboard<{ id: string }>("publication.enregistrer", {
      id: publication?.id,
      titre,
      texteCommun,
      theme,
      date: immediat ? null : date || null,
      heure,
      versions: liste.map((v) => ({
        reseau: v.reseau,
        format: v.format,
        channel_account_id: v.channel_account_id,
        texte: v.texte,
        hashtags: v.hashtags,
        medias: v.medias,
        options: v.options,
        simulation_echec: v.simulation_echec,
      })),
    });
    if (!r.ok) {
      setMessage({ ok: false, texte: r.error });
      return null;
    }
    setModifie(false);
    return r.data.id;
  }

  async function action(
    nom: string,
    payload: Record<string, unknown> = {},
    succes = tr("Enregistré."),
    liste?: VersionEditeur[],
  ) {
    setOccupe(true);
    setMessage(null);
    try {
      let id = publication?.id ?? null;
      const envoi =
        nom === "publication.envoyer" ||
        nom === "publication.publierMaintenant";
      if (nom === "enregistrer" || (envoi && (modifie || !id || liste))) {
        if (liste) setVersions(liste);
        id = await enregistrer(liste);
        if (!id) return;
        if (nom === "enregistrer") {
          setMessage({ ok: true, texte: succes });
          if (!publication) router.push(`/dashboard/publication/${id}`);
          else router.refresh();
          return;
        }
      }
      const r = await ecrireDashboard(nom, { id, ...payload });
      if (!r.ok) {
        setMessage({ ok: false, texte: r.error });
        if (id && !publication) router.push(`/dashboard/publication/${id}`);
        return;
      }
      setMessage({ ok: true, texte: succes });
      if (nom === "publication.supprimer")
        router.push("/dashboard/publication");
      else if (id && !publication) router.push(`/dashboard/publication/${id}`);
      else router.refresh();
    } finally {
      setOccupe(false);
    }
  }

  // Envoi (Programmer / Envoyer à valider / Publier maintenant) : en
  // publication directe TikTok, le clic sous la déclaration vaut
  // consentement, enregistré avec la version.
  function envoyer(
    nom: "publication.envoyer" | "publication.publierMaintenant",
    succes: string,
    payload: Record<string, unknown> = {},
  ) {
    if (!tiktokDirect) return action(nom, payload, succes);
    const liste = versions.map((v) =>
      v.reseau === "tiktok"
        ? { ...v, options: { ...v.options, consentement_tiktok: true } }
        : v,
    );
    return action(nom, payload, `${succes} ${MESSAGE_DELAI_TIKTOK}`, liste);
  }

  function publierMaintenant() {
    const noms = versions.map((v) => LIBELLE_RESEAU[v.reseau]).join(", ");
    if (
      !confirm(
        tr("Publier maintenant sur {reseaux} ? L'envoi commence dans la minute.", { reseaux: noms }),
      )
    )
      return;
    envoyer(
      "publication.publierMaintenant",
      tr("Publication lancée : elle part dans la minute."),
    );
  }

  function allerA(n: number) {
    setEtape(n);
    haut.current?.scrollIntoView({ block: "start" });
  }

  const visibleEtape = (n: number) => (etape === n ? "" : "hidden lg:block");

  // Barre d'action : boutons d'envoi, précédés (juste au-dessus) de la
  // déclaration TikTok en publication directe.
  const declarationVisible =
    tiktokDirect &&
    (statut === "brouillon" || statut === "echec" || statut === "a_valider");
  const boutonsEnvoi = (
    <>
      {envoiImmediat && (
        <span title={raisonSansDate ?? undefined} className="inline-flex">
          <Bouton
            aria-describedby={raisonSansDate ? "raison-blocage" : undefined}
            disabled={occupe || !!raisonSansDate}
            onClick={() =>
              droits.envoyerAValider
                ? envoyer(
                    "publication.envoyer",
                    tr("Envoyée à valider : elle sera publiée dès sa validation."),
                    { immediat: true },
                  )
                : publierMaintenant()
            }
            icone={
              droits.envoyerAValider ? (
                <Send className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Zap className="h-4 w-4" aria-hidden="true" />
              )
            }
          >
            {droits.envoyerAValider ? tr("Envoyer à valider") : tr("Publier maintenant")}
          </Bouton>
        </span>
      )}
      {droits.publierMaintenant && !choixVisible && (
        <span
          title={(statut === "planifie" ? null : raisonSansDate) ?? undefined}
          className="inline-flex"
        >
          <Bouton
            variante="secondaire"
            aria-describedby={
              raisonSansDate && statut !== "planifie"
                ? "raison-blocage"
                : undefined
            }
            disabled={occupe || (statut !== "planifie" && !!raisonSansDate)}
            onClick={publierMaintenant}
            icone={<Zap className="h-4 w-4" aria-hidden="true" />}
          >
            {tr("Publier maintenant")}
          </Bouton>
        </span>
      )}
      {(droits.envoyerAValider || droits.programmer) && !envoiImmediat && (
        <span title={raisonEnvoi ?? undefined} className="inline-flex">
          <Bouton
            aria-describedby={raisonEnvoi ? "raison-blocage" : undefined}
            disabled={occupe || !!raisonEnvoi}
            onClick={() =>
              envoyer(
                "publication.envoyer",
                droits.envoyerAValider
                  ? tr("Envoyée à valider.")
                  : tr("Publication programmée."),
              )
            }
            icone={<Send className="h-4 w-4" aria-hidden="true" />}
          >
            {droits.envoyerAValider ? tr("Envoyer à valider") : tr("Programmer")}
          </Bouton>
        </span>
      )}
      {droits.valider && (
        <span title={raisonValidation ?? undefined} className="inline-flex">
          <Bouton
            aria-describedby={raisonValidation ? "raison-blocage" : undefined}
            disabled={occupe || !!raisonValidation}
            onClick={() =>
              action(
                "publication.valider",
                {},
                `${attenteImmediate ? tr("Publication validée : elle part maintenant.") : tr("Publication validée et programmée.")}${tiktokDirect ? ` ${MESSAGE_DELAI_TIKTOK}` : ""}`,
              )
            }
            icone={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
          >
            {tr("Valider")}
          </Bouton>
        </span>
      )}
      {reessai && (
        <Bouton
          disabled={occupe}
          onClick={() =>
            action(
              "publication.reessayer",
              {},
              tr("Nouvelle tentative programmée."),
            )
          }
        >
          {tr("Réessayer maintenant")}
        </Bouton>
      )}
    </>
  );

  return (
    <div ref={haut} className="scroll-mt-20 space-y-4">
      {simulation && <BandeauSimulation />}

      {publication && (
        <div className="flex flex-wrap items-center gap-2">
          <Pastille ton={TON_STATUT_PUBLICATION[statut]} point>
            {tr(LIBELLE_STATUT_PUBLICATION[statut])}
          </Pastille>
          {statut === "planifie" && (
            <span className="text-xs text-texte-secondaire">
              {tr("Validée : elle partira automatiquement à l'heure prévue.")}
            </span>
          )}
          {modifiable && statut !== "brouillon" && (
            <span className="text-xs text-texte-secondaire">
              {tr("Toute modification du contenu la repasse en brouillon : elle devra être validée à nouveau.")}
            </span>
          )}
        </div>
      )}
      {publication?.refus_commentaire && statut === "brouillon" && (
        <p className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">
          <strong>{tr("Refusée :")}</strong> {publication.refus_commentaire}
        </p>
      )}
      {videoYoutube && statut !== "publie" && statut !== "annule" && (
        <div
          role="status"
          className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte"
        >
          <p>{tr(MESSAGE_YOUTUBE_ENVOYEE)}</p>
          <a
            href={lienYoutubeStudio(videoYoutube)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-flex items-center gap-1 font-medium underline"
          >
            {tr("Ouvrir la vidéo dans YouTube Studio")}{" "}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      )}
      {!modifiable &&
        !(videoYoutube && statut !== "publie" && statut !== "annule") && (
          <p className="rounded-lg bg-neutre-pastel p-3 text-sm text-neutre-pastel-texte">
            {tr("Cette publication ne peut plus être modifiée ({statut}).", { statut: tr(LIBELLE_STATUT_PUBLICATION[statut]).toLowerCase() })}
          </p>
        )}

      {avecResultats && (
        <Resultats publicationId={publication!.id} versions={versions} />
      )}

      {/* Étapes sur téléphone */}
      <nav aria-label={tr("Étapes")} className="lg:hidden">
        <ol className="grid grid-cols-4 gap-1">
          {ETAPES.map((e, i) => (
            <li key={e}>
              <button
                type="button"
                onClick={() => allerA(i)}
                aria-current={etape === i ? "step" : undefined}
                className={`flex w-full flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-[11px] font-medium ${etape === i ? "bg-carte text-encre shadow-[var(--shadow-carte)]" : "text-texte-secondaire"}`}
              >
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${etape === i ? "bg-encre text-white" : etape > i ? "bg-succes-pastel text-succes-pastel-texte" : "bg-bordure text-texte-secondaire"}`}
                >
                  {i + 1}
                </span>
                {tr(e)}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 space-y-4">
          {/* 1. Contenu commun */}
          <section
            className={`${visibleEtape(0)} rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)] sm:p-5`}
          >
            <h2 className="font-display text-lg font-semibold text-encre">
              {tr("Contenu commun")}
            </h2>
            <p className="mb-4 text-sm text-texte-secondaire">
              {tr("Repris par chaque réseau, puis adaptable dans son onglet.")}
            </p>
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="pub-titre" className={LIBELLE}>
                    {tr("Titre")}{" "}
                    <span className="font-normal text-texte-secondaire">
                      {tr("(pour vous, non publié)")}
                    </span>
                  </label>
                  <input
                    id="pub-titre"
                    value={titre}
                    onChange={(e) => {
                      setTitre(e.target.value);
                      setModifie(true);
                    }}
                    maxLength={120}
                    disabled={!modifiable}
                    className={CHAMP}
                  />
                </div>
                <div>
                  <label htmlFor="pub-theme" className={LIBELLE}>
                    {tr("Thème")}
                  </label>
                  <input
                    id="pub-theme"
                    value={theme}
                    onChange={(e) => {
                      setTheme(e.target.value);
                      setModifie(true);
                    }}
                    list="themes-publication"
                    maxLength={60}
                    placeholder={tr("promotion, nouveauté, conseil…")}
                    disabled={!modifiable}
                    className={CHAMP}
                  />
                  <datalist id="themes-publication">
                    {THEMES.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </div>
              </div>
              <div>
                <label htmlFor="pub-texte" className={LIBELLE}>
                  {tr("Texte commun")}
                </label>
                <textarea
                  id="pub-texte"
                  value={texteCommun}
                  onChange={(e) => changerTexteCommun(e.target.value)}
                  rows={6}
                  disabled={!modifiable}
                  className={CHAMP}
                />
              </div>
              <div>
                <p className={LIBELLE}>{tr("Publier sur")}</p>
                <div className="flex flex-wrap gap-2">
                  {reseaux.map((r) => {
                    const actif = versions.some((v) => v.reseau === r);
                    return (
                      <button
                        key={r}
                        type="button"
                        disabled={!modifiable}
                        onClick={() => basculerReseau(r)}
                        aria-pressed={actif}
                        className={`${classeFiltre(actif)} min-h-9 text-sm disabled:opacity-60`}
                      >
                        <IconeReseau reseau={r} taille="petite" />
                        {LIBELLE_RESEAU[r]}
                      </button>
                    );
                  })}
                </div>
              </div>
              <MediasCommuns
                versions={versions}
                parId={parId}
                modifiable={modifiable}
                ajouter={() => setChoixMedias("tous")}
                retirer={retirerPartout}
              />
            </div>
          </section>

          {/* 2. Versions par réseau */}
          <section
            className={`${visibleEtape(1)} rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)]`}
          >
            <div className="p-4 pb-0 sm:p-5 sm:pb-0">
              <h2 className="font-display text-lg font-semibold text-encre">
                {tr("Versions par réseau")}
              </h2>
              <p className="text-sm text-texte-secondaire">
                {tr("Texte, format et options propres à chaque réseau. Un problème sur un réseau ne bloque pas la préparation des autres.")}
              </p>
            </div>
            {versions.length === 0 ? (
              <p className="m-4 rounded-lg border border-dashed border-bordure-forte p-6 text-center text-sm text-texte-secondaire sm:m-5">
                {tr("Choisissez au moins un réseau dans le contenu commun.")}
              </p>
            ) : (
              <>
                <div
                  className="relative mt-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:px-5"
                  role="tablist"
                  aria-label={tr("Réseaux")}
                >
                  {versions.map((v) => {
                    const n = verifications[v.reseau]?.erreurs.length ?? 0;
                    const controles = controlesVersion(
                      v.reseau,
                      v.format,
                      v.medias.map((c) => carteMedias.get(c.media_id)),
                    );
                    const actif = onglet === v.reseau;
                    return (
                      <button
                        key={v.reseau}
                        type="button"
                        role="tab"
                        aria-selected={actif}
                        onClick={() => setOnglet(v.reseau)}
                        className={`relative flex min-w-36 shrink-0 flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left transition-colors ${actif ? "border-encre bg-carte" : "border-bordure bg-brume/60 hover:border-bordure-forte"}`}
                      >
                        <span className="flex w-full items-center gap-1.5 text-sm font-medium text-encre">
                          <IconeReseau reseau={v.reseau} taille="petite" />
                          {LIBELLE_RESEAU[v.reseau]}
                          {n > 0 ? (
                            <AlertTriangle
                              className="ml-auto h-3.5 w-3.5 text-erreur"
                              aria-label={n > 1 ? tr("{n} points à corriger", { n }) : tr("1 point à corriger")}
                            />
                          ) : (
                            <CheckCircle2
                              className="ml-auto h-3.5 w-3.5 text-succes"
                              aria-label={tr("Prêt")}
                            />
                          )}
                        </span>
                        <span className="flex flex-wrap gap-1">
                          <span className="rounded bg-brume px-1 text-[10px] text-texte-secondaire">
                            {tr(
                              CAPACITES_PUBLICATION[v.reseau].formats[v.format]
                                ?.libelle ?? "",
                            )}
                          </span>
                          {controles.map((c) => (
                            <span
                              key={c.libelle}
                              className={`rounded px-1 text-[10px] ${c.ok ? "bg-succes-pastel text-succes-pastel-texte" : "bg-erreur-pastel text-erreur-pastel-texte"}`}
                            >
                              {tr(c.libelle)}
                            </span>
                          ))}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {version && (
                  <div className="p-4 sm:p-5" role="tabpanel">
                    <OngletVersion
                      key={version.reseau}
                      version={version}
                      verification={verifications[version.reseau]}
                      modifiable={modifiable}
                      synchro={!!synchro[version.reseau]}
                      setSynchro={(b) => {
                        setSynchro((s) => ({ ...s, [version.reseau]: b }));
                        if (b) maj(version.reseau, { texte: texteCommun });
                      }}
                      maj={(c) => maj(version.reseau, c)}
                      majOption={(k, val) => majOption(version.reseau, k, val)}
                      majOptions={(c) => majOptions(version.reseau, c)}
                      etatTiktok={etatTiktok}
                      comptes={comptes.filter(
                        (c) => c.canal === version.reseau,
                      )}
                      parId={parId}
                      simulation={simulation}
                      ouvrirMedias={() => setChoixMedias(version.reseau)}
                      ouvrirMiniature={() => setChoixMedias("miniature")}
                    />
                  </div>
                )}
              </>
            )}
          </section>

          {/* 4. Programmation */}
          <section
            className={`${visibleEtape(3)} rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)] sm:p-5`}
          >
            <h2 className="font-display text-lg font-semibold text-encre">
              {tr("Programmation")}
            </h2>
            {choixVisible && (
              <div
                role="radiogroup"
                aria-label={tr("Quand publier")}
                className="mt-3 grid grid-cols-2 gap-1 rounded-lg border border-bordure bg-brume p-1"
              >
                {(
                  [
                    ["maintenant", "Publier maintenant", Zap],
                    ["programmer", "Programmer", CalendarClock],
                  ] as const
                ).map(([valeur, libelle, Icone]) => (
                  <button
                    key={valeur}
                    type="button"
                    role="radio"
                    aria-checked={mode === valeur}
                    onClick={() => {
                      if (mode !== valeur) setModifie(true);
                      setMode(valeur);
                    }}
                    className={`flex min-h-10 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium transition-colors ${
                      mode === valeur
                        ? "bg-carte text-encre shadow-[var(--shadow-carte)]"
                        : "text-texte-secondaire hover:text-encre"
                    }`}
                  >
                    <Icone className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {tr(libelle)}
                  </button>
                ))}
              </div>
            )}
            <p className={`${choixVisible ? "mt-3" : ""} mb-4 text-sm text-texte-secondaire`}>
              {immediat
                ? validationRequise
                  ? tr("La publication est envoyée à valider, puis part dès sa validation.")
                  : tr("La publication part dans la minute sur les réseaux choisis.")
                : choixImmediat
                  ? validationRequise
                    ? tr("La publication part à l'heure prévue une fois validée.")
                    : tr("La publication part à l'heure prévue.")
                  : validationRequise
                    ? tr("La publication part à l'heure prévue une fois validée.")
                    : tr("La publication part à l'heure prévue, ou tout de suite avec « Publier maintenant ».")}
            </p>
            <div className={`${immediat ? "hidden" : ""} grid gap-4 sm:grid-cols-2`}>
              <div>
                <label htmlFor="pub-date" className={LIBELLE}>
                  {tr("Date")}
                </label>
                <input
                  id="pub-date"
                  type="date"
                  value={date}
                  min={aujourdhui}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setModifie(true);
                  }}
                  disabled={!modifiable}
                  className={CHAMP}
                />
              </div>
              <div>
                <label htmlFor="pub-heure" className={LIBELLE}>
                  {tr("Heure")}{" "}
                  <span className="font-normal text-texte-secondaire">
                    ({fuseauLibelle})
                  </span>
                </label>
                <input
                  id="pub-heure"
                  type="time"
                  value={heure}
                  onChange={(e) => {
                    setHeure(e.target.value);
                    setModifie(true);
                  }}
                  disabled={!modifiable}
                  className={CHAMP}
                />
              </div>
            </div>
          </section>

          {historique.length > 0 && (
            <section
              className={`${visibleEtape(3)} rounded-lg border border-bordure bg-carte p-4 sm:p-5`}
            >
              <h2 className="font-display text-base font-semibold text-encre">
                {tr("Historique")}
              </h2>
              <ol className="mt-2 space-y-2 text-sm">
                {historique.map((h, i) => (
                  <li key={i} className="flex flex-col sm:flex-row sm:gap-3">
                    <span className="shrink-0 text-xs tabular-nums text-texte-secondaire sm:w-40">
                      {h.date}
                    </span>
                    <span className="text-encre">
                      {LIBELLE_ACTION[h.action] ? tr(LIBELLE_ACTION[h.action]) : h.action}
                      {h.commentaire && (
                        <span className="text-texte-secondaire">
                          {" "}
                          — {h.commentaire}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        {/* 3. Aperçu (colonne de droite sur ordinateur) */}
        <aside
          className={`${visibleEtape(2)} lg:sticky lg:top-4 lg:self-start`}
        >
          <PanneauApercu
            versions={versions}
            onglet={onglet}
            setOnglet={setOnglet}
            parId={parId}
            comptes={comptes}
            nomEntreprise={nomEntreprise}
          />
        </aside>
      </div>

      {/* Barre d'action */}
      <div className="sticky -bottom-5 z-20 -mx-4 border-t border-bordure bg-carte/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border sm:shadow-[var(--shadow-flottant)] lg:-bottom-4">
        {messageTiktok && (
          <p className="mb-2 text-sm text-succes-pastel-texte" role="status">
            {messageTiktok}
          </p>
        )}
        {droits.valider && (
          <div className="mb-2 flex flex-col gap-2 sm:flex-row">
            <label htmlFor="pub-refus" className="sr-only">
              {tr("Ce qui doit changer")}
            </label>
            <input
              id="pub-refus"
              value={refus}
              onChange={(e) => setRefus(e.target.value)}
              placeholder={tr("Ce qui doit changer (obligatoire pour refuser)")}
              className={`${CHAMP} sm:flex-1`}
              maxLength={1000}
            />
            <Bouton
              variante="danger"
              disabled={occupe || !refus.trim()}
              onClick={() =>
                action(
                  "publication.refuser",
                  { commentaire: refus },
                  tr("Publication refusée."),
                )
              }
            >
              {tr("Refuser")}
            </Bouton>
          </div>
        )}
        {/* Sur téléphone, les boutons d'envoi n'apparaissent qu'à l'étape Programmation (avec la déclaration TikTok juste au-dessus). */}
        <div className={etape === 3 ? "" : "hidden lg:block"}>
          {declarationVisible && envoiPossible && (
            <div className="mb-2">
              <DeclarationTiktok
                contenuDeMarque={estContenuDeMarque(versionTiktok!.options)}
              />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(annulable || supprimable) && (
            <div className="hidden items-center gap-1 sm:flex">
              {annulable && (
                <Bouton
                  variante="discret"
                  taille="petit"
                  disabled={occupe}
                  onClick={() =>
                    confirm(
                      tr("Annuler cette publication ? Rien ne sera publié."),
                    ) &&
                    action("publication.annuler", {}, tr("Publication annulée"))
                  }
                >
                  {tr("Annuler la publication")}
                </Bouton>
              )}
              {supprimable && (
                <Bouton
                  variante="discret"
                  taille="petit"
                  className="hover:text-erreur"
                  disabled={occupe}
                  onClick={() =>
                    confirm(tr("Supprimer définitivement cette publication ?")) &&
                    action("publication.supprimer", {}, tr("Publication supprimée"))
                  }
                >
                  {tr("Supprimer")}
                </Bouton>
              )}
            </div>
          )}
          <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
            {etape > 0 && (
              <Bouton
                variante="discret"
                className="mr-auto lg:hidden"
                onClick={() => allerA(etape - 1)}
                icone={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}
              >
                {tr("Retour")}
              </Bouton>
            )}
            {droits.brouillon && (
              <Bouton
                variante="secondaire"
                disabled={occupe || versions.length === 0}
                onClick={() =>
                  action("enregistrer", {}, tr("Brouillon enregistré"))
                }
              >
                <span>
                  <span className="sm:hidden">{tr("Enregistrer")}</span>
                  <span className="hidden sm:inline">{tr("Enregistrer le brouillon")}</span>
                </span>
              </Bouton>
            )}
            {etape < 3 && (
              <Bouton className="lg:hidden" onClick={() => allerA(etape + 1)}>
                {tr("Suivant")} <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Bouton>
            )}
            <span className={etape === 3 ? "contents" : "hidden lg:contents"}>
              {boutonsEnvoi}
            </span>
          </div>
        </div>
        {raisonAffichee && (
          <p
            id="raison-blocage"
            className={`mt-2 text-xs ${chargementTiktok ? "text-texte-secondaire" : "text-erreur"} ${etape === 3 ? "" : "hidden lg:block"}`}
          >
            {raisonAffichee}
            {!chargementTiktok && erreursTotales > 1
              ? tr(" (d'autres points sont signalés dans les onglets)")
              : ""}
          </p>
        )}
        {(annulable || supprimable) && (
          <div className="mt-2 flex gap-1 sm:hidden">
            {annulable && (
              <Bouton
                variante="discret"
                taille="petit"
                disabled={occupe}
                onClick={() =>
                  confirm(tr("Annuler cette publication ? Rien ne sera publié.")) &&
                  action("publication.annuler", {}, tr("Publication annulée"))
                }
              >
                {tr("Annuler la publication")}
              </Bouton>
            )}
            {supprimable && (
              <Bouton
                variante="discret"
                taille="petit"
                disabled={occupe}
                onClick={() =>
                  confirm(tr("Supprimer définitivement cette publication ?")) &&
                  action("publication.supprimer", {}, tr("Publication supprimée"))
                }
              >
                {tr("Supprimer")}
              </Bouton>
            )}
          </div>
        )}
      </div>

      {choixMedias && (
        <SelecteurMedias
          titre={
            choixMedias === "miniature"
              ? tr("Choisir la miniature YouTube")
              : choixMedias === "tous"
                ? tr("Ajouter un média à tous les réseaux")
                : `${tr("Ajouter un média")} — ${LIBELLE_RESEAU[choixMedias]}`
          }
          medias={mediasPrets.filter((m) => {
            if (choixMedias === "miniature") return m.type === "image";
            const cibles =
              choixMedias === "tous"
                ? versions
                : versions.filter((x) => x.reseau === choixMedias);
            return cibles.some((v) => {
              const regle = CAPACITES_PUBLICATION[v.reseau].formats[v.format];
              return (
                (m.type === "image" && regle?.images) ||
                (m.type === "video" && regle?.videos)
              );
            });
          })}
          choisir={ajouterMedia}
          fermer={() => setChoixMedias(null)}
          dossiers={dossiers}
        />
      )}
    </div>
  );
}

// Médias présents dans au moins une version, dans l'ordre d'apparition.
function mediasCommuns(versions: VersionEditeur[]) {
  return [...new Set(versions.flatMap((v) => v.medias.map((c) => c.media_id)))];
}

function MediasCommuns({
  versions,
  parId,
  modifiable,
  ajouter,
  retirer,
}: {
  versions: VersionEditeur[];
  parId: Map<string, MediaClient>;
  modifiable: boolean;
  ajouter: () => void;
  retirer: (id: string) => void;
}) {
  const tr = useT();
  const ids = mediasCommuns(versions);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-encre">{tr("Médias")}</p>
        {modifiable && (
          <Bouton
            variante="secondaire"
            taille="petit"
            disabled={versions.length === 0}
            onClick={ajouter}
            icone={<ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />}
            title={
              versions.length === 0
                ? tr("Choisissez d'abord les réseaux.")
                : undefined
            }
          >
            {tr("Ajouter à tous les réseaux")}
          </Bouton>
        )}
      </div>
      {ids.length === 0 ? (
        <p className="rounded-lg border border-dashed border-bordure-forte p-4 text-center text-xs text-texte-secondaire">
          {versions.length === 0
            ? tr("Choisissez d'abord les réseaux, puis ajoutez vos photos ou votre vidéo.")
            : tr("Aucun média : ajoutez des photos ou une vidéo depuis la médiathèque ou votre appareil.")}
        </p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {ids.map((id) => {
            const m = parId.get(id);
            const sur = versions.filter((v) =>
              v.medias.some((c) => c.media_id === id),
            );
            return (
              <li key={id} className="relative">
                {m ? (
                  <Vignette media={m} className="h-20 w-20 rounded-lg" />
                ) : (
                  <div className="h-20 w-20 rounded-lg bg-bordure" />
                )}
                <span className="absolute bottom-1 left-1 flex gap-0.5">
                  {sur.map((v) => (
                    <IconeReseau
                      key={v.reseau}
                      reseau={v.reseau}
                      taille="mini"
                    />
                  ))}
                </span>
                {modifiable && (
                  <button
                    type="button"
                    onClick={() => retirer(id)}
                    className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-bordure bg-carte text-texte-secondaire hover:text-erreur"
                    aria-label={tr("Retirer de tous les réseaux")}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function CompteurTexte({ n, max }: { n: number; max: number }) {
  const locale = localeDe(useLangue());
  return (
    <span
      className={`text-xs tabular-nums ${n > max ? "font-medium text-erreur" : n > max * 0.9 ? "text-attention-pastel-texte" : "text-texte-secondaire"}`}
    >
      {n.toLocaleString(locale)} / {max.toLocaleString(locale)}
    </span>
  );
}

// Erreur de vérification ou de publication, avec l'action à faire.
function ErreurAvecAction({
  reseau,
  erreur,
  codeErreur,
}: {
  reseau: Reseau;
  erreur: string;
  codeErreur?: string | null;
}) {
  const tr = useT();
  const langue = useLangue();
  const a = actionPourErreur(reseau, erreur, codeErreur);
  return (
    <span>
      {traduireErreur(langue, erreur)}
      {a &&
        (a.href ? (
          <>
            {" "}
            <Link
              href={a.href}
              className="whitespace-nowrap font-medium underline"
            >
              {tr(a.libelle)}
            </Link>
          </>
        ) : (
          <span className="block text-xs font-medium">→ {tr(a.libelle)}</span>
        ))}
    </span>
  );
}

function OngletVersion({
  version,
  verification,
  modifiable,
  synchro,
  setSynchro,
  maj,
  majOption,
  majOptions,
  etatTiktok,
  comptes,
  parId,
  simulation,
  ouvrirMedias,
  ouvrirMiniature,
}: {
  version: VersionEditeur;
  verification: { erreurs: string[]; avertissements: string[] };
  modifiable: boolean;
  synchro: boolean;
  setSynchro: (b: boolean) => void;
  maj: (c: Partial<VersionEditeur>) => void;
  majOption: (cle: string, valeur: unknown) => void;
  majOptions: (changements: Record<string, unknown>) => void;
  etatTiktok: EtatTiktok | null;
  comptes: Compte[];
  parId: Map<string, MediaClient>;
  simulation: boolean;
  ouvrirMedias: () => void;
  ouvrirMiniature: () => void;
}) {
  const tr = useT();
  // Libellés propres à YouTube en anglais seulement (écran français inchangé).
  const langue = useLangue();
  const youtubeEn = version.reseau === "youtube" && langue === "en";
  const capacites = CAPACITES_PUBLICATION[version.reseau];
  const regle = capacites.formats[version.format]!;
  const [hashtagsTexte, setHashtagsTexte] = useState(
    version.hashtags.map((h) => `#${h}`).join(" "),
  );
  const final = texteFinal(version.texte, version.hashtags);
  const o = version.options;
  const compte = comptes.find((c) => c.id === version.channel_account_id);
  const miniature =
    typeof o.miniature_id === "string" ? parId.get(o.miniature_id) : undefined;
  const id = `v-${version.reseau}`;
  // YouTube choisit lui-même Short ou vidéo classique d'après les
  // proportions et la durée du fichier : on prévient, sans bloquer.
  const avertissementYoutube =
    version.reseau === "youtube" && version.medias[0]
      ? avertissementFormatYoutube(
          version.format,
          parId.get(version.medias[0].media_id),
        )
      : null;

  function deplacer(i: number, sens: -1 | 1) {
    const l = [...version.medias];
    const j = i + sens;
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    maj({ medias: l });
  }

  return (
    <div className="space-y-5">
      {verification.erreurs.length > 0 && (
        <ul
          className="space-y-1.5 rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte"
          role="alert"
        >
          {verification.erreurs.map((e, i) => (
            <li key={`e${i}`} className="flex gap-2">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <ErreurAvecAction reseau={version.reseau} erreur={e} />
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-format`} className={LIBELLE}>
            {tr("Format")}
          </label>
          <select
            id={`${id}-format`}
            value={version.format}
            disabled={!modifiable}
            onChange={(e) =>
              maj({ format: e.target.value as FormatPublication })
            }
            className={CHAMP}
          >
            {Object.entries(capacites.formats).map(([f, r]) => (
              <option key={f} value={f}>
                {tr(r!.libelle)}
              </option>
            ))}
          </select>
          {avertissementYoutube && (
            <p
              role="status"
              className="mt-1.5 rounded-lg bg-attention-pastel px-2.5 py-2 text-xs text-attention-pastel-texte"
            >
              {tr(avertissementYoutube)}
            </p>
          )}
        </div>
        <div>
          <label htmlFor={`${id}-compte`} className={LIBELLE}>
            {youtubeEn ? tr("Chaîne YouTube") : tr("Compte")}
          </label>
          {comptes.length > 0 ? (
            <select
              id={`${id}-compte`}
              value={version.channel_account_id ?? ""}
              disabled={!modifiable}
              onChange={(e) =>
                maj({ channel_account_id: e.target.value || null })
              }
              className={CHAMP}
            >
              <option value="">{tr("Choisir…")}</option>
              {comptes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nom}
                </option>
              ))}
            </select>
          ) : (
            <span className="flex min-h-10 items-center rounded-lg border border-dashed border-bordure-forte px-3 py-2 text-xs text-texte-secondaire">
              {simulation ? (
                tr("Aucun compte connecté : publication simulée.")
              ) : version.reseau === "facebook" ||
                version.reseau === "instagram" ? (
                tr("Publication {reseau} bientôt disponible.", { reseau: capacites.libelle })
              ) : (
                <span>
                  {tr("Aucun compte {reseau} connecté.", { reseau: capacites.libelle })}{" "}
                  <Link
                    href="/dashboard/parametres#publication"
                    className="font-medium text-encre underline"
                  >
                    {tr("Connecter {reseau}", { reseau: capacites.libelle })}
                  </Link>
                </span>
              )}
            </span>
          )}
          {compte && (
            <span className="mt-1.5 flex items-center gap-2 text-xs text-texte-secondaire">
              <AvatarCompte
                url={compte.avatarUrl}
                nom={compte.nom}
                canal={compte.canal}
                taille={24}
              />
              <span className="truncate">{compte.nom}</span>
            </span>
          )}
        </div>
      </div>

      {!regle.sansTexte && (
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor={`${id}-texte`}
              className="text-sm font-medium text-encre"
            >
              {youtubeEn ? tr("Description YouTube") : tr("Texte {reseau}", { reseau: capacites.libelle })}
            </label>
            <CompteurTexte n={longueur(final)} max={capacites.texteMax} />
          </div>
          <textarea
            id={`${id}-texte`}
            value={version.texte}
            disabled={!modifiable}
            onChange={(e) => {
              setSynchro(false);
              maj({ texte: e.target.value });
            }}
            rows={version.reseau === "linkedin" ? 7 : 5}
            className={CHAMP}
          />
          <label className="mt-1.5 flex items-center gap-2 text-xs text-texte-secondaire">
            <input
              type="checkbox"
              checked={synchro}
              disabled={!modifiable}
              onChange={(e) => setSynchro(e.target.checked)}
              className="accent-encre"
            />
            {tr("Suivre le texte commun")}
          </label>
        </div>
      )}

      {!regle.sansTexte && (
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label
              htmlFor={`${id}-hashtags`}
              className="text-sm font-medium text-encre"
            >
              Hashtags
            </label>
            <span className="text-xs text-texte-secondaire">
              {version.hashtags.length} / {capacites.hashtagsMax}
            </span>
          </div>
          <input
            id={`${id}-hashtags`}
            value={hashtagsTexte}
            disabled={!modifiable}
            onChange={(e) => {
              setHashtagsTexte(e.target.value);
              maj({ hashtags: lireHashtags(e.target.value) });
            }}
            placeholder="#promo #dakar"
            className={CHAMP}
          />
        </div>
      )}

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-encre">
            {tr("Médias")}{" "}
            <span className="font-normal text-texte-secondaire">
              ({version.medias.length}/{regle.maxMedias}
              {regle.videos && regle.dureeMax
                ? tr(" · vidéo de {min} à {max}", { min: dureeLisible(regle.dureeMin ?? 0), max: dureeLisible(regle.dureeMax) })
                : ""}
              )
            </span>
          </p>
          {modifiable && version.medias.length < regle.maxMedias && (
            <Bouton
              variante="secondaire"
              taille="petit"
              onClick={ouvrirMedias}
              icone={<ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              {tr("Ajouter")}
            </Bouton>
          )}
        </div>
        {version.medias.length === 0 ? (
          <p className="rounded-lg border border-dashed border-bordure-forte p-4 text-center text-xs text-texte-secondaire">
            {tr("Aucun média. Recadrage conseillé pour les photos : {format}.", { format: tr(FORMATS_IMAGE[regle.formatImage].libelle) })}
          </p>
        ) : (
          <ul className="space-y-2">
            {version.medias.map((c, i) => {
              const m = parId.get(c.media_id);
              return (
                <li
                  key={`${c.media_id}-${i}`}
                  className="flex items-center gap-3 rounded-lg border border-bordure p-2"
                >
                  {m ? (
                    <Vignette
                      media={m}
                      className="h-14 w-14 shrink-0 rounded"
                    />
                  ) : (
                    <div className="h-14 w-14 shrink-0 rounded bg-bordure" />
                  )}
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="truncate font-medium text-encre">
                      {m?.nomFichier ?? tr("Média supprimé")}
                    </p>
                    {m?.type === "image" ? (
                      <label className="mt-1 flex min-w-0 items-center gap-1.5 text-texte-secondaire">
                        <span className="hidden sm:inline">{tr("Recadrage")}</span>
                        <select
                          aria-label={tr("Recadrage")}
                          value={c.format}
                          disabled={!modifiable}
                          onChange={(e) =>
                            maj({
                              medias: version.medias.map((x, j) =>
                                j === i
                                  ? {
                                      ...x,
                                      format: e.target.value as FormatMedia,
                                    }
                                  : x,
                              ),
                            })
                          }
                          className="min-w-0 max-w-full rounded border border-bordure-forte bg-carte px-1 py-0.5 text-encre"
                        >
                          {m.formats.map((f) => (
                            <option key={f} value={f}>
                              {tr(FORMATS_IMAGE[f].libelle)}
                            </option>
                          ))}
                          <option value="original">{tr("Original")}</option>
                        </select>
                      </label>
                    ) : (
                      m && (
                        <p className="text-texte-secondaire">
                          {tr("Vidéo")} · {dureeLisible(m.dureeSecondes)}
                          {m.largeur ? ` · ${m.largeur}×${m.hauteur}` : ""}
                        </p>
                      )
                    )}
                  </div>
                  {modifiable && (
                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        onClick={() => deplacer(i, -1)}
                        className="flex h-9 w-9 items-center justify-center rounded text-texte-secondaire hover:bg-brume"
                        aria-label={tr("Monter")}
                      >
                        <ArrowUp className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deplacer(i, 1)}
                        className="flex h-9 w-9 items-center justify-center rounded text-texte-secondaire hover:bg-brume"
                        aria-label={tr("Descendre")}
                      >
                        <ArrowDown className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          maj({
                            medias: version.medias.filter((_, j) => j !== i),
                          })
                        }
                        className="flex h-9 w-9 items-center justify-center rounded text-texte-secondaire hover:bg-brume hover:text-erreur"
                        aria-label={tr("Retirer")}
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {version.reseau === "tiktok" && (
        <OptionsTiktok
          options={o}
          majOptions={majOptions}
          etat={etatTiktok}
          texte={version.texte}
          modifiable={modifiable}
          compteId={version.channel_account_id}
          avatarStocke={compte?.avatarUrl ?? null}
          photo={version.format === "photo"}
          dureeVideo={
            version.medias
              .map((c) => parId.get(c.media_id))
              .find((m) => m?.type === "video")?.dureeSecondes ?? null
          }
          simulation={simulation}
        />
      )}

      {version.reseau === "youtube" && (
        <fieldset
          className="space-y-3 rounded-lg border border-bordure p-3 text-sm"
          disabled={!modifiable}
        >
          <legend className="px-1 text-texte-secondaire">
            {tr("Options YouTube")}
          </legend>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor={`${id}-titre`} className="font-medium text-encre">
                {youtubeEn ? tr("Titre de la vidéo") : tr("Titre")}
              </label>
              <CompteurTexte
                n={longueur(typeof o.titre === "string" ? o.titre : "")}
                max={100}
              />
            </div>
            <input
              id={`${id}-titre`}
              value={typeof o.titre === "string" ? o.titre : ""}
              onChange={(e) => majOption("titre", e.target.value)}
              className={CHAMP}
            />
          </div>
          <div>
            <label htmlFor={`${id}-visibilite`} className={LIBELLE}>
              {tr("Visibilité")}
            </label>
            <select
              id={`${id}-visibilite`}
              value={
                typeof o.confidentialite === "string"
                  ? o.confidentialite
                  : "public"
              }
              onChange={(e) => majOption("confidentialite", e.target.value)}
              className={CHAMP}
            >
              {Object.entries(CONFIDENTIALITES_YOUTUBE).map(([k, l]) => (
                <option key={k} value={k}>
                  {tr(l)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <p className="font-medium text-encre">
              {tr("Vidéo conçue pour les enfants ? (obligation légale)")}
            </p>
            <div className="mt-1 flex gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="enfants"
                  checked={o.pour_enfants === true}
                  onChange={() => majOption("pour_enfants", true)}
                  className="accent-encre"
                />{" "}
                {tr("Oui")}
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="enfants"
                  checked={o.pour_enfants === false}
                  onChange={() => majOption("pour_enfants", false)}
                  className="accent-encre"
                />{" "}
                {tr("Non")}
              </label>
            </div>
          </div>
          {version.format === "video" && (
            <div className="flex items-center gap-3">
              {miniature ? (
                <Vignette media={miniature} className="h-12 w-20 rounded" />
              ) : (
                <div className="h-12 w-20 rounded bg-bordure" />
              )}
              <Bouton
                variante="secondaire"
                taille="petit"
                onClick={ouvrirMiniature}
              >
                {miniature ? tr("Changer la miniature") : tr("Choisir une miniature")}
              </Bouton>
              {miniature && (
                <Bouton
                  variante="discret"
                  taille="petit"
                  onClick={() => majOption("miniature_id", undefined)}
                >
                  {tr("Retirer")}
                </Bouton>
              )}
            </div>
          )}
        </fieldset>
      )}

      {simulation && modifiable && (
        <label className="flex items-center gap-2 rounded-lg border border-dashed border-attention p-2 text-xs text-attention-pastel-texte">
          <input
            type="checkbox"
            checked={version.simulation_echec}
            onChange={(e) => maj({ simulation_echec: e.target.checked })}
            className="accent-encre"
          />
          Simuler un échec de publication sur {capacites.libelle} (test)
        </label>
      )}

      {verification.avertissements.length > 0 && (
        <ul className="space-y-1 text-xs text-attention-pastel-texte">
          {verification.avertissements.map((e, i) => (
            <li key={`a${i}`}>{tr(e)}</li>
          ))}
        </ul>
      )}
      <details className="text-xs text-texte-secondaire">
        <summary className="cursor-pointer font-medium">
          {tr("Règles {reseau}", { reseau: capacites.libelle })}
        </summary>
        <ul className="mt-1 list-inside list-disc space-y-0.5">
          {capacites.remarques.map((r) => (
            <li key={r}>{tr(r)}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

// Aperçu du réseau choisi : sélecteur de réseau, puis rendu fidèle (téléphone
// pour les formats verticaux).
function PanneauApercu({
  versions,
  onglet,
  setOnglet,
  parId,
  comptes,
  nomEntreprise,
}: {
  versions: VersionEditeur[];
  onglet: Reseau | null;
  setOnglet: (r: Reseau) => void;
  parId: Map<string, MediaClient>;
  comptes: Compte[];
  nomEntreprise: string;
}) {
  const tr = useT();
  const version =
    versions.find((v) => v.reseau === onglet) ?? versions[0] ?? null;
  return (
    <div className="rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)]">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-encre">
          {tr("Aperçu")}
        </h2>
        {version && (
          <span className="text-xs text-texte-secondaire">
            {tr(
              CAPACITES_PUBLICATION[version.reseau].formats[version.format]
                ?.libelle ?? "",
            )}
          </span>
        )}
      </div>
      {versions.length > 1 && (
        <div
          className="mb-4 flex flex-wrap gap-1.5"
          role="group"
          aria-label={tr("Réseau de l'aperçu")}
        >
          {versions.map((v) => (
            <button
              key={v.reseau}
              type="button"
              aria-pressed={version?.reseau === v.reseau}
              onClick={() => setOnglet(v.reseau)}
              className={classeFiltre(version?.reseau === v.reseau)}
            >
              <IconeReseau reseau={v.reseau} taille="mini" />
              {LIBELLE_RESEAU[v.reseau]}
            </button>
          ))}
        </div>
      )}
      {!version ? (
        <p className="rounded-lg border border-dashed border-bordure-forte p-8 text-center text-sm text-texte-secondaire">
          {tr("L'aperçu apparaît dès qu'un réseau est choisi.")}
        </p>
      ) : (
        <ApercuVersion
          version={version}
          parId={parId}
          comptes={comptes.filter((c) => c.canal === version.reseau)}
          nomEntreprise={nomEntreprise}
        />
      )}
      <p className="mt-3 text-[11px] text-texte-secondaire">
        {tr("Rendu indicatif : chaque application a ses propres marges et coupures de texte.")}
      </p>
    </div>
  );
}

function ApercuVersion({
  version,
  parId,
  comptes,
  nomEntreprise,
}: {
  version: VersionEditeur;
  parId: Map<string, MediaClient>;
  comptes: Compte[];
  nomEntreprise: string;
}) {
  const o = version.options;
  const compte = comptes.find((c) => c.id === version.channel_account_id);
  const apercuMedias: MediaApercu[] = version.medias.map((c) => {
    const m = parId.get(c.media_id);
    return {
      type: m?.type ?? "image",
      url: m
        ? (m.urls[c.format as FormatImage | "original"] ??
          m.urls.original ??
          null)
        : null,
    };
  });
  const miniature =
    typeof o.miniature_id === "string" ? parId.get(o.miniature_id) : undefined;
  // Compte LinkedIn : « (page) » ou « (profil) » ajouté au nom par lireContexteEditeur.
  const nomBrut = compte?.nom ?? nomEntreprise;
  const profilLinkedin =
    version.reseau === "linkedin" && /\(profil\)\s*$/.test(nomBrut);
  const nom = nomBrut.replace(/\s*\((page|profil)\)\s*$/, "");
  const titrePhotoTiktok =
    version.reseau === "tiktok" &&
    version.format === "photo" &&
    typeof o.titre === "string"
      ? o.titre
      : undefined;
  return (
    <Apercu
      reseau={version.reseau}
      format={version.format}
      texte={texteFinal(version.texte, version.hashtags)}
      medias={apercuMedias}
      nom={nom}
      profil={profilLinkedin}
      avatarUrl={compte?.avatarUrl ?? null}
      titre={
        version.reseau === "youtube" && typeof o.titre === "string"
          ? o.titre
          : titrePhotoTiktok
      }
      miniature={
        miniature
          ? {
              type: "image",
              url: miniature.urls["1.91:1"] ?? miniature.urls.original ?? null,
            }
          : undefined
      }
    />
  );
}

// Fiche d'une publication envoyée : statut, lien vers le post, erreur avec
// l'action à faire, suivi TikTok et statistiques par réseau.
function Resultats({
  publicationId,
  versions,
}: {
  publicationId: string;
  versions: VersionEditeur[];
}) {
  const router = useRouter();
  const tr = useT();
  const langue = useLangue();
  const [erreur, setErreur] = useState<string | null>(null);
  const [renvoi, setRenvoi] = useState(false);
  async function renvoyerEnBrouillon() {
    setRenvoi(true);
    const r = await ecrireDashboard("publication.renvoyerTiktokBrouillon", { id: publicationId });
    setRenvoi(false);
    if (!r.ok) return notifier.erreur(r.error);
    notifier.succes("Renvoyée en brouillon dans l'application TikTok");
    router.refresh();
  }
  async function confirmer(versionId: string) {
    setErreur(null);
    const r = await ecrireDashboard("publication.confirmer", {
      versionId,
      id: publicationId,
    });
    if (!r.ok) return setErreur(r.error);
    router.refresh();
  }
  return (
    <section className="rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)] sm:p-5">
      <h2 className="font-display text-lg font-semibold text-encre">
        {tr("Sur les réseaux")}
      </h2>
      <ul className="mt-3 grid gap-3 md:grid-cols-2">
        {versions.map((v) => (
          <li
            key={v.reseau}
            className="space-y-2 rounded-lg border border-bordure p-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2">
              <IconeReseau reseau={v.reseau} />
              <span className="font-medium text-encre">
                {LIBELLE_RESEAU[v.reseau]}
              </span>
              {v.statut && (
                <Pastille ton={TON_STATUT_PUBLICATION[v.statut]}>
                  {tr(LIBELLE_STATUT_PUBLICATION[v.statut])}
                  {v.statut === "publie" && v.simulation ? tr(" (simulation)") : ""}
                </Pastille>
              )}
              {v.lien_publie && (
                <a
                  href={v.lien_publie}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto inline-flex min-h-8 items-center gap-1 rounded-lg border border-bordure-forte px-2.5 text-xs font-medium text-encre hover:bg-brume"
                >
                  {v.reseau === "youtube" ? tr("Voir la vidéo") : tr("Voir le post")}{" "}
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
            {v.publie_le && v.statut === "publie" && (
              <p className="text-xs text-texte-secondaire">
                {tr("Publiée le {date}", { date: v.publie_le })}
              </p>
            )}
            {v.reseau === "tiktok" &&
              v.options.mode_tiktok === "direct" &&
              v.statut &&
              ["planifie", "en_cours", "publie"].includes(v.statut) && (
                <p className="text-xs text-texte-secondaire" role="status">
                  {v.statut === "planifie"
                    ? "Envoi à TikTok à l'heure prévue : le contenu pourra ensuite mettre quelques minutes à être traité et à apparaître sur votre profil TikTok."
                    : "Contenu envoyé à TikTok : il peut mettre quelques minutes à être traité et à apparaître sur votre profil TikTok."}
                  {v.suivi?.statut && SUIVI_TIKTOK[v.suivi.statut] && (
                    <>
                      {" "}
                      {SUIVI_TIKTOK[v.suivi.statut]} (
                      <span suppressHydrationWarning>
                        {formaterReleve(v.suivi.releve_le)}
                      </span>
                      ).
                    </>
                  )}
                </p>
              )}
            {v.erreur && (
              <p className="rounded-md bg-erreur-pastel p-2 text-xs text-erreur-pastel-texte">
                <ErreurAvecAction
                  reseau={v.reseau}
                  erreur={v.erreur}
                  codeErreur={v.code_erreur}
                />
                {v.statut === "planifie" && v.tentatives ? (
                  <span className="block">
                    {tr("Nouvelle tentative prévue ({n}/3).", { n: v.tentatives })}
                  </span>
                ) : null}
              </p>
            )}
            {renvoiTiktokBrouillonPossible(v) && (
              <div className="space-y-2 rounded-md bg-brume p-2 text-xs text-texte-secondaire">
                <p>
                  Vous pouvez la renvoyer en mode brouillon : elle arrivera dans la boîte de réception de l&apos;application TikTok, où vous choisirez sa visibilité et la publierez.
                </p>
                <Bouton
                  variante="principal"
                  taille="petit"
                  etat={renvoi ? "encours" : "repos"}
                  libelleEncours="Envoi…"
                  onClick={renvoyerEnBrouillon}
                >
                  Renvoyer en brouillon TikTok
                </Bouton>
              </div>
            )}
            {v.statut === "attente_confirmation" && v.id && (
              <div className="rounded-md bg-attention-pastel p-2 text-xs text-attention-pastel-texte">
                {v.reseau === "tiktok" &&
                  v.suivi?.statut === "SEND_TO_USER_INBOX" && (
                    <>
                      TikTok confirme avoir envoyé la notification (
                      <span suppressHydrationWarning>
                        {formaterReleve(v.suivi.releve_le)}
                      </span>
                      ) : dans l&apos;application TikTok, ouvrez la Boîte de
                      réception et ses notifications pour finaliser la
                      publication. Ensuite,{" "}
                    </>
                  )}
                {!(
                  v.reseau === "tiktok" &&
                  v.suivi?.statut === "SEND_TO_USER_INBOX"
                ) && (
                  <>
                    Ouvrez l&apos;application {LIBELLE_RESEAU[v.reseau]} pour
                    confirmer la publication, puis{" "}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => confirmer(v.id!)}
                  className="font-medium underline"
                >
                  indiquez que c&apos;est fait
                </button>
                .
              </div>
            )}
            {v.statistiques ? (
              <dl className="grid grid-cols-4 gap-2 border-t border-bordure pt-2">
                {(
                  [
                    [tr("Vues"), v.statistiques.vues],
                    [tr("Portée"), v.statistiques.portee],
                    [tr("Réactions"), v.statistiques.reactions],
                    [tr("Commentaires"), v.statistiques.commentaires],
                  ] as const
                ).map(([k, n]) => (
                  <div key={k}>
                    <dt className="text-[11px] text-texte-secondaire">{k}</dt>
                    <dd className="font-display text-base font-semibold tabular-nums text-encre">
                      {n === null ? "—" : n.toLocaleString(localeDe(langue))}
                    </dd>
                  </div>
                ))}
                <p
                  className="col-span-4 text-[11px] text-texte-secondaire"
                  suppressHydrationWarning
                >
                  {formaterReleve(v.statistiques.releve_le, langue)}
                  {v.simulation ? tr(" · valeurs simulées") : ""}
                </p>
              </dl>
            ) : (
              v.statut === "publie" && (
                <p className="text-[11px] text-texte-secondaire">
                  {v.reseau === "tiktok"
                    ? "Statistiques TikTok non relevées par AkilAI."
                    : tr("Statistiques relevées toutes les 6 heures pendant 30 jours.")}
                </p>
              )
            )}
          </li>
        ))}
      </ul>
      {erreur && <p className="mt-2 text-sm text-erreur">{erreur}</p>}
    </section>
  );
}

function formaterReleve(iso: string, langue: Langue = "fr") {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : traduire(langue, "relevé le {date}", { date: d.toLocaleString(localeDe(langue), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) });
}

// Choix d'un média : médiathèque (filtrée selon le format) ou import direct
// depuis l'appareil ; le média importé apparaît en tête une fois prêt.
function SelecteurMedias({
  titre,
  medias,
  choisir,
  fermer,
  dossiers = [],
}: {
  titre: string;
  medias: MediaClient[];
  choisir: (m: MediaClient) => void;
  fermer: () => void;
  dossiers?: DossierMedia[];
}) {
  // Parcours des dossiers (sans étiquette choisie) ; une étiquette cherche
  // dans tous les dossiers.
  const tr = useT();
  const avecDossiers = dossiers.length > 0;
  const [courant, setCourant] = useState<string | null>(null);
  const router = useRouter();
  const selecteur = useRef<HTMLInputElement>(null);
  const [etiquette, setEtiquette] = useState<string | null>(null);
  const [envois, setEnvois] = useState<Envoi[]>([]);
  const [importes, setImportes] = useState<string[]>([]);
  const etiquettes = [...new Set(medias.flatMap((m) => m.etiquettes))].sort();
  const filtres = etiquette
    ? medias.filter((m) => m.etiquettes.includes(etiquette))
    : avecDossiers
      ? medias.filter((m) => importes.includes(m.id) || (m.dossierId ?? null) === courant)
      : medias;
  const liste = [
    ...filtres.filter((m) => importes.includes(m.id)),
    ...filtres.filter((m) => !importes.includes(m.id)),
  ];
  const dossiersIci = avecDossiers && !etiquette ? sousDossiers(dossiers, courant) : [];

  async function importer(fichiers: FileList | null) {
    if (!fichiers || fichiers.length === 0) return;
    const l = [...fichiers];
    setEnvois(l.map((f) => ({ nom: f.name, etat: "envoi" })));
    for (const [i, f] of l.entries()) {
      const id = await importerFichier(
        f,
        [],
        (etat, message) =>
          setEnvois((e) =>
            e.map((x, j) => (j === i ? { ...x, etat, message } : x)),
          ),
        avecDossiers ? courant : null,
      );
      if (id) setImportes((x) => [id, ...x]);
    }
    if (selecteur.current) selecteur.current.value = "";
    router.refresh();
  }

  return (
    <Modale
      ouvert
      titre={titre}
      description={tr("Choisissez dans la médiathèque ou importez depuis votre appareil. Les photos sont recadrées aux formats des réseaux.")}
      onFermer={fermer}
      largeur="lg"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Bouton
            variante="secondaire"
            taille="petit"
            onClick={() => selecteur.current?.click()}
            icone={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            {tr("Importer depuis l'appareil")}
          </Bouton>
          <input
            ref={selecteur}
            type="file"
            multiple
            accept={TYPES_ACCEPTES}
            className="hidden"
            onChange={(e) => importer(e.target.files)}
          />
          {etiquettes.map((e) => (
            <button
              key={e}
              type="button"
              aria-pressed={etiquette === e}
              onClick={() => setEtiquette(etiquette === e ? null : e)}
              className={classeFiltre(etiquette === e)}
            >
              #{e}
            </button>
          ))}
        </div>
        {avecDossiers && !etiquette && <FilAriane dossiers={dossiers} courant={courant} onAller={setCourant} />}
        {dossiersIci.length > 0 && (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label={tr("Dossiers")}>
            {dossiersIci.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => setCourant(d.id)}
                  className="flex w-full items-center gap-2 rounded-lg border border-bordure bg-carte px-3 py-2.5 text-left text-sm text-encre hover:border-bordure-forte focus-visible:outline-2 focus-visible:outline-bleu"
                >
                  <Folder className="h-4 w-4 shrink-0 text-bleu-texte" aria-hidden="true" />
                  <span className="truncate">{d.nom}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <ListeEnvois envois={envois} />
        {envois.some((e) => e.etat === "termine") && (
          <p className="text-xs text-texte-secondaire">
            {tr("Fichier importé : touchez-le ci-dessous pour l'ajouter.")}
          </p>
        )}
        {liste.length === 0 ? (
          dossiersIci.length > 0 ? null : (
          <p className="p-6 text-center text-sm text-texte-secondaire">
            {avecDossiers && courant ? tr("Aucun média adapté à ce format dans ce dossier.") : tr("Aucun média adapté à ce format pour l’instant : importez-en un.")}
          </p>
          )
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {liste.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => choisir(m)}
                  className={`relative block w-full overflow-hidden rounded-lg border hover:border-encre focus-visible:outline-2 focus-visible:outline-bleu ${importes.includes(m.id) ? "border-bleu ring-2 ring-bleu/30" : "border-bordure"}`}
                >
                  <Vignette media={m} className="aspect-square w-full" />
                  {m.type === "video" && (
                    <span className="absolute bottom-1 left-1 rounded bg-encre/75 px-1 text-[10px] text-white">
                      {dureeLisible(m.dureeSecondes)}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modale>
  );
}
