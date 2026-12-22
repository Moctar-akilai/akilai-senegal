"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { ModaleAVenir } from "../ModaleAVenir";
import { ConnexionCleApiModal } from "./ConnexionCleApiModal";
import { ConfigurerBaseNotionModal } from "./ConfigurerBaseNotionModal";
import { LogoAvecRepli } from "./LogoAvecRepli";
import { Bouton, Pastille, classesBouton, type TonPastille } from "@/components/ui";
import type {
  ConfigIntegration,
  Fournisseur,
  MethodeConnexion,
  StatutIntegration,
} from "@/lib/integrations/fournisseurs";

const TON_STATUT: Record<StatutIntegration, TonPastille> = {
  non_connecte: "neutre",
  connecte: "succes",
  erreur: "erreur",
};

const BADGE_LABELS: Record<StatutIntegration, string> = {
  non_connecte: "Non connecté",
  connecte: "Connecté",
  erreur: "À reconnecter",
};

const CYCLE_DEV: Record<StatutIntegration, StatutIntegration> = {
  non_connecte: "connecte",
  connecte: "erreur",
  erreur: "non_connecte",
};

export function IntegrationCard({
  fournisseur,
  nom,
  initiales,
  logo,
  methode,
  aide,
  urlAutorisation,
  statutInitial,
  apercuInitial,
  messageErreurInitial,
  peutEtreCrm = false,
  estCrmActifInitial = false,
  necessiteConfig = false,
  configInitiale = null,
  invitationReconnexion = null,
  description,
  nomOfficiel,
  connecteLe = null,
}: {
  description: string;
  nomOfficiel?: string;
  // Date de connexion déjà mise en forme côté serveur (fuseau de l'entreprise).
  connecteLe?: string | null;
  fournisseur: Fournisseur;
  nom: string;
  initiales: string;
  logo: string;
  methode: MethodeConnexion;
  aide?: { texte: string; url: string };
  urlAutorisation?: string;
  statutInitial: StatutIntegration;
  apercuInitial: string | null;
  messageErreurInitial: string | null;
  peutEtreCrm?: boolean;
  estCrmActifInitial?: boolean;
  necessiteConfig?: boolean;
  configInitiale?: ConfigIntegration | null;
  // Invitation discrète à se reconnecter (ex. Google Agenda connecté avec
  // une autorisation plus large que celle demandée aujourd'hui).
  invitationReconnexion?: string | null;
}) {
  const router = useRouter();
  const [statut, setStatut] = useState<StatutIntegration>(statutInitial);
  const [apercu, setApercu] = useState(apercuInitial);
  const [messageErreur, setMessageErreur] = useState(messageErreurInitial);
  const [estCrmActif, setEstCrmActif] = useState(estCrmActifInitial);
  const [config, setConfig] = useState(configInitiale);
  const [chargement, setChargement] = useState(false);
  const [modaleOuverte, setModaleOuverte] = useState(false);
  const [modaleConfigOuverte, setModaleConfigOuverte] = useState(false);

  // Écriture via /api/dashboard/write (service_role côté serveur) : le
  // gestionnaire cible vient de getGestionnaireActuel(), jamais du navigateur.
  async function deconnecter() {
    setChargement(true);
    const resultat = await ecrireDashboard("integration.disconnect", { fournisseur });
    if (resultat.ok) {
      setStatut("non_connecte");
      setApercu(null);
      setMessageErreur(null);
      setEstCrmActif(false);
    }
    setChargement(false);
    // Déconnecter le CRM actif retombe sur CRM AkilAI côté serveur (voir
    // integration.disconnect) : rafraîchit la page pour que sa carte
    // reflète ce changement.
    router.refresh();
  }

  async function utiliserCommeCrm() {
    setChargement(true);
    const resultat = await ecrireDashboard("integration.setCrmActif", { fournisseur });
    if (resultat.ok) setEstCrmActif(true);
    setChargement(false);
    // Un seul CRM actif à la fois : rafraîchit pour que la carte CRM AkilAI
    // (et tout autre fournisseur CRM précédemment actif) se resynchronise.
    router.refresh();
  }

  // Réservé au développement — jamais affiché en production (la vérif est
  // évaluée au build et le bloc est éliminé du bundle de prod). Permet de
  // simuler chaque statut pour tester l'UI sans vrai flux OAuth. La route
  // API revérifie aussi NODE_ENV côté serveur (défense en profondeur).
  async function basculerStatutDev() {
    const nouveauStatut = CYCLE_DEV[statut];
    setChargement(true);
    const resultat = await ecrireDashboard("integration.devToggle", {
      fournisseur,
      nouveauStatut,
    });
    if (resultat.ok) setStatut(nouveauStatut);
    setChargement(false);
  }

  const explicationErreur =
    messageErreur ||
    (methode === "cle_api"
      ? `${nom} n'a pas accepté la clé API. Vérifiez-la ou remplacez-la.`
      : `L'accès à ${nom} a été retiré ou a expiré. Reconnectez-le pour le rétablir.`);

  return (
    <>
      <div className="flex h-full flex-col gap-3 rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)]">
        <div className="flex items-start gap-3">
          <LogoAvecRepli src={logo} initiales={initiales} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-semibold text-encre">{nom}</h3>
            {nomOfficiel && <p className="text-xs text-texte-secondaire">{nomOfficiel}</p>}
          </div>
          <Pastille ton={TON_STATUT[statut]} point className="shrink-0">
            {statut === "connecte" && estCrmActif ? "Actif" : BADGE_LABELS[statut]}
          </Pastille>
        </div>

        <p className="text-sm text-texte-secondaire">{description}</p>

        {statut === "connecte" && (connecteLe || apercu) && (
          <p className="text-xs text-texte-secondaire">
            {connecteLe && <>Connecté le {connecteLe}</>}
            {connecteLe && apercu && " · "}
            {apercu && <span className="font-mono">{apercu}</span>}
          </p>
        )}
        {statut === "connecte" && invitationReconnexion && urlAutorisation && (
          <p className="rounded-lg bg-brume px-3 py-2 text-xs text-texte-secondaire">
            {invitationReconnexion}{" "}
            <a href={urlAutorisation} className="font-medium text-bleu-texte underline">
              Se reconnecter
            </a>
          </p>
        )}
        {statut === "erreur" && (
          <p role="status" className="rounded-lg bg-erreur-pastel/50 px-3 py-2 text-xs text-erreur-pastel-texte">
            {explicationErreur}
          </p>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          {methode === "cle_api" ? (
            statut === "connecte" || statut === "erreur" ? (
              <>
                <Bouton variante="secondaire" taille="petit" onClick={() => setModaleOuverte(true)}>
                  Modifier la clé
                </Bouton>
                <Bouton variante="secondaire" taille="petit" disabled={chargement} onClick={deconnecter}>
                  Déconnecter
                </Bouton>
              </>
            ) : (
              <Bouton taille="petit" onClick={() => setModaleOuverte(true)}>
                Connecter
              </Bouton>
            )
          ) : statut === "connecte" ? (
            <Bouton variante="secondaire" taille="petit" disabled={chargement} onClick={deconnecter}>
              Déconnecter
            </Bouton>
          ) : methode === "oauth" && urlAutorisation ? (
            <>
              <a href={urlAutorisation} className={classesBouton("principal", "petit")}>
                {statut === "erreur" ? "Reconnecter" : "Connecter"}
              </a>
              {statut === "erreur" && (
                <Bouton variante="discret" taille="petit" disabled={chargement} onClick={deconnecter}>
                  Déconnecter
                </Bouton>
              )}
            </>
          ) : (
            <Bouton variante="secondaire" taille="petit" onClick={() => setModaleOuverte(true)}>
              Bientôt disponible
            </Bouton>
          )}

          {necessiteConfig && statut === "connecte" && (
            <Bouton variante="discret" taille="petit" onClick={() => setModaleConfigOuverte(true)}>
              Configurer la base
            </Bouton>
          )}

          {peutEtreCrm && statut === "connecte" && !estCrmActif && (
            <Bouton variante="discret" taille="petit" disabled={chargement} onClick={utiliserCommeCrm}>
              Utiliser comme CRM actif
            </Bouton>
          )}

          {process.env.NODE_ENV === "development" && (
            <button
              type="button"
              disabled={chargement}
              onClick={basculerStatutDev}
              className="text-[11px] text-texte-secondaire underline disabled:opacity-50"
            >
              Basculer (dev)
            </button>
          )}
        </div>
      </div>

      {methode === "cle_api" ? (
        <ConnexionCleApiModal
          ouvert={modaleOuverte}
          fournisseur={fournisseur}
          nom={nom}
          aide={aide}
          onFermer={() => setModaleOuverte(false)}
          onConnecte={(resultat) => {
            setStatut(resultat.statut as StatutIntegration);
            setApercu(resultat.apercu);
            setMessageErreur(resultat.messageErreur);
            setModaleOuverte(false);
          }}
        />
      ) : methode === "oauth_bientot" ? (
        <ModaleAVenir
          ouvert={modaleOuverte}
          titre={`Connexion à ${nom}`}
          description={`Cette intégration sera bientôt disponible. Vous pourrez bientôt connecter ${nom} directement depuis AkilAI.`}
          onFermer={() => setModaleOuverte(false)}
        />
      ) : null}

      {necessiteConfig && (
        <ConfigurerBaseNotionModal
          ouvert={modaleConfigOuverte}
          configInitiale={config}
          onFermer={() => setModaleConfigOuverte(false)}
          onEnregistre={(nouvelleConfig) => setConfig(nouvelleConfig)}
        />
      )}
    </>
  );
}
