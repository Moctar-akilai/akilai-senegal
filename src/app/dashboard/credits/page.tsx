import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { LIBELLE_MODULE, LIBELLE_MOUVEMENT, libelleCredits, type ModuleCredits } from "@/lib/credits/credits-commun";
import { ACTION_MESSAGE_MODELE, lireParametresCredits, lireTarifs } from "@/lib/credits/credits";
import { LIBELLE_CATEGORIE, type Categorie } from "@/lib/whatsapp/modeles-commun";
import { formaterDateHeure } from "@/lib/fuseau";
import { EnTeteCarte, EnTetePage, Carte, Onglets } from "@/components/ui";
import { Repartition } from "../statistiques/Graphiques";
import { LIBELLE_MODULE_STAT } from "@/lib/statistiques/statistiques-commun";
import { lireConsommationCredits30Jours } from "@/lib/statistiques/statistiques";

const LIBELLE_PAYS: Record<string, string> = { SN: "Sénégal", FR: "France", "*": "Autres pays" };

// Crédits et facturation : solde, consommation par type sur 30 jours, coût
// de chaque action payante et historique des mouvements (migration 031).
// Le seuil d'alerte se règle dans Paramètres → Notifications.
export default async function CreditsPage() {
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: compte }, { data: mouvements }, parametres, tarifs, { data: profil }, consommation] = await Promise.all([
    supabase.from("comptes_credits").select("solde, seuil_alerte").eq("gestionnaire_id", user.id).maybeSingle(),
    supabase
      .from("mouvements_credits")
      .select("id, type, montant, solde_apres, motif, module, created_at")
      .eq("gestionnaire_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100),
    lireParametresCredits(supabase),
    lireTarifs(supabase, ACTION_MESSAGE_MODELE),
    supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", user.id).maybeSingle(),
    lireConsommationCredits30Jours(supabase, user.id, "Africa/Dakar"),
  ]);
  const parType = Object.entries(consommation)
    .map(([module, n]) => ({ libelle: LIBELLE_MODULE_STAT[module] ?? module, valeur: Number(n) }))
    .filter((x) => x.valeur > 0)
    .sort((a, b) => b.valeur - a.valeur);
  const fuseau = profil?.fuseau_horaire ?? "Africa/Dakar";
  const solde = Number(compte?.solde ?? 0);
  const seuil = compte?.seuil_alerte === null || compte?.seuil_alerte === undefined ? parametres.seuilAlerteDefaut : Number(compte.seuil_alerte);
  const tarifsTries = [...tarifs].sort((a, b) => (a.pays === "*" ? 1 : b.pays === "*" ? -1 : a.pays.localeCompare(b.pays)) || String(a.categorie).localeCompare(String(b.categorie)));

  return (
    <div className="space-y-6">
      <EnTetePage
        titre="Crédits et facturation"
        description="Les messages WhatsApp envoyés avec un modèle (boîte de réception, campagnes, rappels) et certaines fonctions de l'assistant consomment des crédits. Un message que Meta ne livre pas vous est rendu."
      />
      <Onglets
        label="Crédits et facturation"
        actif="credits"
        onglets={[
          { id: "credits", label: "Crédits", href: "/dashboard/credits" },
          { id: "factures", label: "Factures", href: "/dashboard/factures" },
        ]}
      />

      <section className="grid gap-3 sm:grid-cols-3">
        <div className={`rounded-lg border p-4 ${solde <= seuil ? "border-attention bg-attention-pastel" : "border-bordure bg-carte"}`}>
          <p className="text-xs text-texte-secondaire">Solde</p>
          <p className="font-display text-2xl font-semibold text-encre">{libelleCredits(solde)}</p>
          {solde <= seuil && <p className="mt-1 text-xs text-attention-pastel-texte">Solde faible : contactez votre équipe AkilAI pour recharger.</p>}
        </div>
        <div className="rounded-lg border border-bordure bg-carte p-4 sm:col-span-2">
          <p className="text-xs text-texte-secondaire">Fonctionnement</p>
          <p className="mt-1 text-sm text-encre">
            {parametres.mode === "actif"
              ? "Une action payante est refusée si votre solde ne suffit pas."
              : "Période de mesure : la consommation est enregistrée, sans jamais bloquer vos envois."}
          </p>
          <p className="mt-2 text-xs text-texte-secondaire">
            Alerte quand le solde passe sous {libelleCredits(seuil)}.{" "}
            <a href="/dashboard/parametres/notifications" className="font-medium text-bleu-texte hover:underline">
              Modifier le seuil
            </a>
          </p>
        </div>
      </section>

      <Carte>
        <EnTeteCarte titre="Consommation par type" description="30 derniers jours, remboursements déduits." />
        {parType.length === 0 ? (
          <p className="text-sm text-texte-secondaire">Pas encore de données : aucun crédit consommé ces 30 derniers jours.</p>
        ) : (
          <div className="max-w-2xl">
            <Repartition elements={parType} unite="crédits" />
          </div>
        )}
      </Carte>

      <section className="rounded-lg border border-bordure bg-carte p-4 sm:p-6">
        <h2 className="mb-3 font-display text-lg font-semibold text-encre">Coût d&apos;un message avec modèle</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-texte-secondaire">
                <th className="py-1 pr-4 font-medium">Pays du destinataire</th>
                <th className="py-1 pr-4 font-medium">Catégorie</th>
                <th className="py-1 font-medium">Crédits</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-bordure">
              {tarifsTries.map((t) => (
                <tr key={`${t.pays}-${t.categorie}`}>
                  <td className="py-1.5 pr-4 text-encre">{LIBELLE_PAYS[t.pays] ?? t.pays}</td>
                  <td className="py-1.5 pr-4 text-encre">{t.categorie ? LIBELLE_CATEGORIE[t.categorie as Categorie] ?? t.categorie : "—"}</td>
                  <td className="py-1.5 text-encre">{libelleCredits(Number(t.credits))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-bordure bg-carte">
        <h2 className="p-4 font-display text-lg font-semibold text-encre sm:px-6">Historique</h2>
        {(mouvements ?? []).length === 0 ? (
          <p className="px-4 pb-4 text-sm text-texte-secondaire">Aucun mouvement pour l&apos;instant.</p>
        ) : (
          <ul className="divide-y divide-bordure border-t border-bordure">
            {(mouvements ?? []).map((m) => (
              <li key={m.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-encre">{m.motif}</p>
                  <p className="text-xs text-texte-secondaire">
                    {formaterDateHeure(m.created_at, fuseau)} · {LIBELLE_MODULE[m.module as ModuleCredits] ?? m.module} ·{" "}
                    {LIBELLE_MOUVEMENT[m.type as "credit" | "debit" | "remboursement"]}
                  </p>
                </div>
                <div className="text-right">
                  <p className={`font-medium ${m.type === "debit" ? "text-encre" : "text-succes"}`}>
                    {m.type === "debit" ? "−" : "+"}
                    {libelleCredits(Number(m.montant))}
                  </p>
                  <p className="text-xs text-texte-secondaire">Solde : {libelleCredits(Number(m.solde_apres))}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
