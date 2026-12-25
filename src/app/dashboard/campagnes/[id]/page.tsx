import Link from "next/link";
import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import type { StatistiquesCampagne, StatutCampagne, RaisonPause, Correspondances } from "@/lib/campagnes/campagnes-commun";
import { lireDonneesFormulaire } from "../donnees";
import { DetailCampagne } from "./DetailCampagne";
import { BoutonDupliquer } from "./BoutonDupliquer";

export default async function CampagnePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const { data: c } = await supabase
    .from("campagnes")
    .select(
      "id, nom, statut, channel_account_id, modele_id, segment_id, variables, programmee_le, demarree_le, terminee_le, categorie, pause_raison, pause_detail, test_envoye_le, test_numero, credits_estimes, cout_estime, devise, cout_reel, fuseau_horaire"
    )
    .eq("id", id)
    .eq("gestionnaire_id", user.id)
    .maybeSingle();
  if (!c) notFound();

  const [donnees, { data: stats }, { data: profil }, { data: modele }, { data: segment }] = await Promise.all([
    lireDonneesFormulaire(supabase, user.id),
    c.statut === "brouillon" ? Promise.resolve({ data: null }) : supabase.rpc("statistiques_campagne", { p_campagne: c.id }),
    supabase.from("profils").select("telephone").eq("id", user.id).maybeSingle(),
    c.modele_id ? supabase.from("modeles_whatsapp").select("nom").eq("id", c.modele_id).eq("gestionnaire_id", user.id).maybeSingle() : Promise.resolve({ data: null }),
    c.segment_id ? supabase.from("segments_contacts").select("nom").eq("id", c.segment_id).eq("gestionnaire_id", user.id).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/campagnes" className="text-sm text-texte-secondaire hover:text-encre">
          ← Campagnes
        </Link>
        <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
          <h1 className="min-w-0 font-display text-2xl font-semibold text-encre">{c.nom}</h1>
          {!user.compteExamen && <BoutonDupliquer id={c.id} />}
        </div>
        <p className="mt-1 text-sm text-texte-secondaire">
          Modèle : {modele?.nom ?? "supprimé"} · Segment : {segment?.nom ?? "supprimé"}
        </p>
      </div>
      <DetailCampagne
        campagne={{
          id: c.id,
          nom: c.nom,
          statut: c.statut as StatutCampagne,
          channelAccountId: c.channel_account_id,
          modeleId: c.modele_id,
          segmentId: c.segment_id,
          variables: (c.variables ?? {}) as unknown as Correspondances,
          programmeeLe: c.programmee_le,
          demarreeLe: c.demarree_le,
          termineeLe: c.terminee_le,
          pauseRaison: (c.pause_raison as RaisonPause | null) ?? null,
          pauseDetail: c.pause_detail,
          testEnvoyeLe: c.test_envoye_le,
          testNumero: c.test_numero,
          creditsEstimes: c.credits_estimes,
          coutEstime: c.cout_estime,
          devise: c.devise,
        }}
        statistiques={(stats as StatistiquesCampagne | null) ?? null}
        numeroProfil={profil?.telephone ?? ""}
        formulaire={donnees}
        fuseau={c.fuseau_horaire}
      />
    </div>
  );
}
