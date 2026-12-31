import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { lirePageCheckout } from "@/lib/restaurant/paiements/checkout";
import { textesCheckout } from "@/lib/restaurant/paiements/checkout-commun";
import { classesBouton } from "@/components/ui";
import { PaiementStripe } from "./PaiementStripe";
import { Confirmation, EcranFin } from "./Confirmation";
import { EnTete, Recapitulatif } from "./Vues";
import { PaiementDemo } from "./PaiementDemo";
import { RAPPEL_PAGE_DEMO } from "@/lib/restaurant/demo-commun";

// ============================================================================
// Page de paiement AkilAI (migration 075) : https://checkout.akilai.fr/<code>
// (et .sn), réécrite vers /c/<code>. S'ouvre dans le navigateur de WhatsApp :
// mobile d'abord, légère. Restaurant, récapitulatif, mode et adresse, puis
// le formulaire Stripe intégré (carte, Apple Pay, Google Pay) ou le bouton
// vers la page du fournisseur. La page ne confirme jamais un paiement : la
// commande passe « Payée » par le webhook ou la vérification du serveur.
// ============================================================================

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Paiement de la commande", robots: { index: false, follow: false }, referrer: "no-referrer" };
export const viewport: Viewport = { themeColor: "#ffffff", width: "device-width", initialScale: 1 };

export default async function PagePaiement({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ fin?: string }> }) {
  const [{ code }, { fin }] = await Promise.all([params, searchParams]);
  const page = await lirePageCheckout(createServiceClient(), code);
  const t = textesCheckout(page.tu, page.commerce);

  if (page.nouveauLien) redirect(page.nouveauLien);
  // Stripe sans clé publiable : la page Stripe actuelle, sans écran en plus.
  if (page.etat === "a_payer" && page.redirection && page.fournisseur === "stripe" && !fin) redirect(page.redirection);

  return (
    <main className="min-h-dvh bg-brume px-4 pb-10 pt-5">
      <div className="mx-auto w-full max-w-md space-y-4">
        <EnTete page={page} />
        {page.etat === "introuvable" && <EcranFin icone="info" titre={t.introuvable} detail={t.introuvableDetail} whatsapp={null} libelleRetour={t.retour} />}
        {page.etat === "expiree" && <EcranFin icone="info" titre={t.expiree} detail={t.expireeDetail} whatsapp={page.whatsapp} libelleRetour={t.retour} />}
        {page.etat === "annulee" && <EcranFin icone="info" titre={t.annulee} detail={t.annuleeDetail} whatsapp={page.whatsapp} libelleRetour={t.retour} />}
        {page.etat === "payee" && <EcranFin icone="ok" titre={t.payee} detail={t.payeeDetail} whatsapp={page.whatsapp} libelleRetour={t.retour} />}
        {page.etat === "a_payer" && fin && <Confirmation code={code} tu={page.tu} commerce={page.commerce} whatsapp={page.whatsapp} redirection={page.redirection} />}
        {page.etat === "a_payer" && !fin && (
          <>
            {page.recap && <Recapitulatif page={page} />}
            {page.demo ? (
              <PaiementDemo code={code} total={page.recap?.total ?? null} />
            ) : page.integre ? (
              <PaiementStripe commerce={page.commerce} code={code} publiable={page.integre.publiable} clientSecret={page.integre.clientSecret} tu={page.tu} whatsapp={page.whatsapp} />
            ) : page.redirection ? (
              <a href={page.redirection} className={classesBouton("principal", "normal", "w-full min-h-12 text-base")} rel="noopener">
                {t.payer} {page.recap?.total}
              </a>
            ) : (
              <EcranFin icone="info" titre={t.expiree} detail={t.expireeDetail} whatsapp={page.whatsapp} libelleRetour={t.retour} />
            )}
            <p className="text-center text-xs text-texte-secondaire">
              {page.demo ? RAPPEL_PAGE_DEMO : <>{page.fournisseur === "stripe" ? "Paiement sécurisé par Stripe" : page.fournisseur === "flutterwave" ? "Paiement sécurisé par Flutterwave" : "Paiement sécurisé par PayDunya"}, encaissé directement par {page.restaurant.nom}.</>}
            </p>
          </>
        )}
      </div>
    </main>
  );
}
