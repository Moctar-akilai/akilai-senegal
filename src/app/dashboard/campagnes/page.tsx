import Link from "next/link";
import { Megaphone, Plus } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { LIBELLE_STATUT_CAMPAGNE, TON_STATUT_CAMPAGNE, type StatutCampagne } from "@/lib/campagnes/campagnes-commun";
import { formaterDateHeure } from "@/lib/fuseau";
import { libelleCredits } from "@/lib/credits/credits-commun";
import { lireTarifs, tarifPour } from "@/lib/credits/credits";
import { ACTION_IA_SEGMENT } from "@/lib/campagnes/audience-ia";
import { chargerRappelsVue } from "@/lib/automatiques/rappels-vue";
import { BoutonLien, EnTetePage, Masquable, PageVide, Pastille } from "@/components/ui";
import { RappelRendezVous } from "../agenda/RappelRendezVous";
import { lireDonneesFormulaire, lireEtiquettesUtilisees } from "./donnees";
import { Segments } from "./Segments";
import { AssistantCampagne } from "./AssistantCampagne";

type LigneCampagne = {
  id: string;
  nom: string;
  statut: StatutCampagne;
  programmee_le: string | null;
  created_at: string;
  nb_cibles: number;
  nb_exclus: number;
  nb_envoyes: number;
  nb_livres: number;
  nb_lus: number;
  nb_reponses: number;
  nb_echecs: number;
  credits_estimes: number | null;
};

const STATUTS_PROGRAMMES: StatutCampagne[] = ["programmee", "en_cours", "en_pause"];

