import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { Carte, EnTeteCarte, EnTetePage, Pastille } from "@/components/ui";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { evaluerSegment } from "@/lib/campagnes/segments";
import { calculerPeriodes } from "@/lib/statistiques/statistiques-commun";
import { assurerSegmentsRestaurant } from "@/lib/restaurant/fidelisation";
import { CRITERES_RESTAURANT, filtresAutomatiques, LIBELLE_CRITERE, lireFidelisation, modeleAvis, modeleRelance, seuilGrosPanier } from "@/lib/restaurant/fidelisation-commun";
import { lireExperience } from "@/lib/restaurant/experience-commun";
import { formaterPrix, type Devise } from "@/lib/restaurant/menu-commun";
import { lireStatistiquesFidelisation } from "@/lib/restaurant/statistiques-serveur";
import { IndicateursFidelisation, IndicateursReclamations } from "../../statistiques/SectionRestaurant";
import { lireStatistiquesReclamations } from "@/lib/restaurant/reclamations";
import { chargerEtablissement } from "../donnees";
import { ChoixEtablissementFidelisation, ReglagesFidelisationVue, RelanceInactifs } from "./Fidelisation";

const LIBELLE_STATUT_MODELE: Record<string, string> = {
  approuve: "Approuvé",
  en_attente: "En cours de validation par Meta",
  brouillon: "En préparation",
  refuse: "Refusé par Meta",
  en_pause: "Mis en pause par Meta",
  erreur: "Erreur de création",
};

// Restaurant → Fidélisation (R4) : demande d'avis Google après la commande,
// segments automatiques (utilisables dans les campagnes), relance des clients
// inactifs et statistiques de fidélisation.
export default async function FidelisationPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const { e } = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { etablissements, courant } = await chargerEtablissement(supabase, user.id, e);
  const [{ data: ligne }, ids, fuseau] = await Promise.all([
    supabase.from("restaurant_etablissements").select("fidelisation, experience, channel_account_id").eq("id", courant.id).eq("gestionnaire_id", user.id).maybeSingle(),
    assurerSegmentsRestaurant(supabase, user.id),
    lireFuseau(supabase, user.id),
  ]);
  const l = (ligne ?? {}) as { fidelisation?: unknown; experience?: unknown; channel_account_id?: string | null };
  const devise: Devise = courant.devise === "EUR" ? "EUR" : "XOF";
  const fidelisation = lireFidelisation(l.fidelisation);
  const tutoiement = lireExperience(l.experience).ton !== "vouvoiement";
  const filtres = filtresAutomatiques(courant.id, fidelisation, devise);
  const maintenant = new Date();
  const periodes = calculerPeriodes("30j", maintenant, fuseau);
  const nomsModeles = [modeleAvis(tutoiement).nom, modeleRelance(tutoiement).nom];
  const [comptes, stats, { data: modeles }, { data: relances }, statsReclamations] = await Promise.all([
    Promise.all(
      CRITERES_RESTAURANT.map(async (c) => {
        const r = await evaluerSegment(supabase, user.id, { restaurant: filtres[c] }, maintenant).catch(() => null);
        return [c, r ? { total: r.retenus.length + r.exclus.length, joignables: r.retenus.length } : null] as const;
      })
    ),
    lireStatistiquesFidelisation(supabase, user.id, periodes.courante, courant.id),
    l.channel_account_id
      ? supabase.from("modeles_whatsapp").select("nom, statut").eq("gestionnaire_id", user.id).eq("channel_account_id", l.channel_account_id).in("nom", nomsModeles)
      : Promise.resolve({ data: [] }),
    supabase
      .from("campagnes")
      .select("id, nom, statut, created_at")
      .eq("gestionnaire_id", user.id)
      .eq("origine", "relance_restaurant")
      .eq("etablissement_id", courant.id)
      .order("created_at", { ascending: false })
      .limit(5),
    lireStatistiquesReclamations(supabase, user.id, periodes.courante, courant.id),
  ]);
  const statutModele = (nom: string) => ((modeles ?? []) as { nom: string; statut: string }[]).find((m) => m.nom === nom)?.statut ?? null;
  const statutAvis = statutModele(nomsModeles[0]);
  const statutRelance = statutModele(nomsModeles[1]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <EnTetePage titre="Fidélisation" description="Avis Google après la commande, segments de clients tenus à jour et relance des clients qui ne commandent plus." />
      {etablissements.length > 1 && <ChoixEtablissementFidelisation etablissements={etablissements.map((x) => ({ id: x.id, nom: x.nom }))} courant={courant.id} />}

      <Carte>
        <EnTeteCarte titre="30 derniers jours" description={courant.nom} />
        <IndicateursFidelisation f={stats} />
        {statsReclamations.total > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-medium text-encre">Réclamations (30 jours)</h3>
            <IndicateursReclamations r={statsReclamations} />
          </div>
        )}
      </Carte>

      <ReglagesFidelisationVue
        etablissement={{ id: courant.id, devise }}
        fidelisation={fidelisation}
        grosPanierDefaut={seuilGrosPanier({ ...fidelisation, gros_panier: 0 }, devise)}
        numero={!!l.channel_account_id}
        modeleAvis={statutAvis ? LIBELLE_STATUT_MODELE[statutAvis] ?? statutAvis : null}
        modeleAvisApprouve={statutAvis === "approuve"}
      />

      <Carte>
        <EnTeteCarte
          titre="Segments automatiques"
          description="Tenus à jour à chaque usage, d'après les commandes de l'établissement. Choisissez-les dans une campagne comme n'importe quel segment."
          action={
            <Link href="/dashboard/campagnes?vue=segments" className="text-sm font-medium text-bleu-texte hover:underline">
              Voir dans Contacts
            </Link>
          }
        />
        <ul className="divide-y divide-bordure">
          {comptes.map(([c, n]) => (
            <li key={c} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-encre">{LIBELLE_CRITERE[c].titre}</p>
                <p className="text-xs text-texte-secondaire">
                  {c === "gros_paniers" ? `Panier moyen d'au moins ${formaterPrix(filtres[c].montant ?? 0, devise)}` : LIBELLE_CRITERE[c].description(filtres[c])}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {n ? (
                  <>
                    <span className="text-encre">
                      {n.total} client{n.total > 1 ? "s" : ""}
                    </span>
                    <Pastille ton="neutre">{n.joignables} avec accord marketing</Pastille>
                  </>
                ) : (
                  <span className="text-texte-secondaire">—</span>
                )}
                {ids[courant.id]?.[c] && n && n.joignables > 0 && (
                  <Link href="/dashboard/campagnes?vue=nouvelle" className="text-sm font-medium text-bleu-texte hover:underline">
                    Campagne
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Carte>

      <RelanceInactifs
        etablissement={{ id: courant.id, devise }}
        numero={!!l.channel_account_id}
        inactifs={comptes.find(([c]) => c === "inactifs")?.[1] ?? null}
        jours={fidelisation.inactif_jours}
        modele={statutRelance ? LIBELLE_STATUT_MODELE[statutRelance] ?? statutRelance : null}
        modeleApprouve={statutRelance === "approuve"}
        relances={((relances ?? []) as { id: string; nom: string; statut: string; created_at: string }[]).map((r) => ({
          id: r.id,
          nom: r.nom,
          statut: r.statut,
          date: new Date(r.created_at).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: fuseau }),
        }))}
      />
    </div>
  );
}
