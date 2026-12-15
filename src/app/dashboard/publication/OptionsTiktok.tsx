"use client";

import { useEffect, useState } from "react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { CONFIDENTIALITES_TIKTOK } from "@/lib/canaux/publication/capacites";

// ============================================================================
// Options TikTok de l'éditeur, selon les règles d'interface de la Content
// Posting API :
// - mode « brouillon » (par défaut) : la vidéo ou les photos arrivent dans
//   l'application TikTok, où la personne les finalise et les publie ;
// - mode « publication directe » : nom du compte affiché, confidentialité à
//   choisir sans valeur par défaut parmi celles que TikTok propose pour ce
//   compte, interactions désactivées si le compte les a désactivées, contenu
//   commercial déclaré, acceptation explicite des conditions de TikTok.
//   Sans audit TikTok : « Moi uniquement » seulement.
// ============================================================================

type InfosCreateur = {
  username: string | null;
  nickname: string | null;
  confidentialites: string[];
  commentairesDesactives: boolean;
  duoDesactive: boolean;
  stitchDesactive: boolean;
  dureeMaxSecondes: number | null;
  audite: boolean;
};

export function OptionsTiktok({
  options,
  majOption,
  modifiable,
  compteId,
  photo,
  dureeVideo,
  simulation,
}: {
  options: Record<string, unknown>;
  majOption: (cle: string, valeur: unknown) => void;
  modifiable: boolean;
  compteId: string | null;
  photo: boolean;
  dureeVideo: number | null;
  simulation: boolean;
}) {
  const direct = options.mode_tiktok === "direct";
  const cle = direct && compteId ? compteId : null;
  const [lu, setLu] = useState<{ cle: string; infos: InfosCreateur | null; erreur: string | null } | null>(null);

  useEffect(() => {
    if (!cle) return;
    let annule = false;
    ecrireDashboard<InfosCreateur>("comptePublication.infosTiktok", { id: cle }).then((r) => {
      if (annule) return;
      setLu(r.ok ? { cle, infos: r.data, erreur: null } : { cle, infos: null, erreur: r.error });
    });
    return () => {
      annule = true;
    };
  }, [cle]);

  const etat = lu && lu.cle === cle ? lu : null;
  const infos = etat?.infos ?? null;
  const proposees = infos?.confidentialites.length ? infos.confidentialites : Object.keys(CONFIDENTIALITES_TIKTOK);
  const marque = options.contenu_commercial === true && options.contenu_de_marque === true;

  return (
    <fieldset className="space-y-3 rounded-lg border border-bordure p-3 text-sm" disabled={!modifiable}>
      <legend className="px-1 text-texte-secondaire">Options TikTok</legend>

      <div className="space-y-2">
        <label className="flex items-start gap-2">
          <input type="radio" name="mode-tiktok" checked={!direct} onChange={() => majOption("mode_tiktok", "brouillon")} className="mt-0.5 accent-argile-forte" />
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
          <input type="radio" name="mode-tiktok" checked={direct} onChange={() => majOption("mode_tiktok", "direct")} className="mt-0.5 accent-argile-forte" />
          <span>
            Publication directe
            <span className="block text-xs text-texte-secondaire">AkilAI publie à l&apos;heure prévue avec les réglages ci-dessous.</span>
          </span>
        </label>
      </div>

      {direct && (
        <div className="space-y-3 border-t border-bordure pt-3">
          {!compteId ? (
            <p className="text-xs text-texte-secondaire">{simulation ? "Simulation : aucun compte TikTok n'est interrogé." : "Choisissez le compte TikTok ci-dessus."}</p>
          ) : !etat ? (
            <p className="text-xs text-texte-secondaire">Lecture des réglages du compte TikTok…</p>
          ) : etat.erreur ? (
            <p role="alert" className="text-xs text-erreur">
              {etat.erreur}
            </p>
          ) : (
            infos && (
              <p className="text-xs text-texte-secondaire">
                Publication sur le compte <span className="font-medium text-encre">{infos.nickname ?? ""}{infos.username ? ` (@${infos.username})` : ""}</span>
              </p>
            )
          )}

          <div>
            <p className="text-xs text-texte-secondaire">Qui peut voir cette publication ? (obligatoire, aucune valeur par défaut)</p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2">
              {proposees
                .filter((k): k is keyof typeof CONFIDENTIALITES_TIKTOK => k in CONFIDENTIALITES_TIKTOK)
                .map((k) => {
                  const bloque = (infos && !infos.audite && k !== "SELF_ONLY") || (marque && k === "SELF_ONLY");
                  return (
                    <label key={k} className={`flex items-center gap-1.5 ${bloque ? "opacity-50" : ""}`}>
                      <input
                        type="radio"
                        name="confidentialite-tiktok"
                        disabled={!!bloque}
                        checked={options.confidentialite === k}
                        onChange={() => majOption("confidentialite", k)}
                        className="accent-argile-forte"
                      />
                      {CONFIDENTIALITES_TIKTOK[k]}
                    </label>
                  );
                })}
            </div>
            {infos && !infos.audite && (
              <p className="mt-1 text-xs text-attention-pastel-texte">
                Tant que l&apos;audit TikTok n&apos;est pas validé, la publication directe est visible par vous seul et votre compte TikTok doit être privé.
              </p>
            )}
            {marque && <p className="mt-1 text-xs text-texte-secondaire">Un contenu de marque ne peut pas être privé.</p>}
          </div>

          <div className="flex flex-wrap gap-4">
            {(
              [
                ["autoriser_commentaires", "Commentaires", infos?.commentairesDesactives],
                ...(photo ? [] : [["autoriser_duo", "Duo", infos?.duoDesactive] as const, ["autoriser_stitch", "Stitch", infos?.stitchDesactive] as const]),
              ] as const
            ).map(([k, l, desactive]) => (
              <label key={k} className={`flex items-center gap-1.5 ${desactive ? "opacity-50" : ""}`} title={desactive ? "Désactivé dans les réglages de votre compte TikTok" : undefined}>
                <input type="checkbox" disabled={!!desactive} checked={!desactive && options[k] === true} onChange={(e) => majOption(k, e.target.checked)} className="accent-argile-forte" />
                {l}
              </label>
            ))}
          </div>

          {infos?.dureeMaxSecondes && dureeVideo && dureeVideo > infos.dureeMaxSecondes ? (
            <p className="text-xs text-erreur">Vidéo trop longue pour ce compte TikTok ({infos.dureeMaxSecondes} s au plus).</p>
          ) : null}

          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={options.contenu_commercial === true} onChange={(e) => majOption("contenu_commercial", e.target.checked)} className="accent-argile-forte" />
            Contenu commercial
          </label>
          {options.contenu_commercial === true && (
            <div className="ml-5 space-y-1">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={options.marque_propre === true} onChange={(e) => majOption("marque_propre", e.target.checked)} className="accent-argile-forte" />
                Votre marque (promotion de votre entreprise)
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={options.contenu_de_marque === true} onChange={(e) => majOption("contenu_de_marque", e.target.checked)} className="accent-argile-forte" />
                Contenu de marque (partenariat rémunéré)
              </label>
              <p className="text-xs text-texte-secondaire">
                {options.contenu_de_marque === true
                  ? "La publication sera marquée « Partenariat rémunéré »."
                  : options.marque_propre === true
                    ? "La publication sera marquée « Contenu promotionnel »."
                    : ""}
              </p>
            </div>
          )}

          <label className="flex items-start gap-2 rounded-lg bg-sable/60 p-2 text-xs">
            <input type="checkbox" checked={options.consentement_tiktok === true} onChange={(e) => majOption("consentement_tiktok", e.target.checked)} className="mt-0.5 accent-argile-forte" />
            <span>
              En publiant, j&apos;accepte la{" "}
              <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noreferrer" className="underline">
                Music Usage Confirmation
              </a>
              {options.contenu_de_marque === true && (
                <>
                  {" "}et la{" "}
                  <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noreferrer" className="underline">
                    Branded Content Policy
                  </a>
                </>
              )}{" "}
              de TikTok. Le traitement de la vidéo peut prendre quelques minutes avant qu&apos;elle n&apos;apparaisse sur votre profil.
            </span>
          </label>
        </div>
      )}
    </fieldset>
  );
}
