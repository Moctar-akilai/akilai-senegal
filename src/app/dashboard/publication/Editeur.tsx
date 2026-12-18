"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ExternalLink, ImagePlus, X } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { CAPACITES_PUBLICATION, CONFIDENTIALITES_YOUTUBE, FORMATS_IMAGE } from "@/lib/canaux/publication/capacites";
import { RESEAUX, type ChoixMedia, type FormatImage, type FormatMedia, type FormatPublication, type MediaPublication, type Reseau, type StatutPublication } from "@/lib/canaux/publication/types";
import {
  COULEUR_RESEAU,
  COULEUR_STATUT,
  FORMAT_PAR_DEFAUT,
  LIBELLE_RESEAU,
  LIBELLE_STATUT,
  lireHashtags,
  longueur,
  texteFinal,
  verifierVersion,
  avertissementFormatYoutube,
  ecartsCreateurTiktok,
} from "@/lib/publication/regles";
import type { MediaClient } from "./donnees";
import { Apercu, type MediaApercu } from "./Apercu";
import { BandeauSimulation } from "./BandeauSimulation";
import { DeclarationTiktok, estContenuDeMarque, OptionsTiktok } from "./OptionsTiktok";
import { AvatarCompte } from "../AvatarCompte";
import { useInfosTiktok, type EtatTiktok } from "./useInfosTiktok";
import { dureeLisible, Vignette } from "./medias/Mediatheque";
import { lienYoutubeStudio, MESSAGE_YOUTUBE_ENVOYEE } from "@/lib/publication/verrou-youtube";

// Éditeur de publication : texte commun, puis une version par réseau
// (format, compte, texte adapté avec compteur, hashtags, médias de la
// bibliothèque, options propres au réseau), aperçu, date dans le fuseau de
// l'entreprise et vérifications avant planification. Puis circuit de
// validation, résultats par réseau et historique.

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
  tentatives?: number;
  simulation?: boolean;
  statistiques?: { portee: number | null; reactions: number | null; commentaires: number | null; vues: number | null; releve_le: string } | null;
  // Dernier état relu chez le réseau (TikTok).
  suivi?: { statut: string | null; raison: string | null; releve_le: string } | null;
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

export type EvenementHistorique = { action: string; commentaire: string | null; date: string };

// avatarUrl : avatar stocké chez nous (URL signée), jamais l'URL du réseau.
type Compte = { id: string; canal: string; nom: string; avatarUrl: string | null };

