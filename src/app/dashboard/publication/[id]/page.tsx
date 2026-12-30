import type { Reseau } from "@/lib/canaux/publication/types";
import { RESEAUX_PARCOURS } from "@/lib/auth/parcours-examen";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { localeDe, traduire } from "@/lib/i18n/langue";
import { formaterDateHeure, utcVersLocal } from "@/lib/fuseau";
import { COLONNES_PUBLICATION, COLONNES_VERSION, enCoursReprenable, titrePublication, videoYoutubeEnvoyee, type Publication, type Version } from "@/lib/publication/publications";
import { RESEAUX } from "@/lib/canaux/publication/types";
import { lireDossiers } from "@/lib/publication/dossiers";
import { exigerModulePage, lireMediatheque } from "../donnees";
import { lireContexteEditeur, libelleFuseau } from "../editeur-donnees";
import { Editeur, type VersionEditeur } from "../Editeur";

type Stat = { version_id: string; portee: number | null; reactions: number | null; commentaires: number | null; vues: number | null; releve_le: string };

export default async function PublicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const reglages = await exigerModulePage(supabase, user.id);

  const { data: pub } = await supabase.from("publications").select(COLONNES_PUBLICATION).eq("id", id).eq("gestionnaire_id", user.id).maybeSingle();
  if (!pub) notFound();
  const publication = pub as unknown as Publication;

  const [{ data: versionsBrutes }, { data: historique }, { data: stats }, medias, contexte, dossiers] = await Promise.all([
    supabase.from("publication_versions").select(COLONNES_VERSION).eq("publication_id", id).eq("gestionnaire_id", user.id),
    supabase.from("publication_validations").select("action, commentaire, created_at").eq("publication_id", id).eq("gestionnaire_id", user.id).order("created_at", { ascending: false }).limit(100),
    supabase.from("publication_statistiques").select("version_id, portee, reactions, commentaires, vues, releve_le").eq("gestionnaire_id", user.id).order("releve_le", { ascending: false }).limit(200),
    lireMediatheque(supabase, user.id),
    lireContexteEditeur(supabase, user.id),
    user.compteExamen ? Promise.resolve([]) : lireDossiers(supabase, user.id),
  ]);
  const versions = ((versionsBrutes ?? []) as unknown as Version[]).sort((a, b) => RESEAUX.indexOf(a.reseau) - RESEAUX.indexOf(b.reseau));
  // Vidéo déjà chez YouTube : publication verrouillée (à gérer dans YouTube Studio).
  const videoYoutube = await videoYoutubeEnvoyee(supabase, user.id, versions);
  const derniereStat = new Map<string, Stat>();
  for (const s of (stats ?? []) as Stat[]) if (!derniereStat.has(s.version_id)) derniereStat.set(s.version_id, s);

  const local = publication.prevue_le ? utcVersLocal(publication.prevue_le, reglages.fuseau) : null;
  const versionsEditeur: VersionEditeur[] = versions.map((v) => ({
    id: v.id,
    reseau: v.reseau,
    format: v.format,
    channel_account_id: v.channel_account_id,
    texte: v.texte,
    hashtags: v.hashtags ?? [],
    medias: v.medias ?? [],
    options: v.options ?? {},
    simulation_echec: v.simulation_echec,
    statut: v.statut,
    lien_publie: v.lien_publie,
    erreur: v.erreur,
    code_erreur: v.code_erreur,
    publie_le: v.publie_le ? formaterDateHeure(v.publie_le, reglages.fuseau) : null,
    tentatives: v.tentatives,
    simulation: v.simulation,
    statistiques: derniereStat.get(v.id) ?? null,
    suivi: v.suivi_reseau ? { statut: v.suivi_reseau.statut, raison: v.suivi_reseau.raison, releve_le: v.suivi_reseau.releve_le } : null,
  }));

  return (
    <div className="space-y-4">
      <div>
        <Link href="/dashboard/publication" className="text-sm text-texte-secondaire underline">
          ← {traduire(user.langue, "Calendrier")}
        </Link>
        <h1 className="mt-1 break-words font-display text-2xl font-semibold text-encre">{titrePublication(publication)}</h1>
        {publication.prevue_le && <p className="text-sm text-texte-secondaire">{traduire(user.langue, "Prévue le {date}", { date: formaterDateHeure(publication.prevue_le, reglages.fuseau, localeDe(user.langue)) })}</p>}
      </div>
      <Editeur
        key={publication.updated_at}
        publication={{
          id: publication.id,
          titre: publication.titre,
          texte_commun: publication.texte_commun,
          theme: publication.theme,
          statut: publication.statut,
          date: local?.date ?? "",
          heure: local?.heure ?? "10:00",
          refus_commentaire: publication.refus_commentaire,
          validee_le: publication.validee_le,
        }}
        versionsInitiales={versionsEditeur}
        videoYoutube={videoYoutube}
        reprenable={!videoYoutube && enCoursReprenable(publication, versions)}
        historique={((historique ?? []) as { action: string; commentaire: string | null; created_at: string }[]).map((h) => ({
          action: h.action,
          commentaire: h.commentaire,
          date: formaterDateHeure(h.created_at, reglages.fuseau),
        }))}
        medias={medias}
        dossiers={dossiers}
        comptes={contexte.comptes}
        simulation={reglages.simulation}
        validationRequise={reglages.validationRequise}
        fuseauLibelle={libelleFuseau(reglages.fuseau)}
        nomEntreprise={contexte.nomEntreprise}
        aujourdhui={utcVersLocal(new Date(), reglages.fuseau).date}
        reseaux={user.parcoursExamen ? (RESEAUX_PARCOURS[user.parcoursExamen] as Reseau[]) : undefined}
        choixImmediat={!user.compteExamen}
      />
    </div>
  );
}
