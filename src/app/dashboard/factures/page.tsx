import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage, Onglets } from "@/components/ui";
import { STATUT_FACTURE_BADGE, STATUT_FACTURE_LABEL, type StatutFacture } from "@/lib/factures/statuts";

const DUREE_URL_SIGNEE = 3600; // 1h

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatMontant(montant: number) {
  return `${montant.toLocaleString("fr-FR")} FCFA`;
}

export default async function FacturesPage() {
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  // Vaut aussi pour createSignedUrl() sur le bucket « factures ».
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const { data: factures } = await supabase
    .from("factures")
    .select("id, numero, montant, statut, date_emission, date_echeance, pdf_chemin")
    .eq("gestionnaire_id", user.id)
    .order("date_emission", { ascending: false });

  const facturesAvecUrl = await Promise.all(
    (factures ?? []).map(async (f) => {
      if (!f.pdf_chemin) return { ...f, urlSignee: null };
      const { data } = await supabase.storage
        .from("factures")
        .createSignedUrl(f.pdf_chemin, DUREE_URL_SIGNEE);
      return { ...f, urlSignee: data?.signedUrl ?? null };
    })
  );

  return (
    <div className="space-y-6">
      <EnTetePage titre="Crédits et facturation" description="Votre solde de crédits, leur consommation et vos factures." />
      <Onglets
        label="Crédits et facturation"
        actif="factures"
        onglets={[
          { id: "credits", label: "Crédits", href: "/dashboard/credits" },
          { id: "factures", label: "Factures", href: "/dashboard/factures" },
        ]}
      />

      {facturesAvecUrl.length === 0 ? (
        <div className="rounded-lg border border-dashed border-bordure p-8 text-center text-sm text-texte-secondaire">
          Aucune facture pour l&apos;instant.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)]">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-bordure text-xs font-medium uppercase tracking-wide text-texte-secondaire">
              <tr>
                <th className="px-4 py-3">Numéro</th>
                <th className="px-4 py-3">Montant</th>
                <th className="px-4 py-3">Date d&apos;émission</th>
                <th className="px-4 py-3">Date d&apos;échéance</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bordure">
              {facturesAvecUrl.map((f) => (
                <tr key={f.id} className="hover:bg-bordure/60">
                  <td className="px-4 py-3 font-medium text-encre">{f.numero}</td>
                  <td className="px-4 py-3 text-texte-secondaire">{formatMontant(f.montant)}</td>
                  <td className="px-4 py-3 text-texte-secondaire">{formatDate(f.date_emission)}</td>
                  <td className="px-4 py-3 text-texte-secondaire">{formatDate(f.date_echeance)}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUT_FACTURE_BADGE[f.statut as StatutFacture]}`}
                    >
                      {STATUT_FACTURE_LABEL[f.statut as StatutFacture]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {f.urlSignee ? (
                      <a
                        href={f.urlSignee}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-encre hover:bg-bordure/60"
                      >
                        Télécharger
                      </a>
                    ) : (
                      <span className="text-xs text-texte-secondaire">PDF non disponible</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
