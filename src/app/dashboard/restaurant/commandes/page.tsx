import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage, Onglets } from "@/components/ui";
import { utcVersLocal } from "@/lib/fuseau";
import { adresseEtablissement, lireEtablissementCommande, listerCommandes } from "@/lib/restaurant/commandes";
import { chargerEtablissement } from "../donnees";
import { EcranCommandes } from "@/components/commandes/EcranCommandes";
import { HistoriqueCommandes } from "@/components/commandes/HistoriqueCommandes";
import { DossiersReclamation } from "./DossiersReclamation";
import { listerDossiersReclamation } from "@/lib/restaurant/reclamations";

// Restaurant → Commandes : écran de cuisine (tablette) en colonnes par statut,
// avec alerte sonore, et historique avec recherche et filtres (?vue=historique).
export default async function CommandesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { etablissements, courant } = await chargerEtablissement(supabase, user.id, sp.e);
  // Heures de l'écran dans le fuseau de l'établissement (migration 066).
  const etab = await lireEtablissementCommande(supabase, user.id, courant.id);
  const fuseau = etab.fuseau_horaire;
  const vue = sp.vue === "historique" ? "historique" : "cuisine";
  const suffixe = etablissements.length > 1 ? `&e=${etab.id}` : "";
  const maintenant = new Date();
  const dossiers = await listerDossiersReclamation(supabase, user.id, etab.id, maintenant).catch(() => []);

  const onglets = (
    <div className="mb-4">
      <Onglets
        onglets={[
          { id: "cuisine", label: "En cours", href: `/dashboard/restaurant/commandes?vue=cuisine${suffixe}` },
          { id: "historique", label: "Historique", href: `/dashboard/restaurant/commandes?vue=historique${suffixe}` },
        ]}
        actif={vue}
        label="Commandes"
      />
    </div>
  );

  if (vue === "historique") {
    const filtres = { recherche: sp.q, statut: sp.statut, mode: sp.mode, jour: sp.jour };
    const commandes = await listerCommandes(supabase, user.id, etab.id, "historique", filtres);
    return (
      <div key={etab.id} className="mx-auto max-w-6xl">
        <EnTetePage titre="Commandes" description="Toutes les commandes prises par votre assistant." />
        {onglets}
        <DossiersReclamation dossiers={dossiers} fuseau={fuseau} />
        <HistoriqueCommandes commandes={commandes} filtres={filtres} fuseau={fuseau} etablissementId={etablissements.length > 1 ? etab.id : null} />
      </div>
    );
  }

  const aujourdHui = utcVersLocal(maintenant, fuseau).date;
  const commandes = (await listerCommandes(supabase, user.id, etab.id, "cuisine", {}, maintenant)).filter((c) => {
    if (c.statut === "terminee") return utcVersLocal(c.terminee_le ?? c.created_at, fuseau).date === aujourdHui;
    // Refusées ou annulées : seulement si un paiement en ligne reste à rembourser.
    if (c.statut === "refusee" || c.statut === "annulee") return c.paiement_statut === "a_rembourser";
    return true;
  });
  const adresse = await adresseEtablissement(supabase, user.id, etab);
  return (
    <div key={etab.id} className="mx-auto max-w-[1600px]" data-ecran-commandes>
      {onglets}
      <DossiersReclamation dossiers={dossiers} fuseau={fuseau} />
      <EcranCommandes
        gestionnaireId={user.id}
        commandes={commandes}
        fuseau={fuseau}
        etablissements={etablissements.map((e) => ({ id: e.id, nom: e.nom }))}
        etablissement={{
          id: etab.id,
          nom: etab.nom,
          adresse: adresse ? `${adresse.nom}, ${adresse.adresse}` : null,
          expedition: etab.reglages.livraison.expedition,
          prestataire: etab.reglages.livraison.prestataire,
          livreurs: etab.reglages.livraison.livreurs.filter((l) => l.accord_le).length,
          preparation: etab.reglages.preparation_minutes,
          delaiLivraison: etab.reglages.livraison.delai_minutes,
          delaiAcceptation: etab.reglages.delai_acceptation_minutes,
          acceptationAuto: etab.reglages.acceptation_auto_payees,
          actives: etab.reglages.commandes_actives,
        }}
      />
    </div>
  );
}
