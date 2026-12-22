import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { Carte, EnTeteCarte, EnTetePage } from "@/components/ui";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { lireReglagesPublication } from "@/lib/publication/modules";
import { lireStatistiques } from "@/lib/statistiques/statistiques";
import {
  LIBELLE_CANAL_STAT,
  LIBELLE_MODULE_STAT,
  LIBELLE_PERIODE,
  LIBELLE_PERIODE_COURT,
  LIBELLE_RESEAU_STAT,
  PERIODES,
  aDesDonnees,
  csv,
  libelleDelai,
  lignesSection,
  lirePeriode,
  nombre,
  part,
  serieQuotidienne,
  variation,
  type SectionStat,
  type StatistiquesBrutes,
  type Variation,
} from "@/lib/statistiques/statistiques-commun";
import { libelleMontant } from "@/lib/credits/credits-commun";
import { GraphiqueParJour, Repartition } from "./Graphiques";
import { BoutonExport } from "./BoutonExport";

// Statistiques (refonte, étape 7) : vraies données du compte seulement
// (statistiques_tableau, migration 042), période choisie comparée à la
// période précédente de même durée. Une section sans données l'indique
// (« Pas encore de données ») ; la section Publications n'apparaît que si
// le module est actif.

function PasDeDonnees({ aide }: { aide?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-bordure-forte px-4 py-8 text-center">
      <p className="text-sm font-medium text-encre">Pas encore de données</p>
      {aide && <p className="mt-1 text-sm text-texte-secondaire">{aide}</p>}
    </div>
  );
}

