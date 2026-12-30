import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { lireFormulesSupplementaires, lireOffres } from "@/lib/abonnements/offres";
import { EditeurOffres } from "./EditeurOffres";

// Backoffice : formules d'abonnement et leurs prix HT (migration 078).
// Aucun prix dans le code : tout se règle ici.
export default async function OffresPage() {
  const supabase = createServiceClient();
  const [offres, { data: comptes }, enPlus] = await Promise.all([lireOffres(supabase), supabase.from("parametres_compte").select("gestionnaire_id, plan, devise_facturation"), lireFormulesSupplementaires(supabase)]);
  const devises = new Map((comptes ?? []).map((c) => [c.gestionnaire_id, c.devise_facturation]));
  const utilisations: Record<string, { XOF: number; EUR: number }> = {};
  for (const c of [...(comptes ?? []), ...enPlus.map((f) => ({ plan: f.offre_code, devise_facturation: devises.get(f.gestionnaire_id) }))]) {
    const u = (utilisations[c.plan] ??= { XOF: 0, EUR: 0 });
    u[c.devise_facturation === "EUR" ? "EUR" : "XOF"] += 1;
  }
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/facturation" className="text-sm text-texte-secondaire hover:text-encre">← Facturation &amp; Paiements</Link>
        <h1 className="mt-1 font-display text-2xl font-semibold text-encre">Formules et prix</h1>
        <p className="mt-1 text-sm text-texte-secondaire">
          Prix hors taxes, par devise. Une devise laissée vide n&apos;est pas proposée. Le prix par commande ne s&apos;applique qu&apos;aux formules Restaurant et Commerce. La formule, la devise et la formule d&apos;un deuxième métier se règlent sur la fiche du client.
        </p>
      </div>
      <EditeurOffres offres={offres} utilisations={utilisations} />
    </div>
  );
}
