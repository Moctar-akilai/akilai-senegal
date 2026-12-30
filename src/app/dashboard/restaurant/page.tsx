import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { BoutonLien, Carte, EnTeteCarte, EnTetePage, Pastille } from "@/components/ui";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { calculerPeriodes } from "@/lib/statistiques/statistiques-commun";
import { etablissementsCommande } from "@/lib/restaurant/commandes";
import { comptesPaiement } from "@/lib/restaurant/paiements/paiements";
import { nomFournisseur } from "@/lib/restaurant/paiements/paiements-commun";
import { lireStatistiquesFidelisation, lireStatistiquesRestaurant } from "@/lib/restaurant/statistiques-serveur";
import { aDesCommandes } from "@/lib/restaurant/statistiques-restaurant";
import { IndicateursFidelisation, IndicateursRestaurant } from "../statistiques/SectionRestaurant";
import { exigerModuleRestaurant } from "./donnees";
import { fuseauCommun } from "@/lib/restaurant/fuseau-etablissement";

// Arrivée de la rubrique Restaurant (R1-c) : résumé des 7 derniers jours,
// commandes à traiter et à rembourser, état des réglages.
export default async function RestaurantApercu() {
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  await exigerModuleRestaurant(supabase, user.id);
  // Fuseau des établissements (le premier s'ils diffèrent), sinon du compte.
  const fuseau = fuseauCommun(await etablissementsCommande(supabase, user.id), await lireFuseau(supabase, user.id));
  const periodes = calculerPeriodes("7j", new Date(), fuseau);
  const [stats, etablissements, comptes, { count: nouvelles }, { count: aRembourser }, fidelisation] = await Promise.all([
    lireStatistiquesRestaurant(supabase, user.id, periodes, fuseau),
    etablissementsCommande(supabase, user.id),
    comptesPaiement(supabase, user.id),
    supabase.from("restaurant_commandes").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id).eq("metier", "restaurant").eq("statut", "nouvelle"),
    supabase.from("restaurant_commandes").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id).eq("metier", "restaurant").eq("paiement_statut", "a_rembourser"),
    lireStatistiquesFidelisation(supabase, user.id, periodes.courante),
  ]);
  const a = stats.actuelles;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <EnTetePage
        titre="Restaurant"
        description="Les commandes prises par votre assistant sur les 7 derniers jours, comparées aux 7 jours précédents."
        actions={
          <BoutonLien href="/dashboard/restaurant/commandes" variante="principal">
            Écran Commandes
          </BoutonLien>
        }
      />

      {((nouvelles ?? 0) > 0 || (aRembourser ?? 0) > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {(nouvelles ?? 0) > 0 && (
            <Link href="/dashboard/restaurant/commandes" className="flex items-center justify-between gap-3 rounded-lg border border-attention bg-attention-pastel px-4 py-3 text-sm text-attention-pastel-texte hover:underline">
              <span>
                {nouvelles} commande{(nouvelles ?? 0) > 1 ? "s" : ""} à accepter
              </span>
              <span aria-hidden="true">→</span>
            </Link>
          )}
          {(aRembourser ?? 0) > 0 && (
            <Link href="/dashboard/restaurant/commandes?vue=historique&statut=refusee" className="flex items-center justify-between gap-3 rounded-lg border border-bordure-forte bg-carte px-4 py-3 text-sm text-encre hover:underline">
              <span>
                {aRembourser} commande{(aRembourser ?? 0) > 1 ? "s" : ""} payée{(aRembourser ?? 0) > 1 ? "s" : ""} à rembourser
              </span>
              <span aria-hidden="true">→</span>
            </Link>
          )}
        </div>
      )}

      <Carte>
        <EnTeteCarte
          titre="7 derniers jours"
          description="Vraies commandes seulement."
          action={
            <Link href="/dashboard/statistiques?periode=7j" className="text-sm font-medium text-bleu-texte hover:underline">
              Toutes les statistiques
            </Link>
          }
        />
        {aDesCommandes(a) ? (
          <IndicateursRestaurant a={a} b={stats.precedentes} complet={false} />
        ) : (
          <p className="rounded-lg border border-dashed border-bordure-forte px-4 py-8 text-center text-sm text-texte-secondaire">Pas encore de commande sur cette période.</p>
        )}
      </Carte>

      {fidelisation.clients > 0 && (
        <Carte>
          <EnTeteCarte
            titre="Fidélisation"
            description="Sur les 7 derniers jours."
            action={
              <Link href="/dashboard/restaurant/fidelisation" className="text-sm font-medium text-bleu-texte hover:underline">
                Avis et relances
              </Link>
            }
          />
          <IndicateursFidelisation f={fidelisation} />
        </Carte>
      )}

      <Carte>
        <EnTeteCarte titre="Établissements" description="Prise de commande par l'assistant et paiement en ligne." />
        <ul className="divide-y divide-bordure">
          {etablissements.map((e) => {
            const compte = comptes[e.id];
            const actives = e.reglages.commandes_actives && e.reglages.modes.length > 0;
            return (
              <li key={e.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-encre">{e.nom}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Pastille ton={actives ? "succes" : "neutre"}>{actives ? "Commandes actives" : "Commandes désactivées"}</Pastille>
                    {compte ? (
                      <Pastille ton={compte.statut === "erreur" ? "erreur" : compte.mode_test ? "attention" : "succes"}>
                        {nomFournisseur(compte.fournisseur)}
                        {compte.mode_test ? " · mode test" : ""}
                        {compte.statut === "erreur" ? " · à vérifier" : ""}
                      </Pastille>
                    ) : (
                      <Pastille ton="neutre">Paiement en ligne non connecté</Pastille>
                    )}
                  </div>
                </div>
                <div className="flex gap-2">
                  <BoutonLien href={`/dashboard/restaurant/reglages?vue=commandes&e=${e.id}`} variante="secondaire" taille="petit">
                    Réglages
                  </BoutonLien>
                  <BoutonLien href={`/dashboard/restaurant/reglages?vue=paiement&e=${e.id}`} variante="discret" taille="petit">
                    Paiement
                  </BoutonLien>
                </div>
              </li>
            );
          })}
        </ul>
      </Carte>
    </div>
  );
}