function Evolution({ v, inverse = false }: { v: Variation; inverse?: boolean }) {
  if (!v) return <span className="text-xs text-texte-secondaire">Pas de comparaison</span>;
  if (v.sens === "stable") {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs text-texte-secondaire">
        <Minus className="h-3.5 w-3.5" aria-hidden="true" /> Stable
      </span>
    );
  }
  // Une hausse est favorable, sauf pour un indicateur « inverse » (délai, échecs).
  const favorable = (v.sens === "hausse") !== inverse;
  const Icone = v.sens === "hausse" ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${favorable ? "text-succes" : "text-erreur"}`}>
      <Icone className="h-3.5 w-3.5" aria-hidden="true" />
      {v.sens === "hausse" ? "+" : "−"}
      {v.pourcentage} %<span className="sr-only"> par rapport à la période précédente</span>
    </span>
  );
}

function Indicateur({ libelle, valeur, v, inverse, aide }: { libelle: string; valeur: ReactNode; v?: Variation; inverse?: boolean; aide?: string }) {
  return (
    <div className="rounded-lg border border-bordure bg-carte p-3 sm:p-4">
      <p className="text-xs text-texte-secondaire" title={aide}>
        {libelle}
      </p>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-encre">{valeur}</p>
      {v !== undefined && (
        <div className="mt-1">
          <Evolution v={v} inverse={inverse} />
        </div>
      )}
    </div>
  );
}

function Section({ titre, description, section, a, b, nomPeriode, children }: { titre: string; description: string; section: SectionStat; a: StatistiquesBrutes; b: StatistiquesBrutes | null; nomPeriode: string; children: ReactNode }) {
  const { entete, lignes } = lignesSection(section, a, b);
  return (
    <Carte>
      <EnTeteCarte
        titre={titre}
        description={description}
        action={lignes.length > 0 ? <BoutonExport contenu={csv(entete, lignes)} nomFichier={`statistiques-${section}-${nomPeriode}.csv`} /> : undefined}
      />
      {children}
    </Carte>
  );
}

export default async function StatistiquesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const periode = lirePeriode(params.periode);
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const [fuseau, reglages] = await Promise.all([lireFuseau(supabase, user.id), lireReglagesPublication(supabase, user.id)]);
  const { periodes, actuelles: a, precedentes: b } = await lireStatistiques(supabase, user.id, periode, fuseau);
  const v = (f: (s: StatistiquesBrutes) => number | null) => (b ? variation(f(a), f(b)) : null);

  const formatDate = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: fuseau });
  const libelleIntervalle = `${formatDate(periodes.courante.debut)} – ${formatDate(new Date(periodes.courante.fin.getTime() - 1))}`;
  const libelleComparaison = `${formatDate(periodes.precedente.debut)} – ${formatDate(new Date(periodes.precedente.fin.getTime() - 1))}`;

  const m = a.messages;
  const partIa = part(m.conversationsIaSeule, m.conversationsRecues);
  const canaux = Object.entries(m.parCanal)
    .map(([c, n]) => ({ libelle: LIBELLE_CANAL_STAT[c] ?? c, valeur: Number(n) }))
    .sort((x, y) => y.valeur - x.valeur);
  const r = a.rendezVous;
  const c = a.campagnes;
  const p = a.publications;
  const reseaux = Object.entries(p.parReseau)
    .map(([k, n]) => ({ libelle: LIBELLE_RESEAU_STAT[k] ?? k, valeur: Number(n) }))
    .sort((x, y) => y.valeur - x.valeur);
  const credits = Object.entries(a.credits)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => ({ libelle: LIBELLE_MODULE_STAT[k] ?? k, valeur: n }))
    .sort((x, y) => y.valeur - x.valeur);
  const couts = Object.entries(c.couts).filter(([, n]) => n > 0);

  return (
    <div className="space-y-6">
      <EnTetePage titre="Statistiques" description="L'activité de votre entreprise sur la période choisie, comparée à la période précédente de même durée." />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Période" className="w-full sm:w-auto">
          <ul className="grid grid-cols-2 gap-1 rounded-lg border border-bordure bg-carte p-1 sm:flex">
            {PERIODES.map((x) => (
              <li key={x}>
                <Link
                  href={`/dashboard/statistiques?periode=${x}`}
                  aria-current={x === periode ? "page" : undefined}
                  className={`flex min-h-9 items-center justify-center rounded-md px-3 text-sm font-medium transition-colors ${x === periode ? "bg-encre text-white" : "text-texte-secondaire hover:bg-brume hover:text-encre"}`}
                >
                  {LIBELLE_PERIODE_COURT[x]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <p className="text-xs text-texte-secondaire">
          {LIBELLE_PERIODE[periode]} : {libelleIntervalle} · comparé au {libelleComparaison}
        </p>
      </div>

      <Section titre="Messages" description="Conversations de tous vos canaux, hors historique importé." section="messages" a={a} b={b} nomPeriode={periode}>
        {!aDesDonnees([m.recus, m.reponsesIa, m.reponsesEquipe]) ? (
          <PasDeDonnees aide="Les chiffres apparaîtront dès que vos clients vous écriront." />
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <Indicateur libelle="Conversations" valeur={nombre(m.conversations)} v={v((s) => s.messages.conversations)} />
              <Indicateur libelle="Messages reçus" valeur={nombre(m.recus)} v={v((s) => s.messages.recus)} />
              <Indicateur
                libelle="Traitées par l'assistant"
                aide="Part des conversations où seul l'assistant a répondu, sans intervention de votre équipe."
                valeur={partIa === null ? "—" : `${partIa} %`}
                v={v((s) => part(s.messages.conversationsIaSeule, s.messages.conversationsRecues))}
              />
              <Indicateur libelle="Réponses de l'assistant" valeur={nombre(m.reponsesIa)} v={v((s) => s.messages.reponsesIa)} />
              <Indicateur libelle="Transferts à l'équipe" valeur={nombre(m.transferts)} v={v((s) => s.messages.transferts)} inverse />
              <Indicateur
                libelle="Délai de 1re réponse"
                aide="Temps moyen entre le premier message reçu dans une conversation et la première réponse (assistant ou équipe)."
                valeur={libelleDelai(m.delaiMoyenSecondes) ?? "—"}
                v={v((s) => s.messages.delaiMoyenSecondes)}
                inverse
              />
            </div>
            <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div className="min-w-0">
                <h3 className="mb-2 text-sm font-medium text-encre">Messages reçus par jour</h3>
                <GraphiqueParJour serie={serieQuotidienne(periodes.jours, m.parJour)} libelle="Messages reçus" />
              </div>
              <div className="min-w-0">
                <h3 className="mb-3 text-sm font-medium text-encre">Répartition par canal</h3>
                {canaux.length ? <Repartition elements={canaux} /> : <p className="text-sm text-texte-secondaire">Pas encore de données</p>}
              </div>
            </div>
          </div>
        )}
      </Section>

      <Section titre="Rendez-vous" description="Rendez-vous de l'agenda enregistrés par AkilAI (pris par l'assistant ou créés depuis l'agenda)." section="rendez-vous" a={a} b={b} nomPeriode={periode}>
        {!aDesDonnees([r.prisAssistant, r.crees, r.deplaces, r.annules]) ? (
          <PasDeDonnees aide="Les rendez-vous pris par l'assistant ou créés dans l'agenda apparaîtront ici." />
        ) : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Indicateur libelle="Pris par l'assistant" valeur={nombre(r.prisAssistant)} v={v((s) => s.rendezVous.prisAssistant)} />
            <Indicateur libelle="Créés dans AkilAI" valeur={nombre(r.crees)} v={v((s) => s.rendezVous.crees)} />
            <Indicateur libelle="Déplacés" valeur={nombre(r.deplaces)} v={v((s) => s.rendezVous.deplaces)} inverse />
            <Indicateur libelle="Annulés" valeur={nombre(r.annules)} v={v((s) => s.rendezVous.annules)} inverse />
          </div>
        )}
      </Section>

      <Section titre="Campagnes" description="Messages de campagne envoyés pendant la période." section="campagnes" a={a} b={b} nomPeriode={periode}>
        {!aDesDonnees([c.envoyes, c.echecs]) ? (
          <PasDeDonnees aide="Aucun message de campagne envoyé sur cette période." />
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <Indicateur libelle="Envoyés" valeur={nombre(c.envoyes)} v={v((s) => s.campagnes.envoyes)} />
              <Indicateur libelle="Distribués" valeur={nombre(c.distribues)} v={v((s) => s.campagnes.distribues)} />
              <Indicateur libelle="Lus" valeur={nombre(c.lus)} v={v((s) => s.campagnes.lus)} />
              <Indicateur libelle="Réponses" valeur={nombre(c.reponses)} v={v((s) => s.campagnes.reponses)} />
              <Indicateur libelle="Échecs" valeur={nombre(c.echecs)} v={v((s) => s.campagnes.echecs)} inverse />
              <Indicateur libelle="Crédits" valeur={nombre(c.credits)} v={v((s) => s.campagnes.credits)} />
            </div>
            <p className="text-xs text-texte-secondaire">
              {couts.length
                ? `Coût facturé par Meta : ${couts.map(([d, n]) => libelleMontant(n, d)).join(" · ")} (prix réel relevé chez Twilio, estimation tant qu'il n'est pas connu).`
                : "Coût facturé par Meta : pas encore relevé."}
            </p>
          </div>
        )}
      </Section>

      {reglages.moduleActif && (
        <Section titre="Publications" description="Publications réellement mises en ligne (hors simulation) et statistiques relevées chez les réseaux." section="publications" a={a} b={b} nomPeriode={periode}>
          {reseaux.length === 0 ? (
            <PasDeDonnees aide="Aucune publication mise en ligne sur cette période." />
          ) : (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div className="min-w-0">
                  <h3 className="mb-3 text-sm font-medium text-encre">Publiées par réseau</h3>
                  <Repartition elements={reseaux} />
                </div>
                <div className="min-w-0">
                  <h3 className="mb-3 text-sm font-medium text-encre">Audience</h3>
                  {p.avecStatistiques === 0 ? (
                    <p className="text-sm text-texte-secondaire">Pas encore de données : les réseaux n&apos;ont pas encore renvoyé de statistiques pour ces publications (TikTok n&apos;en fournit pas).</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <Indicateur libelle="Vues" valeur={nombre(p.vues)} v={v((s) => s.publications.vues)} />
                      <Indicateur libelle="Réactions" valeur={nombre(p.reactions)} v={v((s) => s.publications.reactions)} />
                      <Indicateur libelle="Commentaires" valeur={nombre(p.commentaires)} v={v((s) => s.publications.commentaires)} />
                      <Indicateur libelle="Partages" valeur={nombre(p.partages)} v={v((s) => s.publications.partages)} />
                    </div>
                  )}
                </div>
              </div>
              {p.meilleures.length > 0 && (
                <div>
                  <h3 className="mb-2 text-sm font-medium text-encre">Meilleures publications</h3>
                  <ol className="divide-y divide-bordure rounded-lg border border-bordure">
                    {p.meilleures.map((x, i) => (
                      <li key={`${x.publicationId}-${x.reseau}`} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <Link href={`/dashboard/publication/${x.publicationId}`} className="block truncate text-sm font-medium text-encre hover:underline">
                            {i + 1}. {x.titre || "Publication sans titre"}
                          </Link>
                          <p className="text-xs text-texte-secondaire">
                            {LIBELLE_RESEAU_STAT[x.reseau] ?? x.reseau} · {new Date(x.publieLe).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: fuseau })}
                          </p>
                        </div>
                        <p className="shrink-0 text-xs tabular-nums text-texte-secondaire">
                          {[x.vues !== null ? `${nombre(x.vues)} vues` : null, x.reactions !== null ? `${nombre(x.reactions)} réactions` : null, x.commentaires !== null ? `${nombre(x.commentaires)} commentaires` : null, x.partages !== null ? `${nombre(x.partages)} partages` : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          )}
        </Section>
      )}

      <Section titre="Crédits consommés" description="Crédits débités moins les remboursements (messages non livrés), par type d'usage." section="credits" a={a} b={b} nomPeriode={periode}>
        {credits.length === 0 ? (
          <PasDeDonnees aide="Aucun crédit consommé sur cette période." />
        ) : (
          <div className="max-w-2xl">
            <Repartition elements={credits} unite="crédits" />
            <p className="mt-4 text-xs text-texte-secondaire">
              Détail et historique dans{" "}
              <Link href="/dashboard/credits" className="font-medium text-bleu-texte hover:underline">
                Crédits et facturation
              </Link>
              .
            </p>
          </div>
        )}
      </Section>
    </div>
  );
}
