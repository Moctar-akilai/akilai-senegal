import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { lireOffres } from "@/lib/abonnements/offres";
import { EditeurOffres } from "./EditeurOffres";

// Backoffice : formules d'abonnement et leurs prix HT (migration 078).
// Aucun prix dans le code : tout se règle ici.
export default async function OffresPage() {
  const supabase = createServiceClient();
  const [offres, { data: comptes }] = await Promise.all([lireOffres(supabase), supabase.from("parametres_compte").select("plan, devise_facturation")]);
  const utilisations: Record<string, { XOF: number; EUR: number }> = {};
  for (const c of comptes ?? []) {
    const u = (utilisations[c.plan] ??= { XOF: 0, EUR: 0 });
    u[c.devise_facturation === "EUR" ? "EUR" : "XOF"] += 1;
  }
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/facturation" className="text-sm text-texte-secondaire hover:text-encre">← Facturation &amp; Paiements</Link>
        <h1 className="mt-1 font-display text-2xl font-semibold text-encre">Formules et prix</h1>
        <p className="mt-1 text-sm text-texte-secondaire">
          Prix hors taxes, par devise. Une devise laissée vide n&apos;est pas proposée. Le prix par commande ne s&apos;applique qu&apos;aux formules Restaurant. La formule et la devise d&apos;un client se règlent sur sa fiche.
        </p>
      </div>
      <EditeurOffres offres={offres} utilisations={utilisations} />
    </div>
  );
}
