import { Carte, EnTeteCarte } from "@/components/ui";
import { csv, libelleDelai, nombre, serieQuotidienne, variation, type Variation } from "@/lib/statistiques/statistiques-commun";
import { libelleMode } from "@/lib/restaurant/commandes-commun";
import { formaterPrix, type Devise } from "@/lib/restaurant/menu-commun";
import {
  aDesCommandes,
  deviseUnique,
  lignesCsvRestaurant,
  partSansIntervention,
  tauxVentes,
  type StatistiquesRestaurant,
} from "@/lib/restaurant/statistiques-restaurant";
import { GraphiqueHeures, GraphiqueParJour, Repartition } from "./Graphiques";
import { BoutonExport } from "./BoutonExport";
import { Indicateur, PasDeDonnees } from "./elements";
import type { StatistiquesFidelisation } from "@/lib/restaurant/fidelisation-commun";
import { LIBELLES_PROBLEME, TYPES_PROBLEME, type StatistiquesReclamations } from "@/lib/restaurant/reclamations-commun";

// Statistiques du module Restaurant (R1-c) : vraies commandes de la période,
// comparées à la période précédente. Utilisée par la page Statistiques et,
// en version courte, par l'aperçu de la rubrique Restaurant.

function montants(m: Partial<Record<Devise, number>>) {
  const e = Object.entries(m) as [Devise, number][];
  return e.length ? e.map(([d, v]) => formaterPrix(v, d)).join(" + ") : "—";
}

export function IndicateursRestaurant({ a, b, complet = true }: { a: StatistiquesRestaurant; b: StatistiquesRestaurant | null; complet?: boolean }) {
  const d = deviseUnique(a);
  const v = (f: (s: StatistiquesRestaurant) => number | null | undefined): Variation => (b ? variation(f(a), f(b)) : null);
  const partSans = partSansIntervention(a);
  const taux = tauxVentes(a);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Indicateur libelle="Commandes reçues" valeur={nombre(a.recues)} v={v((s) => s.recues)} />
      <Indicateur libelle="Chiffre d'affaires" aide="Commandes acceptées passées par AkilAI, hors refusées, annulées et remboursées." valeur={montants(a.chiffreAffaires)} v={v((s) => s.chiffreAffaires[d] ?? 0)} />
      <Indicateur libelle="Panier moyen" valeur={montants(a.panierMoyen)} v={v((s) => s.panierMoyen[d] ?? null)} />
      <Indicateur
        libelle="Sans intervention humaine"
        aide="Part des commandes acceptées prises par l'assistant sans message de votre équipe dans la conversation (commandes depuis le paiement en ligne seulement)."
        valeur={partSans === null ? "—" : `${partSans} %`}
        v={v((s) => partSansIntervention(s))}
      />
      {complet && (
        <>
          <Indicateur libelle="Payées en ligne" aide="Commandes acceptées payées par le lien de paiement de votre compte." valeur={a.enLigne.nombre ? `${nombre(a.enLigne.nombre)} · ${montants(a.enLigne.montant)}` : "0"} v={v((s) => s.enLigne.nombre)} />
          <Indicateur
            libelle="Ventes additionnelles"
            aide="Propositions faites après le récapitulatif, et part acceptée par vos clients."
            valeur={a.ventes.proposees ? `${nombre(a.ventes.acceptees)} / ${nombre(a.ventes.proposees)}${taux !== null ? ` · ${taux} %` : ""}` : "—"}
            v={v((s) => s.ventes.acceptees)}
          />
          {(a.ventesMenu?.proposees ?? 0) > 0 && (
            <Indicateur
              libelle="Extras dans le menu"
              aide="Commandes où le groupe « Un petit extra ? » a été montré dans le menu WhatsApp, et part où un extra a été ajouté."
              valeur={`${nombre(a.ventesMenu.acceptees)} / ${nombre(a.ventesMenu.proposees)} · ${Math.round((a.ventesMenu.acceptees / a.ventesMenu.proposees) * 100)} %`}
              v={v((s) => s.ventesMenu?.acceptees ?? 0)}
            />
          )}
          <Indicateur libelle="Refusées ou annulées" valeur={nombre(a.refusees + a.annulees)} v={v((s) => s.refusees + s.annulees)} inverse />
          <Indicateur libelle="Délai d'acceptation" aide="Temps moyen entre l'arrivée de la commande sur l'écran et son acceptation." valeur={libelleDelai(a.delaiAcceptationSecondes) ?? "—"} v={v((s) => s.delaiAcceptationSecondes)} inverse />
        </>
      )}
    </div>
  );
}

// R4 : fidélisation (clients qui reviennent, relances, codes, avis).
export function IndicateursFidelisation({ f }: { f: StatistiquesFidelisation }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Indicateur
        libelle="Clients qui reviennent"
        aide="Part des clients de la période qui avaient déjà commandé avant, ou qui ont commandé plusieurs fois sur la période."
        valeur={f.tauxRetour === null ? "—" : `${f.tauxRetour} % · ${nombre(f.revenants)} / ${nombre(f.clients)}`}
      />
      <Indicateur libelle="Commandes issues d'une relance" aide="Commandes passées dans les 7 jours qui suivent une relance « Ça fait longtemps ! » reçue." valeur={nombre(f.commandesRelance)} />
      <Indicateur
        libelle="Codes promo utilisés"
        aide={f.codes.length ? f.codes.map((c) => `${c.code} : ${c.nombre}`).join(" · ") : undefined}
        valeur={nombre(f.codesUtilises)}
      />
      <Indicateur libelle="Avis demandés" aide="Demandes d'avis Google envoyées, et clics sur le lien." valeur={`${nombre(f.avisDemandes)} · ${nombre(f.avisClics)} clic${f.avisClics > 1 ? "s" : ""}`} />
    </div>
  );
}