// Campagnes WhatsApp (refonte, étape 6) : vue d'ensemble, programmées,
// création en étapes, rappels de rendez-vous ; les segments (?vue=segments)
// appartiennent à la rubrique Contacts. Les envois partent par la tâche
// planifiée, par lots, après un test et une confirmation.
export default async function CampagnesPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const { vue } = await searchParams;
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const onglet = vue === "segments" || vue === "nouvelle" || vue === "programmees" || vue === "rappels" ? vue : "ensemble";

  if (onglet === "rappels") {
    const rappels = await chargerRappelsVue(supabase, user.id);
    return (
      <div>
        <EnTetePage
          titre="Rappels de rendez-vous"
          description="Un message WhatsApp envoyé automatiquement avant chaque rendez-vous pris par l'assistant ou depuis l'agenda, avec un modèle utilitaire approuvé."
        />
        <RappelRendezVous {...rappels} />
      </div>
    );
  }

  if (onglet === "segments") {
    const [donnees, etiquettes, tarifs] = await Promise.all([
      lireDonneesFormulaire(supabase, user.id),
      lireEtiquettesUtilisees(supabase, user.id),
      lireTarifs(supabase, ACTION_IA_SEGMENT),
    ]);
    const tarifIa = tarifPour(tarifs, null, "*");
    return (
      <div>
        <EnTetePage titre="Segments" description="Des groupes de contacts réutilisables pour vos campagnes. Seuls les contacts ayant accepté vos messages WhatsApp reçoivent une campagne." />
        <Segments segments={donnees.segments} etiquettes={etiquettes} fuseau={donnees.fuseau} coutIa={tarifIa ? libelleCredits(Number(tarifIa.credits)) : null} />
      </div>
    );
  }

  if (onglet === "nouvelle") {
    const [donnees, { data: profil }] = await Promise.all([lireDonneesFormulaire(supabase, user.id), supabase.from("profils").select("nom").eq("id", user.id).maybeSingle()]);
    return (
      <div>
        <EnTetePage titre="Nouvelle campagne" description="Un modèle approuvé, envoyé aux contacts d'un segment qui ont accepté vos messages." />
        <AssistantCampagne numeros={donnees.numeros} modeles={donnees.modeles} segments={donnees.segments} fuseau={donnees.fuseau} nomEntreprise={profil?.nom || "Votre entreprise"} />
      </div>
    );
  }

  let requete = supabase
    .from("campagnes")
    .select("id, nom, statut, programmee_le, created_at, nb_cibles, nb_exclus, nb_envoyes, nb_livres, nb_lus, nb_reponses, nb_echecs, credits_estimes")
    .eq("gestionnaire_id", user.id);
  if (onglet === "programmees") requete = requete.in("statut", STATUTS_PROGRAMMES).order("programmee_le", { ascending: true, nullsFirst: true });
  else requete = requete.order("created_at", { ascending: false });
  const [{ data }, { data: parametres }] = await Promise.all([requete.limit(200), supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", user.id).maybeSingle()]);
  const campagnes = (data ?? []) as LigneCampagne[];
  const fuseau = parametres?.fuseau_horaire ?? "Africa/Dakar";

  const total = (cle: keyof LigneCampagne) => campagnes.reduce((s, c) => s + (Number(c[cle]) || 0), 0);
  const chiffres =
    onglet === "ensemble"
      ? [
          { label: "Envoyés", valeur: total("nb_envoyes") },
          { label: "Distribués", valeur: total("nb_livres") },
          { label: "Lus", valeur: total("nb_lus") },
          { label: "Réponses", valeur: total("nb_reponses") },
        ]
      : [];

  return (
    <div>
      <EnTetePage
        titre={onglet === "programmees" ? "Campagnes programmées" : "Campagnes"}
        description="Envoyez un modèle approuvé à un groupe de contacts. Seuls ceux qui ont donné leur accord la reçoivent ; les désinscrits (STOP) sont toujours exclus, y compris pendant l'envoi."
        actions={
          <BoutonLien href="/dashboard/campagnes?vue=nouvelle" icone={<Plus className="h-4 w-4" />}>
            Nouvelle campagne
          </BoutonLien>
        }
      />

      {chiffres.length > 0 && campagnes.length > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {chiffres.map((c) => (
            <div key={c.label} className="rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)]">
              <p className="text-sm text-texte-secondaire">{c.label}</p>
              <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-encre">{c.valeur.toLocaleString("fr-FR")}</p>
            </div>
          ))}
        </div>
      )}

      {campagnes.length === 0 ? (
        <PageVide
          icone={<Megaphone className="h-6 w-6" />}
          titre={onglet === "programmees" ? "Aucune campagne programmée" : "Aucune campagne pour le moment"}
          aide="Choisissez un modèle approuvé et un segment : vous verrez le nombre de destinataires et le coût avant de confirmer."
          action={
            <BoutonLien href="/dashboard/campagnes?vue=nouvelle" icone={<Plus className="h-4 w-4" />}>
              Nouvelle campagne
            </BoutonLien>
          }
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-bordure bg-carte lg:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-brume/60">
                <tr className="border-b border-bordure text-xs font-medium text-texte-secondaire">
                  <th scope="col" className="px-4 py-2.5">Campagne</th>
                  <th scope="col" className="px-3 py-2.5">Statut</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Destinataires</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Envoyés</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Distribués</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Lus</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Réponses</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Échecs</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Coût estimé</th>
                </tr>
              </thead>
              <tbody>
                {campagnes.map((c) => (
                  <Masquable key={c.id} id={c.id}>
                  <tr className="border-b border-bordure last:border-0 hover:bg-brume/50">
                    <td className="max-w-xs px-4 py-3">
                      <Link href={`/dashboard/campagnes/${c.id}`} className="block truncate font-medium text-encre hover:underline">
                        {c.nom}
                      </Link>
                      <span className="text-xs text-texte-secondaire">
                        {c.programmee_le ? `Prévue le ${formaterDateHeure(c.programmee_le, fuseau)}` : `Créée le ${formaterDateHeure(c.created_at, fuseau)}`}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <Pastille ton={TON_STATUT_CAMPAGNE[c.statut] ?? "neutre"} point>
                        {LIBELLE_STATUT_CAMPAGNE[c.statut] ?? c.statut}
                      </Pastille>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.nb_cibles ? c.nb_cibles - c.nb_exclus : "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.nb_envoyes}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.nb_livres}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.nb_lus}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.nb_reponses}</td>
                    <td className={`px-3 py-3 text-right tabular-nums ${c.nb_echecs ? "text-erreur" : ""}`}>{c.nb_echecs}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-texte-secondaire">{c.credits_estimes !== null ? libelleCredits(Number(c.credits_estimes)) : "—"}</td>
                  </tr>
                  </Masquable>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 lg:hidden">
            {campagnes.map((c) => (
              <Masquable key={c.id} id={c.id}>
              <li>
                <Link href={`/dashboard/campagnes/${c.id}`} className="block rounded-lg border border-bordure bg-carte p-3">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 truncate font-medium text-encre">{c.nom}</span>
                    <Pastille ton={TON_STATUT_CAMPAGNE[c.statut] ?? "neutre"} point>
                      {LIBELLE_STATUT_CAMPAGNE[c.statut] ?? c.statut}
                    </Pastille>
                  </span>
                  <span className="mt-0.5 block text-xs text-texte-secondaire">
                    {c.programmee_le ? `Prévue le ${formaterDateHeure(c.programmee_le, fuseau)}` : `Créée le ${formaterDateHeure(c.created_at, fuseau)}`}
                  </span>
                  <span className="mt-2 grid grid-cols-4 gap-1 text-center text-xs text-texte-secondaire">
                    {[
                      ["Dest.", c.nb_cibles ? c.nb_cibles - c.nb_exclus : 0],
                      ["Distribués", c.nb_livres],
                      ["Lus", c.nb_lus],
                      ["Échecs", c.nb_echecs],
                    ].map(([l, v]) => (
                      <span key={l as string} className="rounded bg-brume px-1 py-1.5">
                        <span className="block font-semibold tabular-nums text-encre">{v}</span>
                        {l}
                      </span>
                    ))}
                  </span>
                  {c.credits_estimes !== null && <span className="mt-2 block text-xs text-texte-secondaire">Coût estimé : {libelleCredits(Number(c.credits_estimes))}</span>}
                </Link>
              </li>
              </Masquable>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
