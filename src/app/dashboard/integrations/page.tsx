import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import {
  CATEGORIES_INTEGRATIONS,
  FOURNISSEURS_CRM_EXTERNES,
  FOURNISSEURS_NECESSITANT_CONFIG,
  type ConfigIntegration,
  type CrmActif,
  type StatutIntegration,
} from "@/lib/integrations/fournisseurs";
import { dechiffrerCleApi, apercuMasqueCleApi } from "@/lib/integrations/chiffrement";
import { autorisationAgendaAncienne, type ConfigGoogleCalendar } from "@/lib/integrations/google-calendar";
import { IntegrationCard } from "./IntegrationCard";
import { CrmAkilaiCard } from "./CrmAkilaiCard";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { BoutonLien, EnTetePage } from "@/components/ui";

type LigneIntegration = {
  statut: StatutIntegration;
  apercu: string | null;
  messageErreur: string | null;
  config: ConfigIntegration | null;
  reconnexionConseillee: boolean;
  connecteLe: string | null;
};

export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{ google_calendar?: string; message?: string }>;
}) {
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const params = await searchParams;

  const [{ data: integrations }, { data: parametresCompte }, fuseau] = await Promise.all([
    supabase
      .from("integrations")
      .select("fournisseur, statut, cle_api_chiffree, message_erreur, config, connecte_le")
      .eq("gestionnaire_id", user.id),
    supabase.from("parametres_compte").select("crm_actif").eq("gestionnaire_id", user.id).maybeSingle(),
    lireFuseau(supabase, user.id),
  ]);

  const crmActif = (parametresCompte?.crm_actif ?? "crm_akilai") as CrmActif;

  // L'aperçu masqué est calculé ici, côté serveur (Server Component) : la
  // clé n'est déchiffrée que le temps de produire un aperçu tronqué, jamais
  // envoyée en clair au navigateur. Les lignes sans cle_api_chiffree
  // (ex. celles créées par le bascule "dev") n'ont simplement pas d'aperçu.
  const donneesParFournisseur = new Map<string, LigneIntegration>();
  for (const i of integrations ?? []) {
    let apercu: string | null = null;
    if (i.cle_api_chiffree) {
      try {
        apercu = apercuMasqueCleApi(dechiffrerCleApi(i.cle_api_chiffree));
      } catch (erreur) {
        console.error(
          "[integrations] Échec du déchiffrement pour fournisseur=",
          i.fournisseur,
          ":",
          erreur
        );
      }
    }
    donneesParFournisseur.set(i.fournisseur, {
      statut: i.statut as StatutIntegration,
      apercu,
      messageErreur: i.message_erreur,
      // Seule la configuration des fournisseurs à paramétrer (Notion,
      // Airtable : base et correspondances) part au navigateur : celle de
      // Google Agenda contient les jetons, même chiffrés ils restent ici.
      config: FOURNISSEURS_NECESSITANT_CONFIG.includes(i.fournisseur as never) ? ((i.config as ConfigIntegration | null) ?? null) : null,
      // Google Agenda connecté avec l'ancienne autorisation (accès complet).
      reconnexionConseillee:
        i.fournisseur === "google_calendar" && i.statut === "connecte" && autorisationAgendaAncienne(i.config as ConfigGoogleCalendar | null),
      connecteLe: i.connecte_le
        ? new Date(i.connecte_le).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: fuseau })
        : null,
    });
  }

  return (
    <div className="space-y-8">
      {params.google_calendar === "succes" && (
        <div role="status" className="rounded-lg border border-succes-pastel bg-succes-pastel/40 px-4 py-3 text-sm text-succes-pastel-texte">
          Google Agenda est connecté.
        </div>
      )}
      {params.google_calendar === "erreur" && (
        <div role="alert" className="rounded-lg border border-erreur-pastel bg-erreur-pastel/40 px-4 py-3 text-sm text-erreur-pastel-texte">
          Échec de la connexion à Google Agenda{params.message ? ` : ${params.message}` : "."}
        </div>
      )}

      <EnTetePage
        titre="Intégrations"
        description="Les outils que vous reliez à AkilAI. Vous pouvez déconnecter chacun à tout moment : AkilAI cesse alors d'y accéder."
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-bordure bg-carte px-4 py-3">
        <p className="text-sm text-texte-secondaire">
          WhatsApp, Facebook, Instagram et vos réseaux de publication se connectent dans Paramètres, rubrique Canaux et réseaux.
        </p>
        <BoutonLien href="/dashboard/parametres" variante="secondaire" taille="petit">
          Canaux et réseaux
        </BoutonLien>
      </div>

      {CATEGORIES_INTEGRATIONS.map((categorie) => (
        <section key={categorie.titre}>
          <h2 className="mb-3 font-display text-base font-semibold text-encre">{categorie.titre}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {categorie.fournisseurs.map((f) => {
              if (f.id === "crm_akilai") {
                return <CrmAkilaiCard key={f.id} estActifInitial={crmActif === "crm_akilai"} />;
              }
              const donnees = donneesParFournisseur.get(f.id);
              return (
                <IntegrationCard
                  key={f.id}
                  fournisseur={f.id}
                  nom={f.nom}
                  nomOfficiel={f.nomOfficiel}
                  description={f.description}
                  connecteLe={donnees?.connecteLe ?? null}
                  initiales={f.initiales}
                  logo={f.logo}
                  methode={f.methode}
                  aide={f.aide}
                  urlAutorisation={f.urlAutorisation}
                  statutInitial={donnees?.statut ?? "non_connecte"}
                  apercuInitial={donnees?.apercu ?? null}
                  messageErreurInitial={donnees?.messageErreur ?? null}
                  peutEtreCrm={FOURNISSEURS_CRM_EXTERNES.includes(f.id)}
                  estCrmActifInitial={crmActif === f.id}
                  necessiteConfig={FOURNISSEURS_NECESSITANT_CONFIG.includes(f.id)}
                  configInitiale={donnees?.config ?? null}
                  invitationReconnexion={
                    donnees?.reconnexionConseillee
                      ? "AkilAI demande désormais un accès limité aux événements de votre agenda. Reconnectez-vous pour l'appliquer."
                      : null
                  }
                />
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
