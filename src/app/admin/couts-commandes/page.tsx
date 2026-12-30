import { createServiceClient } from "@/lib/supabase/service";
import { lireCoutsCommandes, lireTarifsCoutsReels } from "@/lib/couts/couts-commandes";
import { lireOffres } from "@/lib/abonnements/offres";
import { synthetiser, eurVersDevise, type SyntheseCouts } from "@/lib/couts/couts-commandes-commun";
import { estMetierCommande, LIBELLE_METIER_COMMANDE, METIERS_COMMANDE, type MetierCommande } from "@/lib/commandes/metiers-commun";
import { FormulaireTarifs } from "./FormulaireTarifs";

const PERIODES = [
  { id: "7j", label: "7 jours", jours: 7 },
  { id: "30j", label: "30 jours", jours: 30 },
  { id: "90j", label: "90 jours", jours: 90 },
] as const;

function montant(v: number, devise: string) {
  return devise === "XOF"
    ? `${Math.round(v).toLocaleString("fr-FR")} F`
    : `${v.toLocaleString("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} €`;
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)} %`);

// Backoffice : coût réel moyen d'une commande prise par AkilAI (messages
// WhatsApp, jetons OpenAI, modèles), par établissement, comparé au prix de
// comparaison par commande. Sert à fixer les prix définitifs.
export default async function CoutsCommandesPage({ searchParams }: { searchParams: Promise<{ periode?: string; metier?: string }> }) {
  const { periode, metier: metierDemande } = await searchParams;
  const metier: MetierCommande = estMetierCommande(metierDemande) ? metierDemande : "restaurant";
  const p = PERIODES.find((x) => x.id === periode) ?? PERIODES[1];
  const supabase = createServiceClient();
  const jusqua = new Date();
  const depuis = new Date(jusqua.getTime() - p.jours * 24 * 3600 * 1000);

  const [tarifsBase, { lignes, nonCalculees, tronque }, { data: etabs }, { data: profils }, offres] = await Promise.all([
    lireTarifsCoutsReels(supabase),
    lireCoutsCommandes(supabase, depuis, jusqua, metier),
    supabase.from("restaurant_etablissements").select("id, nom, gestionnaire_id"),
    supabase.from("profils").select("id, nom"),
    lireOffres(supabase),
  ]);
  // Prix de comparaison = prix par commande de la formule du métier affiché
  // (Restaurant ou Commerce, migrations 078 et 082).
  const offreMetier = offres.find((o) => o.famille === metier && o.actif) ?? offres.find((o) => o.famille === metier);
  const tarifs = offreMetier
    ? { ...tarifsBase, reference_commande_eur: offreMetier.prix_commande_eur, reference_commande_xof: offreMetier.prix_commande_xof }
    : tarifsBase;
  const nomEtab = new Map((etabs ?? []).map((e) => [e.id, e]));
  const nomCompte = new Map((profils ?? []).map((x) => [x.id, x.nom]));
  const synthese = synthetiser(lignes, tarifs);
  const parDevise = (d: string) => synthetiser(lignes.filter((l) => l.devise.toUpperCase() === d).map((l) => ({ ...l, etablissementId: d })), tarifs)[0];
  const totaux = ["EUR", "XOF"].map(parDevise).filter((x): x is SyntheseCouts => !!x);
  const sansTarif = [...new Set(synthese.flatMap((s) => s.modelesSansTarif))];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-encre">Coût par commande</h1>
        <p className="mt-1 text-sm text-texte-secondaire">
          Coût réel moyen d&apos;une commande prise par l&apos;assistant : messages WhatsApp (entrants et sortants), jetons OpenAI et modèles WhatsApp, de 3 h avant à 6 h après la commande. Les tarifs ci-dessous sont appliqués à l&apos;affichage.
        </p>
      </div>

      <nav className="flex gap-1 rounded-lg border border-bordure bg-carte p-1" aria-label="Métier">
        {METIERS_COMMANDE.map((m) => (
          <a
            key={m}
            href={`/admin/couts-commandes?periode=${p.id}&metier=${m}`}
            aria-current={m === metier ? "page" : undefined}
            className={`flex-1 rounded-lg px-3 py-2 text-center text-sm font-medium ${m === metier ? "bg-encre text-white" : "text-texte-secondaire hover:bg-bordure/60"}`}
          >
            {LIBELLE_METIER_COMMANDE[m]}
          </a>
        ))}
      </nav>

      <nav className="flex gap-1 rounded-lg border border-bordure bg-carte p-1" aria-label="Période">
        {PERIODES.map((x) => (
          <a
            key={x.id}
            href={`/admin/couts-commandes?periode=${x.id}&metier=${metier}`}
            aria-current={x.id === p.id ? "page" : undefined}
            className={`flex-1 rounded-lg px-3 py-2 text-center text-sm font-medium ${x.id === p.id ? "bg-encre text-white" : "text-texte-secondaire hover:bg-bordure/60"}`}
          >
            {x.label}
          </a>
        ))}
      </nav>

      <div className="grid gap-3 sm:grid-cols-2">
        {totaux.length === 0 ? (
          <div className="rounded-lg border border-dashed border-bordure p-6 text-sm text-texte-secondaire sm:col-span-2">Aucune commande sur la période.</div>
        ) : (
          totaux.map((t) => (
            <div key={t.etablissementId} className="rounded-lg border border-bordure bg-carte p-4">
              <p className="text-xs uppercase tracking-wide text-texte-secondaire">Toutes les commandes en {t.devise === "XOF" ? "F CFA" : "euros"}</p>
              <p className="mt-1 font-display text-2xl font-semibold text-encre">{montant(t.moyenne, t.devise)} <span className="text-sm font-normal text-texte-secondaire">par commande</span></p>
              <p className="mt-1 text-sm text-texte-secondaire">
                {t.commandes} commande{t.commandes > 1 ? "s" : ""} · {t.moyenneMessages.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} messages en moyenne · {pct(t.partReference)} du prix de comparaison ({montant(t.reference, t.devise)})
              </p>
            </div>
          ))
        )}
      </div>

      {(nonCalculees > 0 || tronque || sansTarif.length > 0) && (
        <div className="rounded-lg border border-attention bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
          {nonCalculees > 0 && <p>{nonCalculees} commande(s) récente(s) pas encore comptée(s) : leur consommation sera figée par la tâche automatique (toutes les 15 minutes, 6 h après la commande).</p>}
          {tronque && <p>Période trop longue : seules les 5 000 commandes les plus récentes sont comptées.</p>}
          {sansTarif.length > 0 && <p>Modèle(s) OpenAI sans tarif (compté(s) à 0) : {sansTarif.join(", ")}. Ajoutez leur prix ci-dessous.</p>}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-bordure bg-carte">
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead className="border-b border-bordure text-xs uppercase tracking-wide text-texte-secondaire">
            <tr>
              <th className="px-4 py-3">Établissement</th>
              <th className="px-4 py-3 text-right">Commandes</th>
              <th className="px-4 py-3 text-right">Messages / cde</th>
              <th className="px-4 py-3 text-right">Jetons / cde</th>
              <th className="px-4 py-3 text-right">Twilio</th>
              <th className="px-4 py-3 text-right">OpenAI</th>
              <th className="px-4 py-3 text-right">Modèles</th>
              <th className="px-4 py-3 text-right">Coût moyen</th>
              <th className="px-4 py-3 text-right">Part du prix</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-bordure">
            {synthese.map((s) => {
              const e = nomEtab.get(s.etablissementId);
              const par = (eur: number) => montant(eurVersDevise(eur / s.commandes, s.devise), s.devise);
              return (
                <tr key={s.etablissementId}>
                  <td className="px-4 py-3">
                    <span className="font-medium text-encre">{e?.nom ?? "Établissement supprimé"}</span>
                    {e && <span className="block text-xs text-texte-secondaire">{nomCompte.get(e.gestionnaire_id) ?? "—"}</span>}
                  </td>
                  <td className="px-4 py-3 text-right">{s.commandes}</td>
                  <td className="px-4 py-3 text-right">
                    {s.moyenneMessages.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}
                    <span className="block text-xs text-texte-secondaire">{Math.round(s.entrants / s.commandes)} reçus · {Math.round(s.sortants / s.commandes)} envoyés</span>
                  </td>
                  <td className="px-4 py-3 text-right">{Math.round((s.jetonsEntree + s.jetonsSortie) / s.commandes).toLocaleString("fr-FR")}</td>
                  <td className="px-4 py-3 text-right">{par(s.twilioEur)}</td>
                  <td className="px-4 py-3 text-right">{par(s.openaiEur)}</td>
                  <td className="px-4 py-3 text-right">{par(s.modelesEur)}</td>
                  <td className="px-4 py-3 text-right font-medium text-encre">{montant(s.moyenne, s.devise)}</td>
                  <td className="px-4 py-3 text-right">{pct(s.partReference)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <FormulaireTarifs tarifs={tarifs} />

      <p className="text-xs text-texte-secondaire">
        Non compté : transcription des messages vocaux (Whisper), résumés de conversation et recherche dans la base de connaissances, notifications à l&apos;équipe envoyées depuis le numéro d&apos;AkilAI, frais fixes (numéro, hébergement). Les messages de session WhatsApp n&apos;ont pas de frais Meta ; seuls les modèles en ont.
      </p>
    </div>
  );
}
