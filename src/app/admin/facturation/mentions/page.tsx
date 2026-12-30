import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { lireEmetteur, lireReglesTva } from "@/lib/abonnements/offres";
import { FormulaireEmetteur, ReglesTva } from "./FormulairesFiscalite";

// Backoffice : émetteur des factures et règles de TVA (migration 078).
// Valeurs à remplir après validation du comptable : rien n'est fixé dans le code.
export default async function MentionsPage() {
  const supabase = createServiceClient();
  const [emetteur, regles] = await Promise.all([lireEmetteur(supabase), lireReglesTva(supabase)]);
  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/facturation" className="text-sm text-texte-secondaire hover:text-encre">← Facturation &amp; Paiements</Link>
        <h1 className="mt-1 font-display text-2xl font-semibold text-encre">Mentions légales et TVA</h1>
        <p className="mt-1 text-sm text-texte-secondaire">
          À remplir après validation par votre comptable. Une facture ne pourra être émise que si une règle de TVA s&apos;applique au client (pays et type de client, réglés sur sa fiche).
        </p>
      </div>
      <FormulaireEmetteur initial={emetteur} />
      <ReglesTva regles={regles} />
    </div>
  );
}
