"use client";

import { CONFIDENTIALITES_TIKTOK } from "@/lib/canaux/publication/capacites";
import { TITRE_MAX_PHOTO_TIKTOK } from "@/lib/publication/regles";
import type { EtatTiktok } from "./useInfosTiktok";

// ============================================================================
// Options TikTok de l'éditeur, selon les règles d'interface de la Content
// Posting API (Content Sharing Guidelines) :
// - mode « brouillon » (par défaut) : la vidéo ou les photos arrivent dans
//   l'application TikTok, où la personne les finalise et les publie ;
// - mode « publication directe » : pseudo et avatar du compte de
//   destination (creator_info), visibilité choisie dans la liste renvoyée
//   par TikTok sans valeur présélectionnée, interactions non cochées par
//   défaut et grisées si le créateur les a désactivées (Duo et Stitch
//   absents pour les photos), contenu commercial désactivé par défaut, durée
//   maximale et blocage « ne peut pas publier pour le moment ». La
//   déclaration (Music Usage Confirmation, Branded Content Policy) est
//   affichée juste avant le bouton d'envoi (DeclarationTiktok).
//   Sans audit TikTok : « Moi uniquement » seulement.
// ============================================================================

const LIEN_MUSIQUE = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
const LIEN_CONTENU_DE_MARQUE = "https://www.tiktok.com/legal/page/global/bc-policy/en";

const MOI_UNIQUEMENT_GRISE = "« Moi uniquement » est grisé : un contenu de marque ne peut pas être visible par vous seul sur TikTok.";

type Confidentialite = keyof typeof CONFIDENTIALITES_TIKTOK;

export function estContenuDeMarque(options: Record<string, unknown>) {
  return options.contenu_commercial === true && options.contenu_de_marque === true;
}

