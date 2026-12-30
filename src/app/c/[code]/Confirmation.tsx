"use client";

import { useEffect, useState } from "react";
import { CircleCheck, Info, LoaderCircle } from "lucide-react";
import { classesBouton } from "@/components/ui";
import { textesCheckout, type EtatCheckout } from "@/lib/restaurant/paiements/checkout-commun";

// Écrans de fin de la page de paiement. Après le paiement, la page relit
// seulement l'état (toutes les 2 s, 90 s au plus) : « Merci, c'est payé ✓ »
// n'apparaît qu'une fois la commande confirmée par le serveur (webhook du
// fournisseur ou vérification), jamais sur la seule foi du formulaire.

export function EcranFin({ icone, titre, detail, whatsapp, libelleRetour }: { icone: "ok" | "info" | "attente"; titre: string; detail: string; whatsapp: string | null; libelleRetour: string }) {
  const Icone = icone === "ok" ? CircleCheck : icone === "attente" ? LoaderCircle : Info;
  return (
    <section role="status" aria-live="polite" className="rounded-2xl border border-bordure bg-carte p-6 text-center shadow-sm">
      <Icone
        aria-hidden="true"
        className={`mx-auto h-14 w-14 ${icone === "ok" ? "text-succes" : icone === "attente" ? "animate-spin text-texte-secondaire" : "text-texte-secondaire"}`}
      />
      <h1 className="mt-4 font-display text-xl font-semibold text-encre">{titre}</h1>
      <p className="mt-2 text-sm text-texte-secondaire">{detail}</p>
      {whatsapp && (
        <a href={whatsapp} className={classesBouton("principal", "normal", "mt-5 w-full min-h-12 text-base")}>
          {libelleRetour}
        </a>
      )}
    </section>
  );
}

export function Confirmation({ code, tu, commerce, whatsapp, redirection }: { code: string; tu: boolean; commerce?: boolean; whatsapp: string | null; redirection?: string | null }) {
  const t = textesCheckout(tu, commerce);
  const [etat, setEtat] = useState<EtatCheckout | "attente">("attente");
  const [long, setLong] = useState(false);

  useEffect(() => {
    let arret = false;
    const debut = Date.now();
    async function relire() {
      try {
        const r = await fetch(`/api/restaurant/checkout/${code}`, { cache: "no-store" });
        const j = (await r.json()) as { ok: boolean; data?: { etat: EtatCheckout } };
        if (j.ok && j.data && j.data.etat !== "a_payer") {
          setEtat(j.data.etat);
          return;
        }
      } catch {
        // Réseau coupé : on réessaie au tour suivant.
      }
      if (Date.now() - debut > 20_000) setLong(true);
      if (!arret && Date.now() - debut < 90_000) setTimeout(relire, 2000);
    }
    relire();
    return () => {
      arret = true;
    };
  }, [code]);

  if (etat === "payee") return <EcranFin icone="ok" titre={t.payee} detail={t.payeeDetail} whatsapp={whatsapp} libelleRetour={t.retour} />;
  if (etat === "expiree") return <EcranFin icone="info" titre={t.expiree} detail={t.expireeDetail} whatsapp={whatsapp} libelleRetour={t.retour} />;
  if (etat === "annulee") return <EcranFin icone="info" titre={t.annulee} detail={t.annuleeDetail} whatsapp={whatsapp} libelleRetour={t.retour} />;
  return (
    <>
      <EcranFin icone="attente" titre={t.attente} detail={long ? t.attenteLongue : ""} whatsapp={long ? whatsapp : null} libelleRetour={t.retour} />
      {long && redirection && (
        <a href={redirection} className={classesBouton("secondaire", "normal", "w-full")}>
          Je n&apos;ai pas encore payé
        </a>
      )}
    </>
  );
}
