import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage, Onglets } from "@/components/ui";
import { commandesEnCours } from "@/lib/commerce/reglages";
import { lireReglagesCommerce } from "@/lib/commerce/commande-commun";
import { adresseEtablissement, lireEtablissementCommande, listerCommandes } from "@/lib/restaurant/commandes";
import { HistoriqueCommandes } from "@/app/dashboard/restaurant/commandes/HistoriqueCommandes";
import { SelecteurBoutique } from "../commun";
import { chargerBoutique } from "../donnees";
import { EcranBoutique } from "./EcranBoutique";

// Commerce → Commandes : commandes à traiter, puis historique (?vue=historique).
export default async function CommandesBoutiquePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { boutiques, courante, suffixe } = await chargerBoutique(supabase, user.id, sp.e);
  const vue = sp.vue === "historique" ? "historique" : "encours";
  const chemin = "/dashboard/commerce/commandes";
  const entete = (
    <>
      <EnTetePage titre="Commandes" description="Les commandes prises par votre assistant sur WhatsApp." actions={<SelecteurBoutique boutiques={boutiques} courante={courante.id} chemin={`${chemin}?vue=${vue}`} />} />
      <div className="mb-4">
        <Onglets
          onglets={[
            { id: "encours", label: "En cours", href: `${chemin}?vue=encours${suffixe}` },
            { id: "historique", label: "Historique", href: `${chemin}?vue=historique${suffixe}` },
          ]}
          actif={vue}
          label="Commandes"
        />
      </div>
    </>
  );
  if (vue === "historique") {
    const filtres = { recherche: sp.q, statut: sp.statut, mode: sp.mode, jour: sp.jour };
    const commandes = await listerCommandes(supabase, user.id, courante.id, "historique", filtres);
    return (
      <div key={courante.id} className="mx-auto max-w-6xl">
        {entete}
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
  const reglages = lireReglagesCommerce((ligne as { reglages_commerce?: unknown } | null)?.reglages_commerce);
  return (
    <div key={courante.id} className="mx-auto max-w-6xl">
      {entete}
      <EcranBoutique
        gestionnaireId={user.id}
        commandes={commandes}
        boutique={{
          id: courante.id,
          nom: courante.nom,
          fuseau: courante.fuseau_horaire,
          adresse: adresse?.adresse ?? null,
          actives: etab.reglages.commandes_actives,
          delaiAcceptation: etab.reglages.delai_acceptation_minutes,
          delaiLivraison: reglages.delai_livraison,
          delaiRetrait: reglages.delai_retrait,
          livreurs: etab.reglages.livraison.expedition === "livreurs" ? etab.reglages.livraison.livreurs.filter((l) => l.accord_le).length : 0,
        }}
      />
    </div>
  );
}
