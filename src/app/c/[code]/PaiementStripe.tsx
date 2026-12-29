"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { textesCheckout } from "@/lib/restaurant/paiements/checkout-commun";
import { Confirmation } from "./Confirmation";

// Formulaire Stripe intégré (Embedded Checkout) : Stripe.js est chargé
// depuis js.stripe.com (obligatoire chez Stripe), avec la clé publiable du
// restaurant. Carte, Apple Pay, Google Pay (si actifs sur son compte et le
// domaine enregistré), refus de carte et double authentification sont gérés
// dans le formulaire par Stripe. Formulaire qui ne s'ouvre pas → page
// sécurisée hébergée par Stripe (repli serveur).

type EmbeddedCheckout = { mount: (el: HTMLElement) => void; destroy: () => void };
type StripeJs = { initEmbeddedCheckout: (o: { fetchClientSecret: () => Promise<string>; onComplete?: () => void }) => Promise<EmbeddedCheckout> };
declare global {
  interface Window {
    Stripe?: (cle: string) => StripeJs;
  }
}

const SCRIPT = "https://js.stripe.com/v3/";

function chargerStripe(): Promise<NonNullable<Window["Stripe"]>> {
  if (window.Stripe) return Promise.resolve(window.Stripe);
  return new Promise((resoudre, rejeter) => {
    let s = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT}"]`);
    if (!s) {
      s = document.createElement("script");
      s.src = SCRIPT;
      s.async = true;
      document.head.appendChild(s);
    }
    s.addEventListener("load", () => (window.Stripe ? resoudre(window.Stripe) : rejeter(new Error("stripe"))));
    s.addEventListener("error", () => rejeter(new Error("stripe")));
  });
}

export function PaiementStripe({ code, publiable, clientSecret, tu, whatsapp }: { code: string; publiable: string; clientSecret: string; tu: boolean; whatsapp: string | null }) {
  const zone = useRef<HTMLDivElement>(null);
  const [etat, setEtat] = useState<"chargement" | "pret" | "termine" | "repli">("chargement");
  const t = textesCheckout(tu);

  useEffect(() => {
    let checkout: EmbeddedCheckout | null = null;
    let annule = false;
    async function repli() {
      setEtat("repli");
      try {
        const r = await fetch(`/api/restaurant/checkout/${code}/heberge`, { method: "POST" });
        const j = (await r.json()) as { ok: boolean; data?: { url: string } };
        if (j.ok && j.data?.url) window.location.href = j.data.url;
        else window.location.reload();
      } catch {
        window.location.reload();
      }
    }
    (async () => {
      try {
        const Stripe = await chargerStripe();
        checkout = await Stripe(publiable).initEmbeddedCheckout({ fetchClientSecret: async () => clientSecret, onComplete: () => setEtat("termine") });
        if (annule || !zone.current) return checkout.destroy();
        checkout.mount(zone.current);
        setEtat("pret");
      } catch (e) {
        console.error("[paiement] Formulaire Stripe non ouvert", (e as Error)?.message);
        if (!annule) repli();
      }
    })();
    return () => {
      annule = true;
      checkout?.destroy();
    };
  }, [code, publiable, clientSecret]);

  if (etat === "termine") return <Confirmation code={code} tu={tu} whatsapp={whatsapp} />;
  return (
    <section aria-label="Paiement" className="overflow-hidden rounded-2xl border border-bordure bg-carte shadow-sm">
      {etat !== "pret" && (
        <p className="flex items-center justify-center gap-2 p-6 text-sm text-texte-secondaire">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          {etat === "repli" ? t.erreurFormulaire : "Chargement du paiement sécurisé…"}
        </p>
      )}
      <div ref={zone} />
    </section>
  );
}