// Migration 060 : réclamations (par type, gestes accordés et leur coût, part
// traitée sans l'équipe).
export function IndicateursReclamations({ r }: { r: StatistiquesReclamations }) {
  const types = [...TYPES_PROBLEME.map((t) => ({ libelle: LIBELLES_PROBLEME[t], n: r.parType[t] })), { libelle: "Autre", n: r.parType.autre }].filter((x) => x.n > 0);
  const cout = Object.fromEntries(r.cout.map((c) => [c.devise, c.montant])) as Partial<Record<Devise, number>>;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Indicateur libelle="Réclamations" aide={types.length ? types.map((x) => `${x.libelle} : ${x.n}`).join(" · ") : undefined} valeur={nombre(r.total)} />
      <Indicateur libelle="Gestes accordés" aide="Gestes acceptés par le client, proposés par l'assistant selon vos réglages." valeur={nombre(r.gestes)} />
      <Indicateur libelle="Coût des gestes" aide="Estimé au moment du geste (montant du code, prix du plat ou frais de livraison)." valeur={montants(cout)} />
      <Indicateur libelle="Traitées sans l'équipe" aide="Réclamations réglées par l'assistant avec un geste accepté, sans transfert." valeur={r.partSansEquipe === null ? "—" : `${r.partSansEquipe} % · ${nombre(r.sansEquipe)}`} />
    </div>
  );
}

export function SectionRestaurant({ a, b, jours, nomPeriode, fidelisation, reclamations }: { a: StatistiquesRestaurant; b: StatistiquesRestaurant | null; jours: string[]; nomPeriode: string; fidelisation?: StatistiquesFidelisation | null; reclamations?: StatistiquesReclamations | null }) {
  const { entete, lignes } = lignesCsvRestaurant(a, b);
  const modes = Object.entries(a.parMode)
    .map(([m, n]) => ({ libelle: libelleMode(m), valeur: n }))
    .sort((x, y) => y.valeur - x.valeur);
  return (
    <Carte>
      <EnTeteCarte
        titre="Restaurant"
        description="Commandes prises par l'assistant et reçues sur l'écran Commandes. Seules les vraies commandes comptent."
        action={aDesCommandes(a) ? <BoutonExport contenu={csv(entete, lignes)} nomFichier={`statistiques-restaurant-${nomPeriode}.csv`} /> : undefined}
      />
      {!aDesCommandes(a) ? (
        <PasDeDonnees aide="Les commandes prises par l'assistant apparaîtront ici." />
      ) : (
        <div className="space-y-6">
          <IndicateursRestaurant a={a} b={b} />
          {fidelisation && (
            <div>
              <h3 className="mb-2 text-sm font-medium text-encre">Fidélisation</h3>
              <IndicateursFidelisation f={fidelisation} />
            </div>
          )}
          {reclamations && reclamations.total > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-medium text-encre">Réclamations</h3>
              <IndicateursReclamations r={reclamations} />
            </div>
          )}
          {a.ventes.acceptees > 0 && <p className="text-xs text-texte-secondaire">Ventes additionnelles acceptées après le récapitulatif : {montants(a.ventes.montant)} ajoutés aux commandes.</p>}
          {(a.ventesMenu?.acceptees ?? 0) > 0 && <p className="text-xs text-texte-secondaire">Extras ajoutés depuis le menu : {montants(a.ventesMenu.montant)}.</p>}
          <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-medium text-encre">Commandes par jour</h3>
              <GraphiqueParJour serie={serieQuotidienne(jours, a.parJour)} libelle="Commandes reçues" />
            </div>
            <div className="min-w-0">
              <h3 className="mb-3 text-sm font-medium text-encre">Par mode</h3>
              {modes.length ? <Repartition elements={modes} unite="commandes" /> : <p className="text-sm text-texte-secondaire">Pas encore de données</p>}
            </div>
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-medium text-encre">Heures de pointe</h3>
              <GraphiqueHeures heures={a.heures} libelle="Commandes reçues" />
            </div>
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-medium text-encre">Produits les plus vendus</h3>
              {a.produits.length === 0 ? (
                <p className="text-sm text-texte-secondaire">Pas encore de commande acceptée sur cette période.</p>
              ) : (
                <ol className="divide-y divide-bordure rounded-lg border border-bordure">
                  {a.produits.map((p, i) => (
                    <li key={`${p.devise}-${p.nom}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 truncate text-encre">
                        {i + 1}. {p.nom}
                      </span>
                      <span className="shrink-0 tabular-nums text-texte-secondaire">
                        {nombre(p.quantite)} · {formaterPrix(p.montant, p.devise)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
          {a.motifs.length > 0 && (
            <div className="max-w-2xl">
              <h3 className="mb-3 text-sm font-medium text-encre">Refus et annulations, par motif</h3>
              <Repartition elements={a.motifs.map((m) => ({ libelle: m.motif, valeur: m.nombre }))} unite="commandes" />
            </div>
          )}
        </div>
      )}
    </Carte>
  );
}
