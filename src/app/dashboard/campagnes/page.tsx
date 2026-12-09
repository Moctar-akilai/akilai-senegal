import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { LIBELLE_STATUT_CAMPAGNE, type StatutCampagne } from "@/lib/campagnes/campagnes-commun";
import { formaterDateHeure } from "@/lib/fuseau";
import { lireDonneesFormulaire, lireEtiquettesUtilisees } from "./donnees";
import { Segments } from "./Segments";
import { FormulaireCampagne } from "./FormulaireCampagne";

// Campagnes WhatsApp : liste, segments de contacts et création d'une
// campagne (étape B). Les envois partent par la tâche planifiée, par lots.
export default async function CampagnesPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const { vue } = await searchParams;
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [donnees, etiquettes, { data: campagnes }] = await Promise.all([
    lireDonneesFormulaire(supabase, user.id),
    lireEtiquettesUtilisees(supabase, user.id),
    supabase
      .from("campagnes")
      .select("id, nom, statut, programmee_le, created_at, nb_cibles, nb_envoyes, nb_exclus, nb_echecs, pause_raison")
      .eq("gestionnaire_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  const onglet = vue === "segments" ? "segments" : vue === "nouvelle" ? "nouvelle" : "liste";
  const classeOnglet = (actif: boolean) =>
    `rounded-lg px-3 py-2 text-sm font-medium ${actif ? "bg-encre text-blanc-casse" : "text-texte-secondaire hover:bg-bordure/60"}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-encre">Campagnes WhatsApp</h1>
        <p className="mt-1 max-w-2xl text-sm text-texte-secondaire">
          Envoyez un modèle approuvé à un groupe de contacts. Seuls les contacts qui ont donné leur accord reçoivent la campagne ; les
          désinscrits (STOP) sont toujours exclus, y compris pendant l&apos;envoi.
        </p>
      </div>

      <nav className="flex flex-wrap gap-2">
        <Link href="/dashboard/campagnes" className={classeOnglet(onglet === "liste")}>
          Campagnes
        </Link>
        <Link href="/dashboard/campagnes?vue=nouvelle" className={classeOnglet(onglet === "nouvelle")}>
          Nouvelle campagne
        </Link>
        <Link href="/dashboard/campagnes?vue=segments" className={classeOnglet(onglet === "segments")}>
          Segments de contacts
        </Link>
      </nav>

      {onglet === "segments" && <Segments segments={donnees.segments} etiquettes={etiquettes} />}

      {onglet === "nouvelle" &&
        (donnees.numeros.length === 0 ? (
          <div className="rounded-lg border border-dashed border-bordure p-8 text-center text-sm text-texte-secondaire">
            Connectez d&apos;abord un numéro WhatsApp dans{" "}
            <Link href="/dashboard/parametres" className="font-medium text-encre underline">
              Paramètres
            </Link>
            .
          </div>
        ) : (
          <FormulaireCampagne {...donnees} campagne={null} />
        ))}

      {onglet === "liste" &&
        ((campagnes ?? []).length === 0 ? (
          <div className="rounded-lg border border-dashed border-bordure p-8 text-center text-sm text-texte-secondaire">
            Aucune campagne pour l&apos;instant.{" "}
            <Link href="/dashboard/campagnes?vue=nouvelle" className="font-medium text-encre underline">
              Créer une campagne
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-bordure rounded-lg border border-bordure bg-carte">
            {(campagnes ?? []).map((c) => (
              <li key={c.id}>
                <Link href={`/dashboard/campagnes/${c.id}`} className="flex flex-col gap-1 p-4 hover:bg-sable sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-encre">{c.nom}</p>
                    <p className="text-xs text-texte-secondaire">
                      {c.programmee_le ? `Prévue le ${formaterDateHeure(c.programmee_le, donnees.fuseau)}` : "Envoi dès la confirmation"}
                      {c.nb_cibles > 0 ? ` · ${c.nb_envoyes}/${c.nb_cibles - c.nb_exclus} envoyés` : ""}
                      {c.nb_echecs > 0 ? ` · ${c.nb_echecs} échec(s)` : ""}
                    </p>
                  </div>
                  <span className="text-xs font-medium text-texte-secondaire">{LIBELLE_STATUT_CAMPAGNE[c.statut as StatutCampagne] ?? c.statut}</span>
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
