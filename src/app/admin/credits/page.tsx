import { createServiceClient } from "@/lib/supabase/service";
import { lireParametresCredits } from "@/lib/credits/credits";
import { LIBELLE_MODULE, LIBELLE_MOUVEMENT, libelleCredits, libelleMontant, type ModuleCredits } from "@/lib/credits/credits-commun";
import { ReglagesCredits, TableTarifs, AjoutManuel } from "./CreditsAdmin";

const JOURS_MARGE = 30;
const PAGE = 1000;
const MAX_LIGNES = 20_000;

async function lirePagine<T>(lire: (debut: number, fin: number) => PromiseLike<{ data: unknown }>): Promise<T[]> {
  const lignes: T[] = [];
  for (let debut = 0; debut < MAX_LIGNES; debut += PAGE) {
    const { data } = await lire(debut, debut + PAGE - 1);
    const page = (data ?? []) as T[];
    lignes.push(...page);
    if (page.length < PAGE) break;
  }
  return lignes;
}

// Backoffice : crédits (mode global, coûts paramétrables, ajouts manuels,
// historique et marge par compte sur 30 jours).
export default async function AdminCreditsPage({ searchParams }: { searchParams: Promise<{ prix?: string }> }) {
  const { prix } = await searchParams;
  const prixCredit = prix && Number(prix) > 0 ? Number(prix) : null;
  const supabase = createServiceClient();
  const maintenant = new Date();
  const depuis = new Date(maintenant.getTime() - JOURS_MARGE * 24 * 3600 * 1000).toISOString();

  const [parametres, { data: tarifs }, { data: comptes }, { data: profils }, { data: historique }, mouvements, couts] = await Promise.all([
    lireParametresCredits(supabase),
    supabase.from("tarifs_credits").select("id, action, categorie, pays, credits, cout_fournisseur_estime, devise, libelle, actif").order("action").order("pays").order("categorie"),
    supabase.from("comptes_credits").select("gestionnaire_id, solde, seuil_alerte"),
    supabase.from("profils").select("id, nom").eq("est_admin", false).order("nom"),
    supabase
      .from("mouvements_credits")
      .select("id, gestionnaire_id, type, montant, solde_apres, motif, module, mode, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
    lirePagine<{ gestionnaire_id: string; type: string; montant: number }>((a, b) =>
      supabase.from("mouvements_credits").select("gestionnaire_id, type, montant").gte("created_at", depuis).neq("module", "manuel").order("id").range(a, b)
    ),
    lirePagine<{ gestionnaire_id: string; montant: number | null; montant_estime: number | null; devise: string | null }>((a, b) =>
      supabase.from("couts_messages").select("gestionnaire_id, montant, montant_estime, devise").gte("created_at", depuis).order("id").range(a, b)
    ),
  ]);

  const noms = new Map((profils ?? []).map((p) => [p.id, p.nom]));
  const parCompte = new Map<string, { credits: number; cout: number }>();
  const ligne = (id: string) => parCompte.get(id) ?? parCompte.set(id, { credits: 0, cout: 0 }).get(id)!;
  for (const m of mouvements) {
    const l = ligne(m.gestionnaire_id);
    l.credits += m.type === "debit" ? Number(m.montant) : m.type === "remboursement" ? -Number(m.montant) : 0;
  }
  for (const c of couts) {
    // Prix réel Twilio quand il est connu, sinon estimation (USD).
    ligne(c.gestionnaire_id).cout += Math.abs(Number(c.montant ?? c.montant_estime ?? 0));
  }
  const soldes = new Map((comptes ?? []).map((c) => [c.gestionnaire_id, Number(c.solde)]));
  const lignesMarge = [...parCompte.entries()]
    .map(([id, v]) => ({ id, nom: noms.get(id) ?? "Compte", ...v, solde: soldes.get(id) ?? 0 }))
    .sort((a, b) => b.cout - a.cout);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-semibold text-encre">Crédits</h1>
        <p className="mt-1 text-sm text-texte-secondaire">Mode global, coûts par action, ajouts manuels et marge par compte.</p>
      </div>

      <ReglagesCredits mode={parametres.mode} seuilDefaut={parametres.seuilAlerteDefaut} />

      <TableTarifs
        tarifs={(tarifs ?? []).map((t) => ({
          id: t.id,
          action: t.action,
          categorie: t.categorie,
          pays: t.pays,
          credits: Number(t.credits),
          cout: t.cout_fournisseur_estime === null ? null : Number(t.cout_fournisseur_estime),
          devise: t.devise,
          libelle: t.libelle,
          actif: t.actif,
        }))}
      />

      <AjoutManuel comptes={(profils ?? []).map((p) => ({ id: p.id, nom: p.nom, solde: soldes.get(p.id) ?? 0 }))} />

      <section className="rounded-lg border border-bordure bg-carte p-4">
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-encre">Marge par compte ({JOURS_MARGE} derniers jours)</h2>
            <p className="text-xs text-texte-secondaire">
              Crédits consommés (débits moins remboursements, hors ajouts manuels) et coût fournisseur (prix Twilio réel, sinon estimation).
            </p>
          </div>
          <form className="flex items-end gap-2">
            <label className="text-xs text-texte-secondaire">
              Prix de vente d&apos;un crédit (USD)
              <input name="prix" defaultValue={prix ?? ""} inputMode="decimal" className="mt-1 block w-28 rounded-lg border border-bordure px-2 py-1.5 text-sm text-encre" />
            </label>
            <button className="rounded-lg border border-bordure px-3 py-1.5 text-sm text-encre">Calculer</button>
          </form>
        </div>
        {lignesMarge.length === 0 ? (
          <p className="text-sm text-texte-secondaire">Aucune consommation sur la période.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-texte-secondaire">
                  <th className="py-1 pr-4 font-medium">Compte</th>
                  <th className="py-1 pr-4 font-medium">Solde</th>
                  <th className="py-1 pr-4 font-medium">Crédits consommés</th>
                  <th className="py-1 pr-4 font-medium">Coût fournisseur</th>
                  <th className="py-1 pr-4 font-medium">Coût par crédit</th>
                  {prixCredit && <th className="py-1 font-medium">Marge</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-bordure">
                {lignesMarge.map((l) => {
                  const marge = prixCredit ? l.credits * prixCredit - l.cout : null;
                  return (
                    <tr key={l.id}>
                      <td className="py-1.5 pr-4 text-encre">{l.nom}</td>
                      <td className="py-1.5 pr-4">{libelleCredits(l.solde)}</td>
                      <td className="py-1.5 pr-4">{libelleCredits(l.credits)}</td>
                      <td className="py-1.5 pr-4">{libelleMontant(l.cout)}</td>
                      <td className="py-1.5 pr-4">{l.credits > 0 ? libelleMontant(l.cout / l.credits) : "—"}</td>
                      {prixCredit && <td className={`py-1.5 ${marge! < 0 ? "text-erreur" : "text-succes"}`}>{libelleMontant(marge)}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-lg border border-bordure bg-carte">
        <h2 className="p-4 text-base font-semibold text-encre">Derniers mouvements (tous les comptes)</h2>
        <ul className="divide-y divide-bordure border-t border-bordure">
          {(historique ?? []).map((m) => (
            <li key={m.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="truncate text-encre">
                  {noms.get(m.gestionnaire_id) ?? "Compte"} · {m.motif}
                </p>
                <p className="text-xs text-texte-secondaire">
                  {new Date(m.created_at).toLocaleString("fr-FR", { timeZone: "Africa/Dakar" })} · {LIBELLE_MODULE[m.module as ModuleCredits] ?? m.module} ·{" "}
                  {LIBELLE_MOUVEMENT[m.type as "credit" | "debit" | "remboursement"]} · mode {m.mode}
                </p>
              </div>
              <p className="text-right">
                {m.type === "debit" ? "−" : "+"}
                {libelleCredits(Number(m.montant))} <span className="text-xs text-texte-secondaire">(solde {libelleCredits(Number(m.solde_apres))})</span>
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
