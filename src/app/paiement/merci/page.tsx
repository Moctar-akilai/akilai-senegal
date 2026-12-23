import type { Metadata } from "next";
import { Logo } from "@/components/ui";

// Page de retour après un paiement en ligne (Stripe, Flutterwave, PayDunya).
// Publique, sans aucune donnée : la commande n'est marquée payée qu'après
// vérification auprès du fournisseur, et le client est prévenu dans la
// conversation.
export const metadata: Metadata = { title: "Paiement — AkilAI", robots: { index: false } };

export default async function PaiementMerci({ searchParams }: { searchParams: Promise<{ etat?: string }> }) {
  const indisponible = (await searchParams).etat === "indisponible";
  if (indisponible) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-brume px-4 py-10">
        <div className="w-full max-w-md rounded-2xl border border-bordure bg-carte p-6 text-center shadow-sm">
          <div className="mb-5 flex justify-center">
            <Logo hauteur={32} />
          </div>
          <h1 className="font-display text-xl font-semibold text-encre">Lien de paiement expiré</h1>
          <p className="mt-3 text-sm text-texte-secondaire">Ce lien de paiement n&apos;est plus valable. Revenez à la conversation avec le restaurant pour commander de nouveau.</p>
        </div>
      </main>
    );
  }
  return (
    <main className="flex min-h-dvh items-center justify-center bg-brume px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-bordure bg-carte p-6 text-center shadow-sm">
        <div className="mb-5 flex justify-center">
          <Logo hauteur={32} />
        </div>
        <h1 className="font-display text-xl font-semibold text-encre">Merci !</h1>
        <p className="mt-3 text-sm text-texte-secondaire">
          Si votre paiement a abouti, vous recevrez sa confirmation dans la conversation avec le restaurant d&apos;ici une minute. Vous pouvez fermer cette page et revenir à la conversation.
        </p>
        <p className="mt-3 text-xs text-texte-secondaire">Le paiement est encaissé directement par le restaurant.</p>
      </div>
    </main>
  );
}
