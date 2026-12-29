"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plug, RefreshCw } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherMessage, Bouton, Carte, EnTeteCarte, Modale, notifier, Pastille } from "@/components/ui";
import { formaterDateHeure } from "@/lib/fuseau";
import { SOURCES_MENU, type ElementSansRef, type InfosLocationHubrise, type SourceMenu } from "@/lib/restaurant/hubrise/hubrise-commun";
import { HorairesCaisse } from "./HorairesCaisse";

export type ConnexionAffichee = {
  account_id: string;
  account_name: string | null;
  location_id: string;
  location_name: string | null;
  catalog_id: string | null;
  catalog_name: string | null;
  customer_list_id: string | null;
  customer_list_name: string | null;
  statut: "connecte" | "a_reconnecter";
  derniere_erreur: string | null;
  callback_actif: boolean;
  envoyer_commandes: boolean;
  synchro_statut: "ok" | "erreur" | null;
  synchro_erreur: string | null;
  synchro_resume: { categories?: number; produits?: number; groupes?: number; avertissements?: string[] };
  derniere_synchro_le: string | null;
  import_auto: boolean;
  limite_jusqu_au: string | null;
  clients_erreur: string | null;
  horaires_caisse?: boolean;
  location_infos?: InfosLocationHubrise | null;
  location_lue_le?: string | null;
  location_erreur?: string | null;
  created_at: string;
};

const RETOURS: Record<string, { ton: "succes" | "erreur" | "neutre"; texte: string }> = {
  connecte: { ton: "succes", texte: "HubRise est connecté." },
  annule: { ton: "neutre", texte: "Connexion annulée : rien n'a été modifié." },
  non_configure: { ton: "erreur", texte: "La connexion HubRise n'est pas encore disponible : réessayez plus tard ou contactez le support." },
};
const RAISONS: Record<string, string> = {
  state: "La demande a expiré. Relancez la connexion.",
  devise: "La devise du compte HubRise n'est pas celle de l'établissement.",
  point_de_vente: "Choisissez un point de vente dans HubRise.",
  deja_connecte: "Ce point de vente HubRise est déjà connecté à un autre établissement.",
  etablissement: "Établissement introuvable.",
};

function Ligne({ libelle, nom, id }: { libelle: string; nom: string | null; id: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-texte-secondaire">{libelle}</dt>
      <dd className="truncate text-sm text-encre">{id ? (nom ?? "Sans nom") : "Non choisi"}</dd>
      {id && <dd className="truncate font-mono text-xs text-texte-secondaire">{id}</dd>}
    </div>
  );
}

