import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { LIBELLE_RAISON_PAUSE, LIBELLE_STATUT_CAMPAGNE, type RaisonPause, type StatutCampagne } from "@/lib/campagnes/campagnes-commun";
import { LIBELLE_CATEGORIE, LIBELLE_STATUT, type Categorie, type StatutModele } from "@/lib/whatsapp/modeles-commun";
import { libelleCredits, libelleMontant } from "@/lib/credits/credits-commun";

// Backoffice : campagnes et modèles WhatsApp de tous les clients (lecture).
export default async function AdminCampagnesPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const { vue } = await searchParams;
  const onglet = vue === "modeles" ? "modeles" : "campagnes";
  const supabase = createServiceClient();

  const [{ data: profils }, { data: campagnes }, { data: modeles }] = await Promise.all([
    supabase.from("profils").select("id, nom"),
    onglet === "campagnes"
      ? supabase
          .from("campagnes")
          .select("id, gestionnaire_id, nom, statut, categorie, nb_cibles, nb_exclus, nb_envoyes, nb_echecs, nb_reponses, nb_desinscriptions, credits_estimes, cout_reel, devise, pause_raison, created_at, demarree_le")
          .order("created_at", { ascending: false })
          .limit(200)
      : Promise.resolve({ data: [] }),
    onglet === "modeles"
      ? supabase
          .from("modeles_whatsapp")
          .select("id, gestionnaire_id, nom, categorie, categorie_meta, statut, origine, langue, statut_le, created_at")
          .order("created_at", { ascending: false })
          .limit(300)
      : Promise.resolve({ data: [] }),
  ]);
  const noms = new Map((profils ?? []).map((p) => [p.id, p.nom]));
  const classe = (actif: boolean) => `rounded-lg px-3 py-2 text-sm font-medium ${actif ? "bg-encre text-blanc-casse" : "text-texte-secondaire hover:bg-bordure/60"}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-encre">Campagnes et modèles</h1>
        <p className="mt-1 text-sm text-texte-secondaire">Vue de tous les comptes clients (lecture seule).</p>
      </div>
      <nav className="flex gap-2">
        <Link href="/admin/campagnes" className={classe(onglet === "campagnes")}>
          Campagnes
        </Link>
        <Link href="/admin/campagnes?vue=modeles" className={classe(onglet === "modeles")}>
          Modèles
        </Link>
      </nav>

      {onglet === "campagnes" && (
        <div className="overflow-x-auto rounded-lg border border-bordure bg-carte">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-texte-secondaire">
                {["Compte", "Campagne", "Statut", "Catégorie", "Ciblés / exclus", "Envoyés", "Échecs", "Réponses", "STOP", "Crédits", "Coût réel"].map((t) => (
                  <th key={t} className="px-3 py-2 font-medium">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-bordure">
              {(campagnes ?? []).map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2">{noms.get(c.gestionnaire_id) ?? "—"}</td>
                  <td className="px-3 py-2 text-encre">{c.nom}</td>
                  <td className="px-3 py-2">
                    {LIBELLE_STATUT_CAMPAGNE[c.statut as StatutCampagne] ?? c.statut}
                    {c.pause_raison && <span className="block text-xs text-attention">{LIBELLE_RAISON_PAUSE[c.pause_raison as RaisonPause]}</span>}
                  </td>
                  <td className="px-3 py-2">{c.categorie ? LIBELLE_CATEGORIE[c.categorie as Categorie] ?? c.categorie : "—"}</td>
                  <td className="px-3 py-2">
                    {c.nb_cibles} / {c.nb_exclus}
                  </td>
                  <td className="px-3 py-2">{c.nb_envoyes}</td>
                  <td className="px-3 py-2">{c.nb_echecs}</td>
                  <td className="px-3 py-2">{c.nb_reponses}</td>
                  <td className="px-3 py-2">{c.nb_desinscriptions}</td>
                  <td className="px-3 py-2">{libelleCredits(Number(c.credits_estimes ?? 0))}</td>
                  <td className="px-3 py-2">{libelleMontant(c.cout_reel === null ? null : Number(c.cout_reel), c.devise ?? "USD")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(campagnes ?? []).length === 0 && <p className="p-4 text-sm text-texte-secondaire">Aucune campagne.</p>}
        </div>
      )}

      {onglet === "modeles" && (
        <div className="overflow-x-auto rounded-lg border border-bordure bg-carte">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-texte-secondaire">
                {["Compte", "Modèle", "Langue", "Catégorie demandée", "Catégorie Meta", "Statut", "Mis à jour"].map((t) => (
                  <th key={t} className="px-3 py-2 font-medium">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-bordure">
              {(modeles ?? []).map((m) => (
                <tr key={m.id}>
                  <td className="px-3 py-2">{m.origine === "interne" ? "AkilAI (interne)" : noms.get(m.gestionnaire_id) ?? "—"}</td>
                  <td className="px-3 py-2 text-encre">{m.nom}</td>
                  <td className="px-3 py-2">{m.langue}</td>
                  <td className="px-3 py-2">{LIBELLE_CATEGORIE[m.categorie as Categorie] ?? m.categorie}</td>
                  <td className={`px-3 py-2 ${m.categorie_meta && m.categorie_meta !== m.categorie ? "text-attention" : ""}`}>
                    {m.categorie_meta ? LIBELLE_CATEGORIE[m.categorie_meta as Categorie] ?? m.categorie_meta : "—"}
                  </td>
                  <td className="px-3 py-2">{LIBELLE_STATUT[m.statut as StatutModele] ?? m.statut}</td>
                  <td className="px-3 py-2 text-xs">{new Date(m.statut_le ?? m.created_at).toLocaleString("fr-FR", { timeZone: "Africa/Dakar" })}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(modeles ?? []).length === 0 && <p className="p-4 text-sm text-texte-secondaire">Aucun modèle.</p>}
        </div>
      )}
    </div>
  );
}
