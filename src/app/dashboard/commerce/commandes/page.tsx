import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage, Onglets } from "@/components/ui";
import { EcranCommandes } from "@/components/commandes/EcranCommandes";
import { HistoriqueCommandes } from "@/components/commandes/HistoriqueCommandes";
import { commandesEnCours } from "@/lib/commerce/reglages";
import { lireReglagesCommerce } from "@/lib/commerce/commande-commun";
import { adresseEtablissement, lireEtablissementCommande, listerCommandes } from "@/lib/restaurant/commandes";
import { chargerBoutique } from "../donnees";

// Commerce → Commandes : même écran que le Restaurant (colonnes par statut,
// alerte sonore), puis historique (?vue=historique).
export default async function CommandesBoutiquePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { boutiques, courante, suffixe } = await chargerBoutique(supabase, user.id, sp.e);
  const vue = sp.vue === "historique" ? "historique" : "cuisine";
  const chemin = "/dashboard/commerce/commandes";
  const onglets = (
    <div className="mb-4">
      <Onglets
        onglets={[
          { id: "cuisine", label: "En cours", href: `${chemin}?vue=cuisine${suffixe}` },
          { id: "historique", label: "Historique", href: `${chemin}?vue=historique${suffixe}` },
        ]}
        actif={vue}
        label="Commandes"
      />
    </div>
  );
  if (vue === "historique") {
    const filtres = { recherche: sp.q, statut: sp.statut, mode: sp.mode, jour: sp.jour };
    const commandes = await listerCommandes(supabase, user.id, courante.id, "historique", filtres);
    return (
      <div key={courante.id} className="mx-auto max-w-6xl">
        <EnTetePage titre="Commandes" description="Toutes les commandes prises par votre assistant." />
        {onglets}
        <HistoriqueCommandes module="commerce" commandes={commandes} filtres={filtres} fuseau={courante.fuseau_horaire} etablissementId={boutiques.length > 1 ? courante.id : null} />
      </div>
    );
  }
  const [etab, commandes, { data: ligne }] = await Promise.all([
    lireEtablissementCommande(supabase, user.id, courante.id),
    commandesEnCours(supabase, user.id, courante.id),
    supabase.from("restaurant_etablissements").select("reglages_commerce").eq("id", courante.id).eq("gestionnaire_id", user.id).maybeSingle(),
  ]);
  const adresse = await adresseEtablissement(supabase, user.id, etab);
  const r = etab.reglages;
  const delais = lireReglagesCommerce((ligne as { reglages_commerce?: unknown } | null)?.reglages_commerce);
  return (
    <div key={courante.id} className="mx-auto max-w-[1600px]" data-ecran-commandes>
      {onglets}
      <EcranCommandes
        metier="commerce"
        gestionnaireId={user.id}
        commandes={commandes}
        fuseau={courante.fuseau_horaire}
        etablissements={boutiques.map((b) => ({ id: b.id, nom: b.nom }))}
        etablissement={{
          id: courante.id,
          nom: courante.nom,
          adresse: adresse ? `${adresse.nom}, ${adresse.adresse}` : null,
          expedition: r.livraison.expedition === "livreurs" ? "livreurs" : "prestataire",
          prestataire: r.livraison.prestataire,
          livreurs: r.livraison.livreurs.filter((l) => l.accord_le).length,
          preparation: 0,
          delaiLivraison: 0,
          delaiAcceptation: r.delai_acceptation_minutes,
          acceptationAuto: r.acceptation_auto_payees,
          actives: r.commandes_actives,
          delais: { livraison: delais.delai_livraison, retrait: delais.delai_retrait },
        }}
      />
    </div>
  );
}