// Restaurant → Réglages → Connexions : caisse via HubRise, par établissement.
export function ConnexionsCaisse({
  etablissement,
  source,
  connexion,
  fuseau,
  retour,
  sansReference = [],
}: {
  etablissement: { id: string; nom: string };
  source: SourceMenu;
  connexion: ConnexionAffichee | null;
  fuseau: string;
  retour: { etat: string | null; raison: string | null };
  sansReference?: ElementSansRef[];
}) {
  const router = useRouter();
  const [ouvertLe] = useState(() => Date.now());
  const [occupe, setOccupe] = useState<string | null>(null);
  // Retour de HubRise (connexion, annulation, erreur) : notification une fois.
  const retourAnnonce = useRef(false);
  useEffect(() => {
    if (retourAnnonce.current || !retour.etat) return;
    retourAnnonce.current = true;
    const m = retour.etat === "erreur" ? { ton: "erreur" as const, texte: RAISONS[retour.raison ?? ""] ?? "La connexion n'a pas abouti. Réessayez." } : RETOURS[retour.etat];
    if (m) afficherMessage({ type: m.ton === "neutre" ? "info" : m.ton, texte: m.texte });
  }, [retour.etat, retour.raison]);
  const [confirmer, setConfirmer] = useState<"deconnecter" | "source" | null>(null);

  async function action(nom: string, payload: Record<string, unknown>, succes?: string) {
    setOccupe(nom);
    const r = await ecrireDashboard(nom, { etablissementId: etablissement.id, ...payload });
    setOccupe(null);
    setConfirmer(null);
    if (!r.ok) return void notifier.erreur(r.error);
    if (succes) notifier.succes(succes);
    router.refresh();
  }

  const connecter = `/api/auth/hubrise/connecter?e=${etablissement.id}`;
  const resume = connexion?.synchro_resume ?? {};

  return (
    <div className="space-y-5">

      <Carte>
        <EnTeteCarte
          titre="Caisse via HubRise"
          description="Reliez la caisse de cet établissement à AkilAI par HubRise : les commandes prises par l'assistant arrivent dans la caisse, et le menu peut venir de la caisse."
        />
        {!connexion ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-texte-secondaire">
              Vous aurez besoin de votre compte HubRise. Vous y choisirez le point de vente et le catalogue de votre caisse. AkilAI demande seulement : écrire les commandes, lire le catalogue et l&apos;inventaire.
            </p>
            <a href={connecter} className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-encre px-4 text-sm font-medium text-blanc hover:bg-encre-survol lg:h-10">
              <Plug className="h-4 w-4" aria-hidden />
              Connecter HubRise
            </a>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {connexion.statut === "connecte" ? <Pastille ton="succes">Connecté</Pastille> : <Pastille ton="erreur">À reconnecter</Pastille>}
              {connexion.callback_actif ? <Pastille ton="neutre">Statuts des commandes en direct</Pastille> : <Pastille ton="attention">Statuts relus régulièrement</Pastille>}
              <span className="text-xs text-texte-secondaire">depuis le {formaterDateHeure(connexion.created_at, fuseau)}</span>
            </div>
            {connexion.statut === "a_reconnecter" && (
              <p className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">
                HubRise refuse la connexion ({connexion.derniere_erreur ?? "jeton refusé"}). Les commandes restent sur l&apos;écran Commandes : reconnectez HubRise pour les envoyer de nouveau à la caisse.
              </p>
            )}
            <dl className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
              <Ligne libelle="Compte" nom={connexion.account_name} id={connexion.account_id} />
              <Ligne libelle="Point de vente" nom={connexion.location_name} id={connexion.location_id} />
              <Ligne libelle="Catalogue" nom={connexion.catalog_name} id={connexion.catalog_id} />
              <Ligne libelle="Liste de clients" nom={connexion.customer_list_name} id={connexion.customer_list_id} />
            </dl>
            {connexion.clients_erreur && <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">{connexion.clients_erreur}</p>}
            {connexion.limite_jusqu_au && Date.parse(connexion.limite_jusqu_au) > ouvertLe && (
              <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">HubRise limite momentanément le nombre de demandes : les envois reprennent automatiquement dans quelques instants.</p>
            )}
            {source === "akilai" && <ElementsSansReference elements={sansReference} />}
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-encre"
                checked={connexion.envoyer_commandes}
                disabled={occupe !== null}
                onChange={(e) => action("restaurant.hubrise.envoyerCommandes", { actif: e.target.checked })}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-encre">Envoyer les commandes à la caisse</span>
                <span className="block text-xs text-texte-secondaire">Chaque commande validée (et payée si le paiement en ligne est obligatoire) part dans la caisse. Les statuts changés dans la caisse reviennent dans AkilAI et le client est prévenu.</span>
              </span>
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              {connexion.statut === "a_reconnecter" && (
                <a href={connecter} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-encre px-4 text-sm font-medium text-blanc hover:bg-encre-survol lg:h-10">
                  Reconnecter HubRise
                </a>
              )}
              <Bouton variante="secondaire" onClick={() => setConfirmer("deconnecter")} disabled={occupe !== null}>
                Déconnecter
              </Bouton>
            </div>
          </div>
        )}
      </Carte>

      {connexion && (
        <HorairesCaisse
          etablissementId={etablissement.id}
          actif={!!connexion.horaires_caisse}
          infos={connexion.location_infos ?? null}
          lueLe={connexion.location_lue_le ?? null}
          erreur={connexion.location_erreur ?? null}
          fuseau={fuseau}
        />
      )}

      {connexion && (
        <Carte>
          <EnTeteCarte titre="Source du menu" description="Le menu proposé par l'assistant peut être géré dans AkilAI ou venir de votre caisse." />
          <div className="grid gap-2 sm:grid-cols-2">
            {SOURCES_MENU.map((s) => (
              <label key={s.code} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${source === s.code ? "border-encre" : "border-bordure"}`}>
                <input
                  type="radio"
                  name="source-menu"
                  className="mt-0.5 h-4 w-4 accent-encre"
                  checked={source === s.code}
                  disabled={occupe !== null}
                  onChange={() => (s.code === "hubrise" ? setConfirmer("source") : action("restaurant.hubrise.source", { source: "akilai" }, "Le menu est de nouveau géré dans AkilAI."))}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-encre">{s.libelle}</span>
                  <span className="block text-xs text-texte-secondaire">{s.description}</span>
                </span>
              </label>
            ))}
          </div>
          {source === "hubrise" && (
            <div className="mt-4 space-y-3 border-t border-bordure pt-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 text-sm">
                  <p className="flex flex-wrap items-center gap-2 text-encre">
                    Dernière synchronisation :{" "}
                    <span className="font-medium">{connexion.derniere_synchro_le ? formaterDateHeure(connexion.derniere_synchro_le, fuseau) : "en attente"}</span>
                    {connexion.synchro_statut === "erreur" && <Pastille ton="erreur">Erreur</Pastille>}
                  </p>
                  {connexion.synchro_statut === "ok" && (
                    <p className="text-xs text-texte-secondaire">
                      {resume.categories ?? 0} catégories, {resume.produits ?? 0} plats, {resume.groupes ?? 0} listes d&apos;options importés.
                    </p>
                  )}
                  {connexion.synchro_erreur && connexion.synchro_statut === "erreur" && <p className="text-xs text-erreur-pastel-texte">{connexion.synchro_erreur}</p>}
                </div>
                <Bouton variante="secondaire" icone={<RefreshCw className={`h-4 w-4 ${occupe === "restaurant.hubrise.synchroniser" ? "animate-spin" : ""}`} aria-hidden />} disabled={occupe !== null} onClick={() => action("restaurant.hubrise.synchroniser", {}, "Menu synchronisé avec la caisse.")}>
                  Synchroniser maintenant
                </Bouton>
              </div>
              {(resume.avertissements ?? []).length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-xs text-texte-secondaire">
                  {(resume.avertissements ?? []).map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              )}
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend className="mb-1 text-sm font-medium text-encre">Import du catalogue</legend>
                {[
                  { auto: true, libelle: "Automatique", aide: "À chaque modification du catalogue dans HubRise, et au moins toutes les 15 minutes." },
                  { auto: false, libelle: "Manuel", aide: "Seulement quand vous touchez « Synchroniser maintenant »." },
                ].map((m) => (
                  <label key={m.libelle} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${connexion.import_auto === m.auto ? "border-encre" : "border-bordure"}`}>
                    <input
                      type="radio"
                      name="import-catalogue"
                      className="mt-0.5 h-4 w-4 accent-encre"
                      checked={connexion.import_auto === m.auto}
                      disabled={occupe !== null}
                      onChange={() => action("restaurant.hubrise.importCatalogue", { auto: m.auto }, m.auto ? "Import automatique activé." : "Import manuel activé.")}
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-encre">{m.libelle}</span>
                      <span className="block text-xs text-texte-secondaire">{m.aide}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <p className="text-xs text-texte-secondaire">
                Les codes de référence (ref) des plats, options et frais de la caisse sont gardés et renvoyés dans chaque commande. Noms, prix, catégories et options sont gérés par votre caisse ; photos, mentions, suggestions, ruptures, et descriptions ou allergènes absents de la caisse restent modifiables dans AkilAI.
              </p>
            </div>
          )}
        </Carte>
      )}

      <Modale
        ouvert={confirmer === "deconnecter"}
        titre="Déconnecter HubRise ?"
        description={`Les commandes de ${etablissement.nom} ne partiront plus vers la caisse et le menu redeviendra géré dans AkilAI (les plats importés sont gardés et modifiables).`}
        onFermer={() => setConfirmer(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setConfirmer(null)}>
              Annuler
            </Bouton>
            <Bouton variante="danger" disabled={occupe !== null} onClick={() => action("restaurant.hubrise.deconnecter", {}, "HubRise est déconnecté.")}>
              Déconnecter
            </Bouton>
          </>
        }
      />
      <Modale
        ouvert={confirmer === "source"}
        titre="Prendre le menu de la caisse ?"
        description="Le menu de cet établissement sera remplacé par le catalogue de votre caisse : les plats, catégories et listes d'options créés dans AkilAI seront supprimés, et les formules d'AkilAI ne seront plus proposées. Les photos et réglages des plats importés restent modifiables."
        onFermer={() => setConfirmer(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setConfirmer(null)}>
              Annuler
            </Bouton>
            <Bouton disabled={occupe !== null} onClick={() => action("restaurant.hubrise.source", { source: "hubrise" }, "Le menu vient maintenant de votre caisse : import en cours, actualisez la page dans un instant.")}>
              Prendre le menu de la caisse
            </Bouton>
          </>
        }
      />
    </div>
  );
}

