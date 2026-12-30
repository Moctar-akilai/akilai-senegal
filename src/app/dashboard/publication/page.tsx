import { Images, Plus } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { utcVersLocal } from "@/lib/fuseau";
import { traduire } from "@/lib/i18n/langue";
import { enCoursReprenable, titrePublication, type Publication } from "@/lib/publication/publications";
import { urlsApercu } from "@/lib/publication/medias";
import { RESEAUX, type ChoixMedia, type Reseau, type StatutPublication } from "@/lib/canaux/publication/types";
import { BoutonLien, EnTetePage } from "@/components/ui";
import { exigerModulePage } from "./donnees";
import { BandeauSimulation } from "./BandeauSimulation";
import { Calendrier, type PublicationCalendrier } from "./Calendrier";
import { ReglageValidation } from "./ReglageValidation";

type VersionLue = { id: string; publication_id: string; reseau: Reseau; statut: StatutPublication; medias: ChoixMedia[] | null; identifiant_externe: string | null };

// Calendrier des publications (refonte, étape 5) : vues mois, semaine et
// liste, vignette du premier média, verrous de changement de date
// (YouTube déjà envoyée, en attente dans TikTok, en cours) et volet des
// brouillons.
export default async function PublicationsPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const { vue } = await searchParams;
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const reglages = await exigerModulePage(supabase, user.id);

  const depuis = ilYaJours(120);
  const [{ data: publications }, { data: versions }, { count: aValider }] = await Promise.all([
    supabase
      .from("publications")
      .select("id, titre, texte_commun, theme, statut, prevue_le")
      .eq("gestionnaire_id", user.id)
      .or(`prevue_le.is.null,prevue_le.gte.${depuis}`)
      .order("prevue_le", { ascending: true })
      .limit(500),
    supabase.from("publication_versions").select("id, publication_id, reseau, statut, medias, identifiant_externe").eq("gestionnaire_id", user.id).gte("created_at", ilYaJours(365)),
    supabase.from("publications").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id).eq("statut", "a_valider"),
  ]);

  const lues = (versions ?? []) as VersionLue[];
  const parPublication = new Map<string, VersionLue[]>();
  for (const v of lues) (parPublication.get(v.publication_id) ?? parPublication.set(v.publication_id, []).get(v.publication_id)!).push(v);
  for (const l of parPublication.values()) l.sort((a, b) => RESEAUX.indexOf(a.reseau) - RESEAUX.indexOf(b.reseau));

  // Vignette : premier média de la première version qui en a un.
  const premierMedia = new Map<string, string>();
  for (const [id, l] of parPublication) {
    const m = l.find((v) => (v.medias ?? []).length > 0)?.medias?.[0]?.media_id;
    if (m) premierMedia.set(id, m);
  }
  const idsMedias = [...new Set(premierMedia.values())];
  // Verrou YouTube : vidéo déjà chez YouTube (version publiée ou envoi terminé).
  const idsYoutube = lues.filter((v) => v.reseau === "youtube").map((v) => v.id);
  const [{ data: medias }, { data: envoisYoutube }] = await Promise.all([
    idsMedias.length > 0
      ? supabase.from("medias_publication").select("id, chemin, formats, type").eq("gestionnaire_id", user.id).eq("statut", "pret").in("id", idsMedias)
      : Promise.resolve({ data: [] }),
    idsYoutube.length > 0
      ? supabase.from("envois_media").select("version_id").eq("gestionnaire_id", user.id).eq("reseau", "youtube").in("version_id", idsYoutube).not("identifiant_externe", "is", null)
      : Promise.resolve({ data: [] }),
  ]);
  const lignesMedias = (medias ?? []) as { id: string; chemin: string; formats: Record<string, { chemin: string }> | null; type: "image" | "video" }[];
  const urls = await urlsApercu(supabase, lignesMedias as Parameters<typeof urlsApercu>[1], "1:1");
  const typeMedia = new Map(lignesMedias.map((m) => [m.id, m.type]));
  const youtubeEnvoyes = new Set(((envoisYoutube ?? []) as { version_id: string }[]).map((e) => e.version_id));

  const liste: PublicationCalendrier[] = ((publications ?? []) as Pick<Publication, "id" | "titre" | "texte_commun" | "theme" | "statut" | "prevue_le">[]).map((p) => {
    const vs = parPublication.get(p.id) ?? [];
    const media = premierMedia.get(p.id);
    return {
      id: p.id,
      titre: titrePublication(p),
      theme: p.theme,
      statut: p.statut,
      prevueLe: p.prevue_le,
      reseaux: vs.map((v) => ({ reseau: v.reseau, statut: v.statut })),
      vignette: media && urls[media] ? { url: urls[media], type: typeMedia.get(media) ?? "image" } : null,
      youtubeEnvoyee: vs.some((v) => v.reseau === "youtube" && (v.identifiant_externe || youtubeEnvoyes.has(v.id))),
      reprenable: enCoursReprenable(p, vs),
    };
  });

  return (
    <div>
      <EnTetePage
        titre={traduire(user.langue, "Publications")}
        description={traduire(user.langue, "Préparez vos publications pour Facebook, Instagram, TikTok, LinkedIn et YouTube, faites-les valider, et AkilAI les publie à l'heure prévue.")}
        actions={
          <>
            <BoutonLien href="/dashboard/publication/medias" variante="secondaire" icone={<Images className="h-4 w-4" aria-hidden="true" />}>
              {traduire(user.langue, "Médiathèque")}
            </BoutonLien>
            <BoutonLien href="/dashboard/publication/nouvelle" icone={<Plus className="h-4 w-4" aria-hidden="true" />}>
              {traduire(user.langue, "Nouvelle publication")}
            </BoutonLien>
          </>
        }
      />

      <div className="space-y-4">
        {reglages.simulation && <BandeauSimulation />}
        {(aValider ?? 0) > 0 && (
          <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
            {(aValider ?? 0) > 1 ? traduire(user.langue, "{n} publications attendent votre validation.", { n: aValider ?? 0 }) : traduire(user.langue, "1 publication attend votre validation.")}
          </p>
        )}

        <Calendrier
          publications={liste}
          fuseau={reglages.fuseau}
          aujourdhui={utcVersLocal(new Date(), reglages.fuseau).date}
          vueDemandee={vue === "mois" || vue === "semaine" || vue === "liste" ? vue : null}
        />

        <ReglageValidation actif={reglages.validationRequise} />
      </div>
    </div>
  );
}

// Hors du composant : la règle de pureté de React refuse Date.now() pendant le rendu.
function ilYaJours(jours: number) {
  return new Date(Date.now() - jours * 86_400_000).toISOString();
}