export function OptionsTiktok({
  options,
  majOptions,
  modifiable,
  compteId,
  photo,
  dureeVideo,
  simulation,
  etat,
  texte,
}: {
  options: Record<string, unknown>;
  majOptions: (changements: Record<string, unknown>) => void;
  modifiable: boolean;
  compteId: string | null;
  photo: boolean;
  dureeVideo: number | null;
  simulation: boolean;
  etat: EtatTiktok | null;
  texte: string;
}) {
  const direct = options.mode_tiktok === "direct";
  const infos = etat?.infos ?? null;
  // Visibilités : celles que TikTok propose pour ce compte ; la liste
  // complète seulement en simulation sans compte.
  const proposees = (infos ? infos.confidentialites : simulation && !compteId ? Object.keys(CONFIDENTIALITES_TIKTOK) : []).filter(
    (k): k is Confidentialite => k in CONFIDENTIALITES_TIKTOK
  );
  const audite = infos ? infos.audite : true;
  const commercial = options.contenu_commercial === true;
  const marque = estContenuDeMarque(options);
  const titre = typeof options.titre === "string" ? options.titre : "";
  const media = photo ? "photo" : "vidéo";

  function choisirContenuDeMarque(coche: boolean) {
    // Un contenu de marque ne peut pas être visible par « Moi uniquement » :
    // la visibilité est remise à choisir.
    if (coche && options.confidentialite === "SELF_ONLY") majOptions({ contenu_de_marque: true, confidentialite: undefined });
    else majOptions({ contenu_de_marque: coche });
  }

  return (
    <fieldset className="space-y-3 rounded-lg border border-bordure p-3 text-sm" disabled={!modifiable}>
      <legend className="px-1 text-texte-secondaire">Options TikTok</legend>

      <div className="space-y-2">
        <label className="flex items-start gap-2">
          <input type="radio" name="mode-tiktok" checked={!direct} onChange={() => majOptions({ mode_tiktok: "brouillon" })} className="mt-0.5 accent-argile-forte" />
          <span>
            Brouillon à finaliser dans l&apos;application TikTok <span className="text-xs text-texte-secondaire">(recommandé)</span>
            <span className="block text-xs text-texte-secondaire">
              {photo
                ? "Les photos et le texte arrivent dans l'app TikTok : vous choisissez la musique et publiez depuis l'app."
                : "La vidéo arrive dans l'app TikTok : vous y ajoutez le texte, la musique et publiez. Pensez à copier votre texte."}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" name="mode-tiktok" checked={direct} onChange={() => majOptions({ mode_tiktok: "direct" })} className="mt-0.5 accent-argile-forte" />
          <span>
            Publication directe
            <span className="block text-xs text-texte-secondaire">Rien ne part sans votre action : la publication est envoyée à l&apos;heure prévue une fois que vous l&apos;avez planifiée ou validée.</span>
          </span>
        </label>
      </div>

      {photo && (
        <label className="block">
          <span className="flex items-center justify-between text-xs text-texte-secondaire">
            Titre des photos (facultatif)
            <span className={`tabular-nums ${titre.trim().length > TITRE_MAX_PHOTO_TIKTOK ? "text-erreur" : ""}`}>
              {titre.trim().length}/{TITRE_MAX_PHOTO_TIKTOK}
            </span>
          </span>
          <input
            value={titre}
            onChange={(e) => majOptions({ titre: e.target.value })}
            placeholder={texte.split("\n")[0]?.slice(0, TITRE_MAX_PHOTO_TIKTOK) || "Par défaut : la première ligne du texte"}
            maxLength={300}
            className="mt-1 w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-argile-forte disabled:bg-sable"
          />
        </label>
      )}

      {direct && (
        <div className="space-y-4 border-t border-bordure pt-3">
          {/* Compte de destination (creator_info) */}
          {!compteId ? (
            <p className="text-xs text-texte-secondaire">{simulation ? "Simulation : aucun compte TikTok n'est interrogé." : "Choisissez le compte TikTok ci-dessus."}</p>
          ) : etat?.chargement ? (
            <p className="text-xs text-texte-secondaire">Lecture des réglages du compte TikTok…</p>
          ) : etat?.erreur ? (
            <p role="alert" className="rounded-lg bg-erreur/10 p-2 text-xs text-erreur">
              {etat.erreur} La publication directe est bloquée tant que TikTok ne l&apos;autorise pas.
            </p>
          ) : (
            infos && (
              <div className="flex items-center gap-3 rounded-lg bg-sable/60 p-2">
                {infos.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- avatar servi par TikTok (lien valable 2 h)
                  <img src={infos.avatarUrl} alt="" width={40} height={40} referrerPolicy="no-referrer" className="h-10 w-10 shrink-0 rounded-full object-cover" />
                ) : (
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-encre text-sm font-semibold text-white" aria-hidden="true">
                    {(infos.nickname ?? infos.username ?? "?").slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="min-w-0 text-xs text-texte-secondaire">
                  Publication sur le compte TikTok
                  <span className="block truncate text-sm font-medium text-encre">
                    {infos.nickname ?? infos.username ?? "Compte TikTok"}
                    {infos.username ? <span className="font-normal text-texte-secondaire"> @{infos.username}</span> : null}
                  </span>
                </span>
              </div>
            )
          )}

          {infos?.dureeMaxSecondes && dureeVideo && dureeVideo > infos.dureeMaxSecondes ? (
            <p role="alert" className="text-xs text-erreur">
              Vidéo trop longue pour ce compte TikTok : {Math.round(dureeVideo)} s pour {infos.dureeMaxSecondes} s au plus. Raccourcissez-la ou choisissez une autre vidéo.
            </p>
          ) : null}

          {/* Visibilité : liste de TikTok, aucune valeur présélectionnée */}
          <label className="block" title={marque && proposees.includes("SELF_ONLY") ? MOI_UNIQUEMENT_GRISE : undefined}>
            <span className="text-xs text-texte-secondaire">Qui peut voir cette publication ? (à choisir à chaque fois)</span>
            <select
              value={typeof options.confidentialite === "string" && proposees.includes(options.confidentialite as Confidentialite) ? options.confidentialite : ""}
              onChange={(e) => majOptions({ confidentialite: e.target.value || undefined })}
              disabled={proposees.length === 0}
              className="mt-1 w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-argile-forte disabled:bg-sable"
            >
              <option value="" disabled>
                Choisissez la visibilité
              </option>
              {proposees.map((k) => {
                const pourMarque = marque && k === "SELF_ONLY";
                const nonAudite = !audite && k !== "SELF_ONLY";
                return (
                  <option key={k} value={k} disabled={pourMarque || nonAudite} title={pourMarque ? MOI_UNIQUEMENT_GRISE : nonAudite ? "Disponible une fois l'audit TikTok validé." : undefined}>
                    {CONFIDENTIALITES_TIKTOK[k]}
                    {pourMarque ? " — impossible pour un contenu de marque" : nonAudite ? " — après l'audit TikTok" : ""}
                  </option>
                );
              })}
            </select>
          </label>
          {marque && proposees.includes("SELF_ONLY") && (
            <p className="-mt-2 text-xs text-texte-secondaire">{MOI_UNIQUEMENT_GRISE}</p>
          )}
          {infos && !infos.audite && (
            <p className="-mt-2 text-xs text-attention-pastel-texte">
              Tant que l&apos;audit TikTok n&apos;est pas validé, la publication directe est visible par vous seul et votre compte TikTok doit être privé.
            </p>
          )}

          {/* Interactions : non cochées par défaut, grisées si désactivées dans TikTok */}
          <div>
            <p className="text-xs text-texte-secondaire">Autoriser les utilisateurs à :</p>
            <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
              {(
                [
                  ["autoriser_commentaires", "Commenter", infos?.commentairesDesactives],
                  ...(photo ? [] : [["autoriser_duo", "Faire un Duo", infos?.duoDesactive] as const, ["autoriser_stitch", "Faire un Stitch", infos?.stitchDesactive] as const]),
                ] as const
              ).map(([k, l, desactive]) => (
                <label key={k} className={`flex items-center gap-1.5 ${desactive ? "opacity-50" : ""}`} title={desactive ? "Désactivé dans les réglages de confidentialité de votre compte TikTok" : undefined}>
                  <input type="checkbox" disabled={!!desactive} checked={!desactive && options[k] === true} onChange={(e) => majOptions({ [k]: e.target.checked })} className="accent-argile-forte" />
                  {l}
                  {desactive && <span className="text-xs text-texte-secondaire">(désactivé dans TikTok)</span>}
                </label>
              ))}
            </div>
          </div>

          {/* Contenu commercial : désactivé par défaut */}
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <span>
                Déclarer un contenu commercial
                <span className="block text-xs text-texte-secondaire">Indiquez si ce contenu fait la promotion de vous-même, d&apos;une marque, d&apos;un produit ou d&apos;un service.</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={commercial}
                aria-label="Déclarer un contenu commercial"
                onClick={() => majOptions(commercial ? { contenu_commercial: false } : { contenu_commercial: true, marque_propre: false, contenu_de_marque: false })}
                className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${commercial ? "bg-argile-forte" : "bg-bordure"}`}
              >
                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${commercial ? "translate-x-5" : "translate-x-0.5"}`} />
              </button>
            </div>
            {commercial && (
              <div className="space-y-2 rounded-lg bg-sable/60 p-2">
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={options.marque_propre === true} onChange={(e) => majOptions({ marque_propre: e.target.checked })} className="mt-0.5 accent-argile-forte" />
                  <span>
                    Votre marque
                    <span className="block text-xs text-texte-secondaire">Vous faites la promotion de vous-même ou de votre entreprise.</span>
                  </span>
                </label>
                <label className={`flex items-start gap-2 ${!audite ? "opacity-50" : ""}`}>
                  <input type="checkbox" disabled={!audite} checked={options.contenu_de_marque === true} onChange={(e) => choisirContenuDeMarque(e.target.checked)} className="mt-0.5 accent-argile-forte" />
                  <span>
                    Contenu de marque
                    <span className="block text-xs text-texte-secondaire">
                      {audite
                        ? "Vous faites la promotion d'une autre marque ou d'un tiers (partenariat)."
                        : "Indisponible tant que l'audit TikTok n'est pas validé : un contenu de marque ne peut pas être visible par « Moi uniquement »."}
                    </span>
                  </span>
                </label>
                {options.contenu_de_marque === true ? (
                  <p className="text-xs text-encre">Votre {media} sera marquée « Partenariat rémunéré ».</p>
                ) : options.marque_propre === true ? (
                  <p className="text-xs text-encre">Votre {media} sera marquée « Contenu promotionnel ».</p>
                ) : (
                  <p role="alert" className="text-xs text-erreur">
                    Choisissez « Votre marque », « Contenu de marque » ou les deux, ou désactivez la déclaration.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </fieldset>
  );
}

// Déclaration exigée par TikTok juste avant le bouton de publication
// directe : Music Usage Confirmation, plus la Branded Content Policy si un
// contenu de marque est déclaré.
export function DeclarationTiktok({ contenuDeMarque }: { contenuDeMarque: boolean }) {
  const lien = "font-medium underline";
  return (
    <p className="w-full text-xs text-texte-secondaire">
      En publiant sur TikTok, vous acceptez{" "}
      {contenuDeMarque && (
        <>
          la{" "}
          <a href={LIEN_CONTENU_DE_MARQUE} target="_blank" rel="noopener noreferrer" className={lien}>
            Branded Content Policy
          </a>{" "}
          et{" "}
        </>
      )}
      la{" "}
      <a href={LIEN_MUSIQUE} target="_blank" rel="noopener noreferrer" className={lien}>
        Music Usage Confirmation
      </a>{" "}
      de TikTok.
    </p>
  );
}
