import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage } from "@/components/ui";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { estStatutDemande, STATUTS_DEMANDE, type ValeurDemande } from "@/lib/demandes/demandes-commun";
import { ListeDemandes, type DemandeLigne } from "./ListeDemandes";

const PAS = 50;

// Demandes qualifiées enregistrées par l'assistant : tableau, filtres,
// export CSV ; fiche détaillée sur /dashboard/demandes/[id].
export default async function DemandesPage({ searchParams }: { searchParams: Promise<{ statut?: string; q?: string; n?: string }> }) {
  const params = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const statut = estStatutDemande(params.statut) ? params.statut : null;
  const recherche = (params.q ?? "").trim().slice(0, 80);
  const limite = Math.min(500, Math.max(PAS, Number(params.n) || PAS));

  let requete = supabase
    .from("demandes")
    .select("id, reference, statut, resume, canal, valeurs, created_at, conversation_id, contacts(nom, telephone)", { count: "exact" })
    .eq("gestionnaire_id", user.id)
    .order("created_at", { ascending: false })
    .limit(limite);
  if (statut) requete = requete.eq("statut", statut);
  if (recherche) {
    const motif = `%${recherche.replace(/[%_,()]/g, " ")}%`;
    requete = requete.or(`resume.ilike.${motif},reference.ilike.${motif}`);
  }
  const [{ data, count }, { data: tous }, { count: formulaire }, fuseau] = await Promise.all([
    requete,
    supabase.from("demandes").select("statut").eq("gestionnaire_id", user.id).limit(5000),
    supabase.from("formulaires_demande").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id),
    lireFuseau(supabase, user.id),
  ]);
  const compteurs = Object.fromEntries(STATUTS_DEMANDE.map((s) => [s.code, 0])) as Record<string, number>;
  for (const d of (tous ?? []) as { statut: string }[]) compteurs[d.statut] = (compteurs[d.statut] ?? 0) + 1;

  type Brut = Omit<DemandeLigne, "contact" | "valeurs"> & { valeurs: ValeurDemande[]; contacts: { nom: string | null; telephone: string | null } | null };
  const lignes: DemandeLigne[] = ((data as unknown as Brut[] | null) ?? []).map(({ contacts, ...d }) => ({
    ...d,
    contact: contacts?.nom || contacts?.telephone || "Contact",
  }));

  return (
    <div className="mx-auto max-w-6xl">
      <EnTetePage titre="Demandes" description="Les demandes recueillies et confirmées par l'assistant dans vos conversations." />
      <ListeDemandes
        lignes={lignes}
        total={count ?? lignes.length}
        compteurs={compteurs}
        statut={statut}
        recherche={recherche}
        limite={limite}
        formulaireConfigure={(formulaire ?? 0) > 0}
        fuseau={fuseau}
      />
    </div>
  );
}
