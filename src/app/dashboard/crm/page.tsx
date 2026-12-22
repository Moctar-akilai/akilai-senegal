import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { NouveauContactModal } from "./NouveauContactModal";
import { ImportContactsModal } from "./ImportContactsModal";
import { ListeContacts } from "./ListeContacts";
import { etiquettesDuCompte, listerContacts, lireFiltresContacts } from "@/lib/crm/contacts";
import { BoutonLien, EnTetePage } from "@/components/ui";
import { LogoAvecRepli } from "../integrations/LogoAvecRepli";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { interrogerBaseNotion, mapperPageNotionEnContact, type ContactNotion } from "@/lib/integrations/notion";
import type { ConfigIntegration, CrmActif } from "@/lib/integrations/fournisseurs";

function formatDate(date: string | null) {
  if (!date) return "—";
  return new Date(date).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

// ---------------------------------------------------------------------
// CRM lu en direct depuis Notion (lecture seule — voir
// src/lib/integrations/notion.ts). Rendu séparé du CRM natif ci-dessous :
// pas les mêmes données (KPIs, recherche/filtre par statut) donc pas de
// sens à les partager telles quelles.
// ---------------------------------------------------------------------
async function CrmNotion({ gestionnaireId }: { gestionnaireId: string }) {
  const supabase = createServiceClient();

  const { data: integration } = await supabase
    .from("integrations")
    .select("cle_api_chiffree, config")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("fournisseur", "notion")
    .maybeSingle();

  const config = (integration?.config as ConfigIntegration | null) ?? null;

  const messageConfiguration =
    "La connexion Notion n'est pas encore configurée pour afficher un CRM. Choisissez une base et faites correspondre ses colonnes depuis Intégrations.";

  if (!integration?.cle_api_chiffree || !config?.database_id || !config.mapping?.nom || !config.mapping?.telephone) {
    return <EtatCrmNotion titre="Configuration Notion requise" message={messageConfiguration} />;
  }

  let contacts: ContactNotion[];
  try {
    const cleApi = dechiffrerCleApi(integration.cle_api_chiffree);
    const pages = await interrogerBaseNotion(cleApi, config.database_id);
    contacts = pages.map((page) => mapperPageNotionEnContact(page, config.mapping));
  } catch (erreur) {
    console.error("[crm] Échec de la lecture de la base Notion:", erreur);
    return (
      <EtatCrmNotion
        titre="Impossible de lire la base Notion"
        message={
          erreur instanceof Error
            ? erreur.message
            : "La clé API a peut-être été révoquée, ou la base supprimée/déplacée."
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-semibold text-encre">CRM</h1>
      </div>

      <BandeauNotion />

      {contacts.length === 0 ? (
        <div className="rounded-lg border border-dashed border-bordure p-8 text-center text-sm text-texte-secondaire">
          Aucune ligne trouvée dans cette base Notion.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)]">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-bordure text-xs font-medium uppercase tracking-wide text-texte-secondaire">
              <tr>
                <th className="px-4 py-3">Nom</th>
                <th className="px-4 py-3">Téléphone</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Dernière modification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bordure">
              {contacts.map((c) => (
                <tr key={c.id} className="hover:bg-bordure/60">
                  <td className="px-4 py-3">
                    <Link href={`/dashboard/crm/${c.id}`} className="font-medium text-encre hover:underline">
                      {c.nom || `Contact sans nom (${c.telephone || c.id})`}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-texte-secondaire">{c.telephone || "—"}</td>
                  <td className="px-4 py-3 text-texte-secondaire">{c.email || "—"}</td>
                  <td className="px-4 py-3">
                    {c.statut ? (
                      <span className="rounded-full bg-neutre-pastel px-2 py-0.5 text-xs font-medium text-neutre-pastel-texte">
                        {c.statut}
                      </span>
                    ) : (
                      <span className="text-texte-secondaire">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-texte-secondaire">{formatDate(c.derniereModification)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BandeauNotion() {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-bordure bg-neutre-pastel/40 px-4 py-3">
      <LogoAvecRepli src="/logos/notion.png" initiales="NO" />
      <p className="text-sm text-encre">
        Données synchronisées en direct depuis Notion — lecture seule, le statut affiché est celui de
        Notion.
      </p>
    </div>
  );
}

function EtatCrmNotion({ titre, message }: { titre: string; message: string }) {
  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-semibold text-encre">CRM</h1>
      <BandeauNotion />
      <div className="rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] p-8 text-center">
        <p className="text-sm font-medium text-encre">{titre}</p>
        <p className="mt-1 text-sm text-texte-secondaire">{message}</p>
        <Link
          href="/dashboard/integrations"
          className="mt-4 inline-block rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol"
        >
          Aller à Intégrations
        </Link>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// CRM natif AkilAI (table contacts) : tableau filtré, actions groupées,
// import et export (refonte, étape 6).
// ---------------------------------------------------------------------
export default async function CrmPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const filtres = lireFiltresContacts(await searchParams);

  // Client service_role avec gestionnaire_id venant de la session.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const { data: parametresCompte } = await supabase
    .from("parametres_compte")
    .select("crm_actif, fuseau_horaire")
    .eq("gestionnaire_id", user.id)
    .maybeSingle();
  const crmActif = (parametresCompte?.crm_actif ?? "crm_akilai") as CrmActif;

  if (crmActif === "notion") {
    return <CrmNotion gestionnaireId={user.id} />;
  }

  const [{ contacts, total }, etiquettes, { data: segments }] = await Promise.all([
    listerContacts(supabase, user.id, filtres),
    etiquettesDuCompte(supabase, user.id),
    supabase.from("segments_contacts").select("id, nom, type").eq("gestionnaire_id", user.id).order("nom", { ascending: true }).limit(200),
  ]);

  return (
    <div>
      <EnTetePage
        titre="Contacts"
        description="Toutes les personnes qui vous ont écrit ou que vous avez importées, avec leur accord pour recevoir vos messages WhatsApp."
        actions={
          <>
            <BoutonLien variante="discret" href="/dashboard/campagnes?vue=segments">
              Segments
            </BoutonLien>
            <ImportContactsModal />
            <NouveauContactModal />
          </>
        }
      />
      <ListeContacts
        contacts={contacts}
        total={total}
        filtres={filtres}
        etiquettes={etiquettes}
        segments={((segments ?? []) as { id: string; nom: string; type: string | null }[]).map((s) => ({ id: s.id, nom: s.nom, type: s.type ?? "dynamique" }))}
        fuseau={parametresCompte?.fuseau_horaire ?? "Africa/Dakar"}
      />
    </div>
  );
}
