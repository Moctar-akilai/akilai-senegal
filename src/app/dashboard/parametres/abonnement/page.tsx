import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireOffres } from "@/lib/abonnements/offres";
import { formaterPrix, metierFacture, prixCommande, prixMensuel } from "@/lib/abonnements/offres-commun";
import { compterCommandesFacturables, lireCompteFacture } from "@/lib/abonnements/factures";
import {
  bornesMois,
  debutCommandes,
  decalerPeriode,
  estimationProchaineFacture,
  formaterMontant,
  joursRetard,
  libelleMois,
  LIBELLE_STATUT_FACTURE,
  periodeCourante,
  texteBandeau,
} from "@/lib/abonnements/factures-commun";
import { Bouton, Carte, EnTetePage, Pastille } from "@/components/ui";

// Paramètres → Abonnement (migration 079) : formule, statut, prochaine
// échéance, estimation du mois en cours, commandes facturables et factures.
// Le paiement en ligne n'est pas encore branché (« Bientôt disponible »).
// Absent des comptes d'examen.
export default async function AbonnementPage() {
  const user = await getGestionnaireActuel();
  if (user.compteExamen) redirect("/dashboard/parametres");
  const supabase = createServiceClient();
  const [compte, offres, { data: factures }] = await Promise.all([
    lireCompteFacture(supabase, user.id),
    lireOffres(supabase),
    supabase
      .from("factures_abonnement")
      .select("id, type, numero, periode, statut, devise, total_ttc, emise_le, echeance_le, payee_le")
      .eq("gestionnaire_id", user.id)
      .neq("statut", "brouillon")
      .order("emise_le", { ascending: false })
      .limit(60),
  ]);
  if (!compte) redirect("/dashboard/parametres");
  const maintenant = new Date();
  const offre = offres.find((o) => o.code === compte.plan) ?? null;
  const d = compte.devise;
  const periode = periodeCourante(maintenant, compte.fuseau);
  const { debut, fin } = bornesMois(periode, compte.fuseau);
  // Une formule par métier, sur la même facture (migration 084).
  const formules = await Promise.all(
    [offre, ...compte.supplementaires.map((s) => offres.find((o) => o.code === s.code) ?? null)].map(async (o, i) => {
      const m = metierFacture(o);
      const du = i === 0 ? debut : debutCommandes(debut, compte.supplementaires[i - 1].ajouteeLe);
      const commandes = m ? await compterCommandesFacturables(supabase, user.id, du, fin, m).catch(() => []) : [];
      return { offre: o, metier: m, commandes, estimation: estimationProchaineFacture(o, d, commandes.reduce((t, c) => t + c.nombre, 0)) };
    })
  );
  const metier = formules.some((f) => f.metier);
  const commandes = formules.flatMap((f) => f.commandes);
  const nbCommandes = commandes.reduce((t, c) => t + c.nombre, 0);
  const somme = (v: (number | null)[]) => (v.some((x) => x === null) ? null : v.reduce<number>((t, x) => t + (x ?? 0), 0));
  const estimation = { abonnement: somme(formules.map((f) => f.estimation.abonnement)), commandes: somme(formules.map((f) => f.estimation.commandes)) ?? 0, total: somme(formules.map((f) => f.estimation.total)) };
  const prochainePeriode = decalerPeriode(periode, 1);
  const impayees = (factures ?? []).filter((f) => f.type === "facture" && f.statut === "emise");
  const plusAncienne = impayees.reduce<string | null>((a, f) => (f.echeance_le && (!a || f.echeance_le < a) ? f.echeance_le : a), null);
  const retard = plusAncienne ? joursRetard(plusAncienne, maintenant) : -1;
  const bandeau = texteBandeau(compte.restriction);
  const date = (v: string | null) => (v ? new Date(v).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: compte.fuseau }) : "—");

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <EnTetePage titre="Abonnement" description="Votre formule, vos commandes facturables et vos factures." />

      {bandeau && (
        <p role="alert" className="rounded-lg bg-erreur-pastel px-4 py-3 text-sm text-erreur-pastel-texte">
          {bandeau}
        </p>
      )}

      <Carte>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm text-texte-secondaire">{formules.length > 1 ? "Formules" : "Formule"}</p>
            {formules.map((f, i) => {
              const mensuel = f.offre ? prixMensuel(f.offre, d) : null;
              return (
                <div key={f.offre?.code ?? i} className={i ? "mt-3" : ""}>
                  <p className="font-display text-xl font-semibold text-encre">{f.offre?.nom ?? compte.plan}</p>
                  {f.offre && (
                    <p className="mt-1 text-sm text-texte-secondaire">
                      {mensuel === null ? "Prix à confirmer avec AkilAI" : `${formaterPrix(mensuel, d)} par mois`}
                      {f.metier && prixCommande(f.offre, d) > 0 ? ` + ${formaterPrix(prixCommande(f.offre, d), d)} par commande` : ""}
                    </p>
                  )}
                  {f.offre?.description && <p className="mt-1 text-xs text-texte-secondaire">{f.offre.description}</p>}
                </div>
              );
            })}
          </div>
          {impayees.length === 0 ? (
            <Pastille ton="succes" point>
              À jour
            </Pastille>
          ) : retard > 0 ? (
            <Pastille ton="erreur" point>
              En retard de {retard} jour{retard > 1 ? "s" : ""}
            </Pastille>
          ) : (
            <Pastille ton="attention" point>
              Facture à régler
            </Pastille>
          )}
        </div>
        <dl className="mt-5 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-texte-secondaire">{impayees.length ? "Échéance" : "Prochaine facture"}</dt>
            <dd className="text-sm font-medium text-encre">{impayees.length ? date(plusAncienne) : `1er ${libelleMois(prochainePeriode)}`}</dd>
          </div>
          <div>
            <dt className="text-xs text-texte-secondaire">Estimation de la prochaine facture (HT)</dt>
            <dd className="text-sm font-medium text-encre">{estimation.total === null ? "—" : formaterMontant(estimation.total, d)}</dd>
            {estimation.total !== null && metier && (
              <dd className="text-xs text-texte-secondaire">
                Abonnement {libelleMois(prochainePeriode)} {formaterMontant(estimation.abonnement ?? 0, d)} + commandes de {libelleMois(periode)} {formaterMontant(estimation.commandes, d)}
              </dd>
            )}
          </div>
        </dl>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <span title="Bientôt disponible">
            <Bouton disabled aria-disabled>
              Payer maintenant
            </Bouton>
          </span>
          <span className="text-xs text-texte-secondaire">Bientôt disponible</span>
        </div>
      </Carte>

      {metier && (
        <Carte>
          <h2 className="text-base font-semibold text-encre">Commandes facturables en {libelleMois(periode)}</h2>
          <p className="mt-1 text-xs text-texte-secondaire">
            Une commande est comptée une fois acceptée (ou payée en ligne). Elle n&apos;est pas facturée si elle est ensuite refusée, annulée ou remboursée avant la fin du mois.
          </p>
          <p className="mt-3 font-display text-3xl font-semibold text-encre">{nbCommandes}</p>
          {commandes.length > 1 && (
            <ul className="mt-2 space-y-1 text-sm text-texte-secondaire">
              {commandes.map((c) => (
                <li key={c.etablissement} className="flex justify-between gap-3">
                  <span className="truncate">{c.etablissement}</span>
                  <span className="font-medium text-encre">{c.nombre}</span>
                </li>
              ))}
            </ul>
          )}
        </Carte>
      )}

      <Carte>
        <h2 className="text-base font-semibold text-encre">Factures</h2>
        {!factures?.length ? (
          <p className="mt-2 text-sm text-texte-secondaire">Aucune facture pour le moment.</p>
        ) : (
          <ul className="mt-3 divide-y divide-bordure">
            {factures.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-encre">
                    {f.type === "avoir" ? "Avoir" : "Facture"} {f.numero}
                  </p>
                  <p className="text-xs text-texte-secondaire">
                    {libelleMois(f.periode)} · émise le {date(f.emise_le)}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-medium text-encre">{formaterMontant(Number(f.total_ttc), f.devise === "EUR" ? "EUR" : "XOF")}</span>
                  {f.type === "facture" && (
                    <Pastille ton={f.statut === "payee" ? "succes" : f.statut === "annulee" ? "neutre" : "attention"}>{LIBELLE_STATUT_FACTURE[f.statut] ?? f.statut}</Pastille>
                  )}
                  <a href={`/api/abonnements/factures/${f.id}/pdf`} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-bleu-texte">
                    PDF
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Carte>
    </div>
  );
}
