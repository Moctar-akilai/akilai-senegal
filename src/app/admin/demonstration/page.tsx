import { createServiceClient } from "@/lib/supabase/service";
import { lireReglagesDemoServeur } from "@/lib/restaurant/demo";
import { estimationCoutJourDemo, jourDemo, PHRASE_CONFIDENTIALITE } from "@/lib/restaurant/demo-commun";
import { lireTarifsCoutsReels } from "@/lib/couts/couts-commandes";
import { EtablissementsDemo, PurgeDemo, ReglagesDemoFormulaire } from "./ActionsDemo";

export const dynamic = "force-dynamic";

// Backoffice : restaurant de démonstration (migration 081). Le réglage
// « établissement de démonstration » n'existe qu'ici : invisible et non
// modifiable depuis le dashboard du client.
export default async function DemonstrationPage() {
  const supabase = createServiceClient();
  const jour = jourDemo(new Date());
  const [reglages, tarifs, { data: etabs }, { data: profils }, { data: compteurs }, { data: purges }] = await Promise.all([
    lireReglagesDemoServeur(supabase),
    lireTarifsCoutsReels(supabase),
    supabase.from("restaurant_etablissements").select("id, nom, gestionnaire_id, demonstration, commandes_actives, channel_account_id").eq("metier", "restaurant").order("created_at"),
    supabase.from("profils").select("id, nom"),
    supabase.from("demo_compteurs").select("messages, commandes, limite_annoncee_le").eq("jour", jour).limit(100000),
    supabase.from("demo_purges").select("a_blanc, avant, bilan, erreur, created_at").order("created_at", { ascending: false }).limit(5),
  ]);
  const nomCompte = new Map(((profils ?? []) as { id: string; nom: string | null }[]).map((p) => [p.id, p.nom ?? "—"]));
  const lignes = ((compteurs ?? []) as { messages: number; commandes: number; limite_annoncee_le: string | null }[]);
  const jourStats = {
    visiteurs: lignes.length,
    messages: lignes.reduce((s, l) => s + l.messages, 0),
    commandes: lignes.reduce((s, l) => s + l.commandes, 0),
    limites: lignes.filter((l) => l.limite_annoncee_le).length,
  };
  const estimation = estimationCoutJourDemo(reglages.messages_par_jour, tarifs);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-encre">Démonstration</h1>
        <p className="mt-1 text-sm text-texte-secondaire">
          Restaurant de démonstration du site vitrine : commande acceptée automatiquement après quelques secondes, ouvert à toute heure, étapes simulées avec les vrais messages de suivi, paiement simulé, aucun appel à la caisse ni aux livreurs. Les autres établissements ne changent pas : le restaurant accepte ou refuse chaque commande.
        </p>
      </div>

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ["Visiteurs aujourd'hui", jourStats.visiteurs],
          [`Messages reçus (plafond ${reglages.messages_par_jour})`, jourStats.messages],
          [`Commandes (plafond ${reglages.commandes_par_jour})`, jourStats.commandes],
          ["Limites atteintes", jourStats.limites],
        ].map(([l, v]) => (
          <div key={String(l)} className="rounded-lg border border-bordure bg-carte p-4">
            <p className="text-xs text-texte-secondaire">{l}</p>
            <p className="mt-1 font-display text-2xl font-semibold text-encre">{v}</p>
          </div>
        ))}
      </section>

      <EtablissementsDemo
        etablissements={((etabs ?? []) as { id: string; nom: string; gestionnaire_id: string; demonstration: boolean; commandes_actives: boolean }[]).map((e) => ({
          id: e.id,
          nom: e.nom,
          compte: nomCompte.get(e.gestionnaire_id) ?? "—",
          demonstration: e.demonstration,
          commandesActives: e.commandes_actives,
        }))}
      />

      <ReglagesDemoFormulaire reglages={reglages} estimation={estimation} />

      <PurgeDemo
        purgeActive={reglages.purge_active}
        conservation={reglages.conservation_jours}
        historique={((purges ?? []) as { a_blanc: boolean; avant: string; bilan: Record<string, unknown>; erreur: string | null; created_at: string }[])}
        etablissements={((etabs ?? []) as { id: string; nom: string; demonstration: boolean }[]).map((e) => ({ id: e.id, nom: e.nom, demonstration: e.demonstration }))}
      />

      <section className="space-y-2 rounded-lg border border-bordure bg-carte p-4">
        <h2 className="text-base font-semibold text-encre">Phrase pour la page de confidentialité</h2>
        <p className="rounded-lg bg-brume p-3 text-sm text-encre">{PHRASE_CONFIDENTIALITE}</p>
      </section>
    </div>
  );
}
