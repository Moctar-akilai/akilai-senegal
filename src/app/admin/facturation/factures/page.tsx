import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { lireParametresAbonnements } from "@/lib/abonnements/factures";
import { formaterMontant, joursRetard, libelleMois, LIBELLE_STATUT_FACTURE } from "@/lib/abonnements/factures-commun";
import { ActionsFacture, BrouillonTest, ParametresFactures } from "./ActionsFactures";

// Backoffice : factures d'abonnement (migration 079). Brouillons visibles ici
// seulement ; émission numérotée, paiement, avoir, « Suspendre la suspension ».
export default async function FacturesAbonnementPage({ searchParams }: { searchParams: Promise<{ statut?: string }> }) {
  const { statut } = await searchParams;
  const filtre = ["brouillon", "emise", "payee", "annulee"].includes(statut ?? "") ? statut! : "";
  const supabase = createServiceClient();
  let requete = supabase
    .from("factures_abonnement")
    .select("id, gestionnaire_id, type, numero, periode, statut, devise, total_ttc, motifs_brouillon, emise_le, echeance_le, payee_le, relances, alerte_suspension_le, suspension_suspendue_le, avoir_id, client, test")
    .order("created_at", { ascending: false })
    .limit(300);
  if (filtre) requete = requete.eq("statut", filtre);
  const [{ data: factures }, params, { data: profils }, { data: offres }, { data: etablissements }] = await Promise.all([
    requete,
    lireParametresAbonnements(supabase),
    supabase.from("profils").select("id, nom").order("nom"),
    supabase.from("offres_abonnement").select("code, nom").order("ordre"),
    supabase.from("restaurant_etablissements").select("id, nom, gestionnaire_id").order("nom"),
  ]);
  const nom = new Map((profils ?? []).map((p) => [p.id, p.nom as string]));
  const maintenant = new Date();
  const date = (v: string | null) => (v ? new Date(v).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
  const filtres = [
    { id: "", label: "Toutes" },
    { id: "brouillon", label: "Brouillons" },
    { id: "emise", label: "À régler" },
    { id: "payee", label: "Payées" },
    { id: "annulee", label: "Annulées" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/facturation" className="text-sm text-texte-secondaire hover:text-encre">← Facturation &amp; Paiements</Link>
        <h1 className="mt-1 font-display text-2xl font-semibold text-encre">Factures d&apos;abonnement</h1>
        <p className="mt-1 text-sm text-texte-secondaire">
          Le 1er du mois : abonnement du mois + commandes facturables du mois écoulé. Une facture n&apos;est numérotée (AK-AAAA-000001) que si les mentions légales, la règle de TVA et l&apos;adresse du client sont remplies et la facturation du compte activée ; sinon elle reste un brouillon visible ici seulement. Une facture émise ne change plus : faites un avoir.
        </p>
      </div>

      <ParametresFactures initial={params} />

      <BrouillonTest
        comptes={(profils ?? []).map((p) => ({ id: p.id, nom: (p.nom as string) || p.id.slice(0, 8) }))}
        offres={offres ?? []}
        etablissements={(etablissements ?? []) as { id: string; nom: string; gestionnaire_id: string }[]}
      />

      <div className="flex flex-wrap gap-2">
        {filtres.map((f) => (
          <Link
            key={f.id || "toutes"}
            href={f.id ? `/admin/facturation/factures?statut=${f.id}` : "/admin/facturation/factures"}
            className={`rounded-full px-3 py-1 text-sm ${filtre === f.id ? "bg-encre text-white" : "bg-brume text-encre hover:bg-bordure"}`}
          >
            {f.label}
          </Link>
        ))}
      </div>

      {!factures?.length ? (
        <p className="text-sm text-texte-secondaire">Aucune facture.</p>
      ) : (
        <ul className="space-y-3">
          {factures.map((f) => {
            const retard = f.statut === "emise" && f.echeance_le ? joursRetard(f.echeance_le, maintenant) : null;
            const client = (f.client as { nom?: string } | null)?.nom || nom.get(f.gestionnaire_id) || "—";
            return (
              <li key={f.id} className="rounded-lg border border-bordure bg-carte p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-encre">
                      {f.test && <span className="mr-2 rounded bg-erreur-pastel px-1.5 py-0.5 text-xs font-bold text-erreur-pastel-texte">TEST</span>}
                      {f.type === "avoir" ? "Avoir" : "Facture"} {f.numero ?? (f.test ? "de test (jamais émise)" : "(brouillon)")} · {client}
                    </p>
                    <p className="text-xs text-texte-secondaire">
                      {libelleMois(f.periode)} · {LIBELLE_STATUT_FACTURE[f.statut] ?? f.statut}
                      {f.emise_le ? ` · émise le ${date(f.emise_le)}` : ""}
                      {f.echeance_le && f.type === "facture" ? ` · échéance ${date(f.echeance_le)}` : ""}
                      {f.payee_le ? ` · payée le ${date(f.payee_le)}` : ""}
                      {retard !== null && retard > 0 ? ` · en retard de ${retard} j` : ""}
                      {f.suspension_suspendue_le ? " · suspension suspendue" : ""}
                    </p>
                    <Link href={`/admin/clients/${f.gestionnaire_id}#facturation`} className="text-xs font-medium text-bleu-texte">
                      Fiche client
                    </Link>
                  </div>
                  <p className="text-sm font-semibold text-encre">{formaterMontant(Number(f.total_ttc), f.devise === "EUR" ? "EUR" : "XOF")} TTC</p>
                </div>
                {f.statut === "brouillon" && (f.motifs_brouillon as string[])?.length > 0 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-attention-pastel-texte">
                    {(f.motifs_brouillon as string[]).map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                )}
                <ActionsFacture
                  test={!!f.test}
                  id={f.id}
                  type={f.type as "facture" | "avoir"}
                  statut={f.statut}
                  aAvoir={!!f.avoir_id}
                  suspensionSuspendue={!!f.suspension_suspendue_le}
                  retard={retard}
                  gestionnaireId={f.gestionnaire_id}
                  periode={f.periode}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