const LIBELLE_ACTION: Record<string, string> = {
  demande: "Envoyée à valider",
  validation: "Validée",
  refus: "Refusée",
  planification: "Planifiée",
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

const MODIFIABLES: StatutPublication[] = ["brouillon", "a_valider", "planifie", "echec"];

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
}: {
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
  const publication = nouvelle ? null : publicationInitiale;
  const statut = publication?.statut ?? "brouillon";
  const modifiable = !videoYoutube && (MODIFIABLES.includes(statut) || reprenable);
  const [titre, setTitre] = useState(publication?.titre ?? "");
  const [texteCommun, setTexteCommun] = useState(publication?.texte_commun ?? "");
  const [theme, setTheme] = useState(publication?.theme ?? "");
  const [date, setDate] = useState(publicationInitiale?.date ?? "");
  const [heure, setHeure] = useState(publicationInitiale?.heure ?? "10:00");
  const [versions, setVersions] = useState<VersionEditeur[]>(versionsInitiales);
  const [onglet, setOnglet] = useState<Reseau | null>(versionsInitiales[0]?.reseau ?? null);
  const [synchro, setSynchro] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(versionsInitiales.map((v) => [v.reseau, v.texte === (publication?.texte_commun ?? "")]))
  );
  const [choixMedias, setChoixMedias] = useState<Reseau | "miniature" | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [refus, setRefus] = useState("");
  const [modifie, setModifie] = useState(false);

  const mediasPrets = medias.filter((m) => m.statut === "pret");
  const carteMedias = useMemo(
    () =>
      new Map<string, MediaPublication>(
        mediasPrets.map((m) => [m.id, { id: m.id, type: m.type, typeMime: m.typeMime, tailleOctets: m.tailleOctets, largeur: m.largeur, hauteur: m.hauteur, dureeSecondes: m.dureeSecondes, formats: m.formats }])
      ),
    [mediasPrets]
  );
  const parId = useMemo(() => new Map(medias.map((m) => [m.id, m])), [medias]);
  // Publication directe TikTok : réglages du compte de destination relus chez
  // TikTok (creator_info) ; tant qu'ils ne sont pas lus, ou si TikTok refuse,
  // l'envoi est bloqué.
  const versionTiktok = versions.find((v) => v.reseau === "tiktok");
  const tiktokDirect = versionTiktok?.options.mode_tiktok === "direct";
  const etatTiktok = useInfosTiktok(tiktokDirect ? (versionTiktok?.channel_account_id ?? null) : null);
  const dureeTiktok = versionTiktok?.medias.map((c) => parId.get(c.media_id)).find((m) => m?.type === "video")?.dureeSecondes ?? null;
  const erreursTiktok = !tiktokDirect || !etatTiktok ? [] : etatTiktok.erreur ? [etatTiktok.erreur] : etatTiktok.infos ? ecartsCreateurTiktok(versionTiktok!.options, etatTiktok.infos, dureeTiktok) : [];
  const verifications = Object.fromEntries(
    versions.map((v) => {
      // La déclaration TikTok est acceptée par le clic sur le bouton d'envoi,
      // juste sous le texte de déclaration (consentement enregistré à ce moment).
      const r = verifierVersion(v.reseau === "tiktok" ? { ...v, options: { ...v.options, consentement_tiktok: true } } : v, carteMedias);
      return [v.reseau, v.reseau === "tiktok" ? { ...r, erreurs: [...erreursTiktok, ...r.erreurs] } : r];
    })
  );
  const chargementTiktok = !!etatTiktok?.chargement;
  // Raison pour laquelle « Planifier » / « Envoyer à valider » / « Valider »
  // est désactivé : au survol (ordinateur) et en texte visible sous les
  // boutons (téléphone).
  const premiereErreur = versions.flatMap((v) => verifications[v.reseau].erreurs.map((e) => (e.includes(LIBELLE_RESEAU[v.reseau]) ? e : `${LIBELLE_RESEAU[v.reseau]} : ${e}`)))[0];
  const raisonEnvoi =
    versions.length === 0
      ? "Choisissez au moins un réseau."
      : chargementTiktok
        ? "Vérification du compte TikTok en cours…"
        : !date
          ? "Choisissez la date de publication."
          : (premiereErreur ?? null);
  const raisonValidation = chargementTiktok ? "Vérification du compte TikTok en cours…" : erreursTiktok[0] ? `TikTok : ${erreursTiktok[0]}` : null;
  const erreursTotales = Object.values(verifications).reduce((n, r) => n + r.erreurs.length, 0) + (date ? 0 : 1);
  const version = versions.find((v) => v.reseau === onglet) ?? null;

  function maj(reseau: Reseau, changement: Partial<VersionEditeur>) {
    setModifie(true);
    setVersions((l) => l.map((v) => (v.reseau === reseau ? { ...v, ...changement } : v)));
  }
  function majOption(reseau: Reseau, cle: string, valeur: unknown) {
    majOptions(reseau, { [cle]: valeur });
  }
  function majOptions(reseau: Reseau, changements: Record<string, unknown>) {
    setModifie(true);
    setVersions((l) => l.map((v) => (v.reseau === reseau ? { ...v, options: { ...v.options, ...changements } } : v)));
  }
  function changerTexteCommun(t: string) {
    setModifie(true);
    setTexteCommun(t);
    setVersions((l) => l.map((v) => (synchro[v.reseau] ? { ...v, texte: t } : v)));
  }
  function basculerReseau(r: Reseau) {
    setModifie(true);
    if (versions.some((v) => v.reseau === r)) {
      const reste = versions.filter((v) => v.reseau !== r);
      setVersions(reste);
      if (onglet === r) setOnglet(reste[0]?.reseau ?? null);
    } else {
      setVersions([...versions, versionVide(r, texteCommun)].sort((a, b) => RESEAUX.indexOf(a.reseau) - RESEAUX.indexOf(b.reseau)));
      setSynchro((s) => ({ ...s, [r]: true }));
      setOnglet(r);
    }
  }
  function ajouterMedia(m: MediaClient) {
    if (choixMedias === "miniature") {
      majOption("youtube", "miniature_id", m.id);
    } else if (choixMedias) {
      const v = versions.find((x) => x.reseau === choixMedias)!;
      const regle = CAPACITES_PUBLICATION[v.reseau].formats[v.format];
      const format: FormatMedia = m.type === "image" ? (regle?.formatImage ?? "4:5") : "original";
      maj(v.reseau, { medias: [...v.medias, { media_id: m.id, format }] });
    }
    setChoixMedias(null);
  }

  async function enregistrer(liste: VersionEditeur[] = versions): Promise<string | null> {
    const r = await ecrireDashboard<{ id: string }>("publication.enregistrer", {
      id: publication?.id,
      titre,
      texteCommun,
      theme,
      date: date || null,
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

  async function action(nom: string, payload: Record<string, unknown> = {}, succes = "Enregistré.", liste?: VersionEditeur[]) {
    setOccupe(true);
    setMessage(null);
    try {
      let id = publication?.id ?? null;
      if (nom === "enregistrer" || (nom === "publication.envoyer" && (modifie || !id || liste))) {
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
      if (nom === "publication.supprimer") router.push("/dashboard/publication");
      else if (id && !publication) router.push(`/dashboard/publication/${id}`);
      else router.refresh();
    } finally {
      setOccupe(false);
    }
  }

  const bouton = "rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50";
  const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-argile-forte disabled:bg-sable";

  return (
    <div className="space-y-5">
      {simulation && <BandeauSimulation />}

      {publication && (
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${COULEUR_STATUT[statut]}`}>{LIBELLE_STATUT[statut]}</span>
          {statut === "planifie" && <span className="text-xs text-texte-secondaire">Validée : elle partira automatiquement à l&apos;heure prévue.</span>}
        </div>
      )}
      {publication?.refus_commentaire && statut === "brouillon" && (
        <p className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">
          <strong>Refusée :</strong> {publication.refus_commentaire}
        </p>
      )}
      {videoYoutube && statut !== "publie" && statut !== "annule" && (
        <div role="status" className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
          <p>{MESSAGE_YOUTUBE_ENVOYEE}</p>
          <a href={lienYoutubeStudio(videoYoutube)} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block font-medium underline">
            Ouvrir la vidéo dans YouTube Studio
          </a>
        </div>
      )}
      {!modifiable && !(videoYoutube && statut !== "publie" && statut !== "annule") && (
        <p className="rounded-lg bg-neutre-pastel p-3 text-sm text-neutre-pastel-texte">
          Cette publication ne peut plus être modifiée ({LIBELLE_STATUT[statut].toLowerCase()}).
        </p>
      )}
      {modifiable && statut !== "brouillon" && (
        <p className="text-xs text-texte-secondaire">Toute modification du contenu la repasse en brouillon : elle devra être validée à nouveau.</p>
      )}

      <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4">
        <h2 className="font-medium text-encre">Contenu commun</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="text-texte-secondaire">Titre (pour vous, non publié)</span>
            <input value={titre} onChange={(e) => { setTitre(e.target.value); setModifie(true); }} maxLength={120} disabled={!modifiable} className={champ} />
          </label>
          <label className="block text-sm">
            <span className="text-texte-secondaire">Thème</span>
            <input
              value={theme}
              onChange={(e) => { setTheme(e.target.value); setModifie(true); }}
              list="themes-publication"
              maxLength={60}
              placeholder="promotion, nouveauté, conseil…"
              disabled={!modifiable}
              className={champ}
            />
            <datalist id="themes-publication">
              {["promotion", "nouveauté", "conseil", "coulisses", "événement", "témoignage"].map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
        </div>
        <label className="block text-sm">
          <span className="text-texte-secondaire">Texte commun (repris par chaque réseau, adaptable ensuite)</span>
          <textarea value={texteCommun} onChange={(e) => changerTexteCommun(e.target.value)} rows={5} disabled={!modifiable} className={champ} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="text-texte-secondaire">Date de publication</span>
            <input type="date" value={date} min={aujourdhui} onChange={(e) => { setDate(e.target.value); setModifie(true); }} disabled={!modifiable} className={champ} />
          </label>
          <label className="block text-sm">
            <span className="text-texte-secondaire">Heure ({fuseauLibelle})</span>
            <input type="time" value={heure} onChange={(e) => { setHeure(e.target.value); setModifie(true); }} disabled={!modifiable} className={champ} />
          </label>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-medium text-encre">Réseaux</h2>
        <div className="flex flex-wrap gap-2">
          {reseaux.map((r) => {
            const actif = versions.some((v) => v.reseau === r);
            return (
              <button
                key={r}
                type="button"
                disabled={!modifiable}
                onClick={() => basculerReseau(r)}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${actif ? `${COULEUR_RESEAU[r].fond} ${COULEUR_RESEAU[r].texte} border-transparent font-medium` : "border-bordure bg-carte text-texte-secondaire"}`}
                aria-pressed={actif}
              >
                <span className={`h-2.5 w-2.5 rounded-full ${COULEUR_RESEAU[r].point}`} aria-hidden="true" />
                {LIBELLE_RESEAU[r]}
              </button>
            );
          })}
        </div>

        {versions.length > 0 && (
          <div className="flex gap-1 overflow-x-auto border-b border-bordure">
            {versions.map((v) => {
              const n = verifications[v.reseau]?.erreurs.length ?? 0;
              return (
                <button
                  key={v.reseau}
                  type="button"
                  onClick={() => setOnglet(v.reseau)}
                  className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${onglet === v.reseau ? "border-argile-forte font-medium text-encre" : "border-transparent text-texte-secondaire"}`}
                >
                  {LIBELLE_RESEAU[v.reseau]}
                  {n > 0 ? <AlertTriangle className="h-3.5 w-3.5 text-erreur" aria-label={`${n} problème(s)`} /> : <CheckCircle2 className="h-3.5 w-3.5 text-succes" aria-label="Prêt" />}
                </button>
              );
            })}
          </div>
        )}

        {version && (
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
            comptes={comptes.filter((c) => c.canal === version.reseau)}
            parId={parId}
            simulation={simulation}
            nomEntreprise={nomEntreprise}
            ouvrirMedias={() => setChoixMedias(version.reseau)}
            ouvrirMiniature={() => setChoixMedias("miniature")}
          />
        )}
      </section>

      {publication && versions.some((v) => v.statut && v.statut !== "brouillon" && v.statut !== "a_valider") && (
        <Resultats publicationId={publication.id} versions={versions} />
      )}

      {message && <p className={`text-sm ${message.ok ? "text-succes" : "text-erreur"}`} role="status">{message.texte}</p>}

      <div className="sticky bottom-0 -mx-4 flex flex-wrap gap-2 border-t border-bordure bg-sable/95 px-4 py-3 backdrop-blur lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0">
        {tiktokDirect && (statut === "brouillon" || statut === "echec" || statut === "a_valider") && <DeclarationTiktok contenuDeMarque={estContenuDeMarque(versionTiktok!.options)} />}
        {modifiable && (
          <button type="button" disabled={occupe || versions.length === 0} onClick={() => action("enregistrer", {}, "Brouillon enregistré.")} className={`${bouton} border border-bordure bg-carte text-encre`}>
            Enregistrer
          </button>
        )}
        {(statut === "brouillon" || statut === "echec") && !(statut === "echec" && publication?.validee_le && !modifie) && (
          <span title={raisonEnvoi ?? undefined} className="inline-flex">
          <button
            type="button"
            aria-describedby={raisonEnvoi ? "raison-blocage" : undefined}
            disabled={occupe || !!raisonEnvoi}
            onClick={() => {
              const succes = validationRequise ? "Envoyée à valider." : "Publication planifiée.";
              if (!tiktokDirect) return action("publication.envoyer", {}, succes);
              // Clic sous la déclaration TikTok : consentement enregistré avec la version.
              const liste = versions.map((v) => (v.reseau === "tiktok" ? { ...v, options: { ...v.options, consentement_tiktok: true } } : v));
              return action("publication.envoyer", {}, `${succes} ${MESSAGE_DELAI_TIKTOK}`, liste);
            }}
            className={`${bouton} bg-argile-forte text-white hover:bg-argile disabled:pointer-events-none`}
          >
            {validationRequise ? "Envoyer à valider" : "Planifier"}
          </button>
          </span>
        )}
        {statut === "a_valider" && !modifie && (
          <>
            <span title={raisonValidation ?? undefined} className="inline-flex">
              <button
                type="button"
                aria-describedby={raisonValidation ? "raison-blocage" : undefined}
                disabled={occupe || !!raisonValidation}
                onClick={() => action("publication.valider", {}, `Publication validée et planifiée.${tiktokDirect ? ` ${MESSAGE_DELAI_TIKTOK}` : ""}`)}
                className={`${bouton} bg-succes text-white disabled:pointer-events-none`}
              >
                Valider
              </button>
            </span>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <input value={refus} onChange={(e) => setRefus(e.target.value)} placeholder="Ce qui doit changer (obligatoire pour refuser)" className={`${champ} sm:w-80`} maxLength={1000} />
              <button type="button" disabled={occupe || !refus.trim()} onClick={() => action("publication.refuser", { commentaire: refus }, "Publication refusée.")} className={`${bouton} border border-erreur text-erreur`}>
                Refuser
              </button>
            </div>
          </>
        )}
        {statut === "echec" && publication?.validee_le && !modifie && (
          <button type="button" disabled={occupe} onClick={() => action("publication.reessayer", {}, "Nouvelle tentative planifiée.")} className={`${bouton} bg-argile-forte text-white`}>
            Réessayer maintenant
          </button>
        )}
        {publication && !videoYoutube && (["brouillon", "a_valider", "planifie", "echec", "attente_confirmation"].includes(statut) || reprenable) && (
          <button type="button" disabled={occupe} onClick={() => confirm("Annuler cette publication ? Rien ne sera publié.") && action("publication.annuler", {}, "Publication annulée.")} className={`${bouton} text-texte-secondaire hover:text-erreur`}>
            Annuler la publication
          </button>
        )}
        {publication && ["brouillon", "annule"].includes(statut) && (
          <button type="button" disabled={occupe} onClick={() => confirm("Supprimer définitivement cette publication ?") && action("publication.supprimer", {}, "Supprimée.")} className={`${bouton} text-erreur`}>
            Supprimer
          </button>
        )}
        {modifiable && (statut === "a_valider" && !modifie ? raisonValidation : statut === "brouillon" || statut === "echec" ? raisonEnvoi : null) && (
          <p id="raison-blocage" className={`w-full text-xs ${chargementTiktok ? "text-texte-secondaire" : "text-erreur"}`}>
            {statut === "a_valider" && !modifie ? raisonValidation : raisonEnvoi}
            {!chargementTiktok && erreursTotales > 1 ? " (d'autres points sont signalés dans les onglets)" : ""}
          </p>
        )}
      </div>

      {historique.length > 0 && (
        <section className="rounded-lg border border-bordure bg-carte p-4">
          <h2 className="font-medium text-encre">Historique de validation</h2>
          <ol className="mt-2 space-y-2 text-sm">
            {historique.map((h, i) => (
              <li key={i} className="flex flex-col sm:flex-row sm:gap-3">
                <span className="shrink-0 text-xs tabular-nums text-texte-secondaire sm:w-40">{h.date}</span>
                <span className="text-encre">
                  {LIBELLE_ACTION[h.action] ?? h.action}
                  {h.commentaire && <span className="text-texte-secondaire"> — {h.commentaire}</span>}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {choixMedias && (
        <SelecteurMedias
          medias={mediasPrets.filter((m) => {
            if (choixMedias === "miniature") return m.type === "image";
            const v = versions.find((x) => x.reseau === choixMedias)!;
            const regle = CAPACITES_PUBLICATION[v.reseau].formats[v.format];
            return (m.type === "image" && regle?.images) || (m.type === "video" && regle?.videos);
          })}
          choisir={ajouterMedia}
          fermer={() => setChoixMedias(null)}
        />
      )}
    </div>
  );
}

function Compteur({ n, max }: { n: number; max: number }) {
  return <span className={`text-xs tabular-nums ${n > max ? "font-medium text-erreur" : n > max * 0.9 ? "text-attention" : "text-texte-secondaire"}`}>{n.toLocaleString("fr-FR")} / {max.toLocaleString("fr-FR")}</span>;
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
  nomEntreprise,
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
  nomEntreprise: string;
  ouvrirMedias: () => void;
  ouvrirMiniature: () => void;
}) {
  const capacites = CAPACITES_PUBLICATION[version.reseau];
  const regle = capacites.formats[version.format]!;
  const [hashtagsTexte, setHashtagsTexte] = useState(version.hashtags.map((h) => `#${h}`).join(" "));
  const final = texteFinal(version.texte, version.hashtags);
  const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-argile-forte disabled:bg-sable";
  const o = version.options;
  const compte = comptes.find((c) => c.id === version.channel_account_id);

  const apercuMedias: MediaApercu[] = version.medias.map((c) => {
    const m = parId.get(c.media_id);
    return { type: m?.type ?? "image", url: m ? (m.urls[c.format as FormatImage | "original"] ?? m.urls.original ?? null) : null };
  });
  const miniature = typeof o.miniature_id === "string" ? parId.get(o.miniature_id) : undefined;
  // YouTube choisit lui-même Short ou vidéo classique d'après les
  // proportions et la durée du fichier : on prévient, sans bloquer.
  const avertissementYoutube =
    version.reseau === "youtube" && version.medias[0] ? avertissementFormatYoutube(version.format, parId.get(version.medias[0].media_id)) : null;

  function deplacer(i: number, sens: -1 | 1) {
    const l = [...version.medias];
    const j = i + sens;
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    maj({ medias: l });
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-sm">
              <span className="text-texte-secondaire">Format</span>
              <select value={version.format} disabled={!modifiable} onChange={(e) => maj({ format: e.target.value as FormatPublication })} className={champ}>
                {Object.entries(capacites.formats).map(([f, r]) => (
                  <option key={f} value={f}>
                    {r!.libelle}
                  </option>
                ))}
              </select>
            </label>
            {avertissementYoutube && (
              <p role="status" className="mt-1.5 rounded-lg bg-attention-pastel px-2.5 py-2 text-xs text-attention-pastel-texte">
                {avertissementYoutube}
              </p>
            )}
          </div>
          <label className="block text-sm">
            <span className="text-texte-secondaire">Compte</span>
            {comptes.length > 0 ? (
              <select value={version.channel_account_id ?? ""} disabled={!modifiable} onChange={(e) => maj({ channel_account_id: e.target.value || null })} className={champ}>
                <option value="">Choisir…</option>
                {comptes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nom}
                  </option>
                ))}
              </select>
            ) : (
              <span className="block rounded-lg border border-dashed border-bordure px-3 py-2 text-xs text-texte-secondaire">
                {simulation ? (
                  "Aucun compte connecté : publication simulée."
                ) : version.reseau === "facebook" || version.reseau === "instagram" ? (
                  `Publication ${capacites.libelle} bientôt disponible.`
                ) : (
                  <>
                    Aucun compte {capacites.libelle} connecté.{" "}
                    <Link href="/dashboard/parametres#publication" className="underline">
                      Connecter
                    </Link>
                  </>
                )}
              </span>
            )}
            {compte && (
              <span className="mt-1.5 flex items-center gap-2 text-xs text-texte-secondaire">
                <AvatarCompte url={compte.avatarUrl} nom={compte.nom} canal={compte.canal} taille={24} />
                <span className="truncate">{compte.nom}</span>
              </span>
            )}
          </label>
        </div>

        {!regle.sansTexte && (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm text-texte-secondaire">Texte {capacites.libelle}</span>
              <Compteur n={longueur(final)} max={capacites.texteMax} />
            </div>
            <textarea
              value={version.texte}
              disabled={!modifiable}
              onChange={(e) => {
                setSynchro(false);
                maj({ texte: e.target.value });
              }}
              rows={version.reseau === "linkedin" ? 7 : 5}
              className={champ}
            />
            <label className="flex items-center gap-2 text-xs text-texte-secondaire">
              <input type="checkbox" checked={synchro} disabled={!modifiable} onChange={(e) => setSynchro(e.target.checked)} className="accent-argile-forte" />
              Suivre le texte commun
            </label>
          </div>
        )}

        {!regle.sansTexte && (
          <label className="block text-sm">
            <span className="flex items-center justify-between text-texte-secondaire">
              Hashtags <span className="text-xs">{version.hashtags.length} / {capacites.hashtagsMax}</span>
            </span>
            <input
              value={hashtagsTexte}
              disabled={!modifiable}
              onChange={(e) => {
                setHashtagsTexte(e.target.value);
                maj({ hashtags: lireHashtags(e.target.value) });
              }}
              placeholder="#promo #dakar"
              className={champ}
            />
          </label>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm text-texte-secondaire">
              Médias ({version.medias.length}/{regle.maxMedias}
              {regle.videos && regle.dureeMax ? ` · vidéo de ${dureeLisible(regle.dureeMin ?? 0)} à ${dureeLisible(regle.dureeMax)}` : ""})
            </span>
            {modifiable && version.medias.length < regle.maxMedias && (
              <button type="button" onClick={ouvrirMedias} className="inline-flex items-center gap-1 text-sm font-medium text-encre underline">
                <ImagePlus className="h-4 w-4" aria-hidden="true" /> Ajouter
              </button>
            )}
          </div>
          {version.medias.length === 0 ? (
            <p className="rounded-lg border border-dashed border-bordure p-4 text-center text-xs text-texte-secondaire">
              Aucun média. Format conseillé pour les photos : {FORMATS_IMAGE[regle.formatImage].libelle}.
            </p>
          ) : (
            <ul className="space-y-2">
              {version.medias.map((c, i) => {
                const m = parId.get(c.media_id);
                return (
                  <li key={`${c.media_id}-${i}`} className="flex items-center gap-3 rounded-lg border border-bordure bg-carte p-2">
                    {m ? <Vignette media={m} className="h-14 w-14 shrink-0 rounded" /> : <div className="h-14 w-14 shrink-0 rounded bg-bordure" />}
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="truncate text-encre">{m?.nomFichier ?? "Média supprimé"}</p>
                      {m?.type === "image" ? (
                        <select
                          value={c.format}
                          disabled={!modifiable}
                          onChange={(e) => maj({ medias: version.medias.map((x, j) => (j === i ? { ...x, format: e.target.value as FormatMedia } : x)) })}
                          className="mt-1 rounded border border-bordure bg-carte px-1 py-0.5"
                          aria-label="Format de la photo"
                        >
                          {m.formats.map((f) => (
                            <option key={f} value={f}>
                              {FORMATS_IMAGE[f].libelle}
                            </option>
                          ))}
                          <option value="original">Original</option>
                        </select>
                      ) : (
                        m && <p className="text-texte-secondaire">Vidéo · {dureeLisible(m.dureeSecondes)}{m.largeur ? ` · ${m.largeur}×${m.hauteur}` : ""}</p>
                      )}
                    </div>
                    {modifiable && (
                      <div className="flex shrink-0 items-center">
                        <button type="button" onClick={() => deplacer(i, -1)} className="p-1 text-texte-secondaire" aria-label="Monter">
                          <ArrowUp className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => deplacer(i, 1)} className="p-1 text-texte-secondaire" aria-label="Descendre">
                          <ArrowDown className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => maj({ medias: version.medias.filter((_, j) => j !== i) })} className="p-1 text-texte-secondaire hover:text-erreur" aria-label="Retirer">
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
            dureeVideo={version.medias.map((c) => parId.get(c.media_id)).find((m) => m?.type === "video")?.dureeSecondes ?? null}
            simulation={simulation}
          />
        )}

        {version.reseau === "youtube" && (
          <fieldset className="space-y-3 rounded-lg border border-bordure p-3 text-sm" disabled={!modifiable}>
            <legend className="px-1 text-texte-secondaire">Options YouTube</legend>
            <label className="block">
              <span className="flex items-center justify-between text-texte-secondaire">
                Titre <Compteur n={longueur(typeof o.titre === "string" ? o.titre : "")} max={100} />
              </span>
              <input value={typeof o.titre === "string" ? o.titre : ""} onChange={(e) => majOption("titre", e.target.value)} className={champ} />
            </label>
            <label className="block">
              <span className="text-texte-secondaire">Visibilité</span>
              <select value={typeof o.confidentialite === "string" ? o.confidentialite : "public"} onChange={(e) => majOption("confidentialite", e.target.value)} className={champ}>
                {Object.entries(CONFIDENTIALITES_YOUTUBE).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <p className="text-texte-secondaire">Vidéo conçue pour les enfants ? (obligation légale)</p>
              <div className="mt-1 flex gap-4">
                <label className="flex items-center gap-1.5">
                  <input type="radio" name="enfants" checked={o.pour_enfants === true} onChange={() => majOption("pour_enfants", true)} className="accent-argile-forte" /> Oui
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="radio" name="enfants" checked={o.pour_enfants === false} onChange={() => majOption("pour_enfants", false)} className="accent-argile-forte" /> Non
                </label>
              </div>
            </div>
            {version.format === "video" && (
              <div className="flex items-center gap-3">
                {miniature ? <Vignette media={miniature} className="h-12 w-20 rounded" /> : <div className="h-12 w-20 rounded bg-bordure" />}
                <button type="button" onClick={ouvrirMiniature} className="text-sm font-medium text-encre underline">
                  {miniature ? "Changer la miniature" : "Choisir une miniature"}
                </button>
                {miniature && (
                  <button type="button" onClick={() => majOption("miniature_id", undefined)} className="text-xs text-texte-secondaire">
                    Retirer
                  </button>
                )}
              </div>
            )}
          </fieldset>
        )}

        {simulation && modifiable && (
          <label className="flex items-center gap-2 rounded-lg border border-dashed border-attention p-2 text-xs text-attention-pastel-texte">
            <input type="checkbox" checked={version.simulation_echec} onChange={(e) => maj({ simulation_echec: e.target.checked })} className="accent-argile-forte" />
            Simuler un échec de publication sur {capacites.libelle} (test)
          </label>
        )}

        {(verification.erreurs.length > 0 || verification.avertissements.length > 0) && (
          <ul className="space-y-1 text-sm">
            {verification.erreurs.map((e, i) => (
              <li key={`e${i}`} className="flex gap-2 text-erreur">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {e}
              </li>
            ))}
            {verification.avertissements.map((e, i) => (
              <li key={`a${i}`} className="text-xs text-attention-pastel-texte">
                {e}
              </li>
            ))}
          </ul>
        )}
        <ul className="list-inside list-disc text-xs text-texte-secondaire">
          {capacites.remarques.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <p className="text-sm text-texte-secondaire">Aperçu {capacites.libelle} · {regle.libelle}</p>
        <Apercu
          reseau={version.reseau}
          format={version.format}
          texte={final}
          medias={apercuMedias}
          nom={compte?.nom ?? nomEntreprise}
          avatarUrl={compte?.avatarUrl ?? null}
          titre={typeof o.titre === "string" ? o.titre : undefined}
          miniature={miniature ? { type: "image", url: miniature.urls["1.91:1"] ?? miniature.urls.original ?? null } : undefined}
        />
      </div>
    </div>
  );
}

function Resultats({ publicationId, versions }: { publicationId: string; versions: VersionEditeur[] }) {
  const router = useRouter();
  const [erreur, setErreur] = useState<string | null>(null);
  async function confirmer(versionId: string) {
    setErreur(null);
    const r = await ecrireDashboard("publication.confirmer", { versionId, id: publicationId });
    if (!r.ok) return setErreur(r.error);
    router.refresh();
  }
  return (
    <section className="space-y-2 rounded-lg border border-bordure bg-carte p-4">
      <h2 className="font-medium text-encre">Publication sur les réseaux</h2>
      <ul className="divide-y divide-bordure">
        {versions.map((v) => (
          <li key={v.reseau} className="space-y-1 py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`h-2.5 w-2.5 rounded-full ${COULEUR_RESEAU[v.reseau].point}`} aria-hidden="true" />
              <span className="font-medium text-encre">{LIBELLE_RESEAU[v.reseau]}</span>
              {v.statut && (
                <span className={`rounded px-1.5 py-0.5 text-xs ${COULEUR_STATUT[v.statut]}`}>
                  {LIBELLE_STATUT[v.statut]}
                  {v.statut === "publie" && v.simulation ? " (simulation)" : ""}
                </span>
              )}
              {v.lien_publie && (
                <a href={v.lien_publie} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-encre underline">
                  Voir <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
            {v.reseau === "tiktok" && v.options.mode_tiktok === "direct" && v.statut && ["planifie", "en_cours", "publie"].includes(v.statut) && (
              <p className="text-xs text-texte-secondaire" role="status">
                {v.statut === "planifie"
                  ? "Envoi à TikTok à l'heure prévue : le contenu pourra ensuite mettre quelques minutes à être traité et à apparaître sur votre profil TikTok."
                  : "Contenu envoyé à TikTok : il peut mettre quelques minutes à être traité et à apparaître sur votre profil TikTok."}
                {v.suivi?.statut && SUIVI_TIKTOK[v.suivi.statut] && (
                  <>
                    {" "}
                    {SUIVI_TIKTOK[v.suivi.statut]} (<span suppressHydrationWarning>{formaterReleve(v.suivi.releve_le)}</span>).
                  </>
                )}
              </p>
            )}
            {v.erreur && (
              <p className="text-xs text-erreur">
                {v.erreur}
                {v.statut === "planifie" && v.tentatives ? ` — nouvelle tentative prévue (${v.tentatives}/3).` : ""}
              </p>
            )}
            {v.statut === "attente_confirmation" && v.id && (
              <div className="rounded-lg bg-attention-pastel p-2 text-xs text-attention-pastel-texte">
                {v.reseau === "tiktok" && v.suivi?.statut === "SEND_TO_USER_INBOX" && (
                  <>
                    TikTok confirme avoir envoyé la notification (<span suppressHydrationWarning>{formaterReleve(v.suivi.releve_le)}</span>) : dans l&apos;application TikTok,
                    ouvrez la Boîte de réception et ses notifications pour finaliser la publication. Ensuite,{" "}
                  </>
                )}
                {!(v.reseau === "tiktok" && v.suivi?.statut === "SEND_TO_USER_INBOX") && <>Ouvrez l&apos;application {LIBELLE_RESEAU[v.reseau]} pour confirmer la publication, puis </>}
                <button type="button" onClick={() => confirmer(v.id!)} className="font-medium underline">
                  indiquez que c&apos;est fait
                </button>
                .
              </div>
            )}
            {v.statistiques && (
              <p className="text-xs text-texte-secondaire">
                {v.statistiques.vues ?? "—"} vues · {v.statistiques.portee ?? "—"} personnes atteintes · {v.statistiques.reactions ?? "—"} réactions · {v.statistiques.commentaires ?? "—"} commentaires
                {v.simulation ? " (valeurs simulées)" : ""}
              </p>
            )}
          </li>
        ))}
      </ul>
      {erreur && <p className="text-sm text-erreur">{erreur}</p>}
      <Link href="/dashboard/publication" className="text-xs text-texte-secondaire underline">
        Retour au calendrier
      </Link>
    </section>
  );
}

function formaterReleve(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `relevé le ${d.toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
}

function SelecteurMedias({ medias, choisir, fermer }: { medias: MediaClient[]; choisir: (m: MediaClient) => void; fermer: () => void }) {
  const [etiquette, setEtiquette] = useState<string | null>(null);
  const etiquettes = [...new Set(medias.flatMap((m) => m.etiquettes))].sort();
  const liste = etiquette ? medias.filter((m) => m.etiquettes.includes(etiquette)) : medias;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-indigo-profond/40 sm:items-center" role="dialog" aria-modal="true" onClick={fermer}>
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-carte p-4 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <p className="font-medium text-encre">Choisir dans la médiathèque</p>
          <button type="button" onClick={fermer} className="p-1" aria-label="Fermer">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {etiquettes.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {etiquettes.map((e) => (
              <button key={e} type="button" onClick={() => setEtiquette(etiquette === e ? null : e)} className={`rounded-full px-3 py-1 text-xs ${etiquette === e ? "bg-encre text-blanc-casse" : "bg-bordure/70 text-encre"}`}>
                #{e}
              </button>
            ))}
          </div>
        )}
        {liste.length === 0 ? (
          <p className="p-6 text-center text-sm text-texte-secondaire">
            Aucun média adapté.{" "}
            <Link href="/dashboard/publication/medias" className="font-medium text-encre underline">
              Importer dans la médiathèque
            </Link>
          </p>
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {liste.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => choisir(m)} className="relative block w-full overflow-hidden rounded-lg border border-bordure hover:border-argile-forte">
                  <Vignette media={m} className="aspect-square w-full" />
                  {m.type === "video" && <span className="absolute bottom-1 left-1 rounded bg-encre/70 px-1 text-[10px] text-blanc-casse">{dureeLisible(m.dureeSecondes)}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
