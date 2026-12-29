import { Bike, MapPin, ShoppingBag, UtensilsCrossed } from "lucide-react";
import type { PageCheckout } from "@/lib/restaurant/paiements/checkout";

// En-tête (logo et nom du restaurant) et récapitulatif de la page de paiement.

export function EnTete({ page }: { page: PageCheckout }) {
  return (
    <header className="flex items-center gap-3">
      {page.restaurant.logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={page.restaurant.logo} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl border border-bordure bg-carte object-contain" />
      ) : (
        <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-encre text-blanc">
          <UtensilsCrossed className="h-5 w-5" />
        </span>
      )}
      <div className="min-w-0">
        <p className="line-clamp-2 font-display text-lg font-semibold leading-tight text-encre">{page.restaurant.nom}</p>
        {page.recap && <p className="text-xs text-texte-secondaire">Commande {page.recap.numero}</p>}
      </div>
      {page.modeTest && <span className="ml-auto shrink-0 rounded-full bg-attention-pastel px-2 py-0.5 text-xs font-medium text-attention-pastel-texte">Mode test</span>}
    </header>
  );
}

export function Recapitulatif({ page }: { page: PageCheckout }) {
  const r = page.recap!;
  const IconeMode = r.adresse ? Bike : r.mode.startsWith("Sur place") ? UtensilsCrossed : ShoppingBag;
  return (
    <section aria-label="Récapitulatif de la commande" className="rounded-2xl border border-bordure bg-carte p-4 shadow-sm">
      <ul className="space-y-2.5">
        {r.lignes.map((l, i) => (
          <li key={i} className="flex gap-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="text-encre">{l.libelle}</p>
              {l.detail && <p className="text-xs text-texte-secondaire">{l.detail}</p>}
            </div>
            <span className="shrink-0 tabular-nums text-encre">{l.montant}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-3 space-y-1.5 border-t border-bordure pt-3 text-sm">
        {r.frais.map((f) => (
          <div key={f.libelle} className="flex justify-between gap-3 text-texte-secondaire">
            <dt>{f.libelle}</dt>
            <dd className="tabular-nums">{f.montant}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 pt-1 font-display text-lg font-semibold text-encre">
          <dt>Total</dt>
          <dd className="tabular-nums">{r.total}</dd>
        </div>
      </dl>
      <div className="mt-3 space-y-1.5 border-t border-bordure pt-3 text-sm text-encre">
        <p className="flex items-center gap-2">
          <IconeMode className="h-4 w-4 shrink-0 text-texte-secondaire" aria-hidden="true" />
          {r.mode}
        </p>
        {r.adresse && (
          <p className="flex items-start gap-2">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-texte-secondaire" aria-hidden="true" />
            <span className="min-w-0">{r.adresse}</span>
          </p>
        )}
      </div>
    </section>
  );
}