const LIBELLES_TYPE: Record<ElementSansRef["type"], string> = { plat: "Plat", option: "Option", formule: "Formule" };

// Menu géré dans AkilAI avec HubRise connecté : les commandes partent, mais
// une caisse peut refuser un produit sans référence. Liste des éléments à
// compléter (champ « Référence caisse » du plat, de l'option ou de la formule).
function ElementsSansReference({ elements }: { elements: ElementSansRef[] }) {
  const [tout, setTout] = useState(false);
  const visibles = tout ? elements : elements.slice(0, 8);
  return (
    <div className="space-y-2 rounded-lg border border-attention bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
      <p className="font-medium">Importez votre menu depuis HubRise pour éviter les refus.</p>
      <p>
        Votre menu est géré dans AkilAI. Les commandes sont envoyées à votre caisse avec la « Référence caisse » de chaque plat, option et formule ; une caisse peut refuser un produit sans référence.
        {elements.length === 0 ? " Tous vos éléments ont une référence." : ` ${elements.length} élément${elements.length > 1 ? "s n'ont" : " n'a"} pas de référence :`}
      </p>
      {elements.length > 0 && (
        <>
          <ul className="space-y-1">
            {visibles.map((e, i) => (
              <li key={`${e.type}-${i}`} className="flex min-w-0 gap-2">
                <span className="shrink-0 text-xs uppercase">{LIBELLES_TYPE[e.type]}</span>
                <span className="min-w-0 truncate text-encre">
                  {e.nom}
                  {e.detail ? <span className="text-texte-secondaire"> ({e.detail})</span> : null}
                </span>
              </li>
            ))}
          </ul>
          {elements.length > 8 && (
            <button type="button" className="text-xs underline" onClick={() => setTout((v) => !v)}>
              {tout ? "Réduire la liste" : `Voir les ${elements.length} éléments`}
            </button>
          )}
          <p className="text-xs">
            Ajoutez les références dans Restaurant → Menu (fiche du plat, groupe d&apos;options ou formule), ou choisissez « Caisse via HubRise » comme source du menu ci-dessous.
          </p>
        </>
      )}
    </div>
  );
}
