import { RESEAUX_PARCOURS } from "@/lib/auth/parcours-examen";
import type { Reseau } from "@/lib/canaux/publication/types";
import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { traduire } from "@/lib/i18n/langue";
import { utcVersLocal } from "@/lib/fuseau";
import { lireDossiers } from "@/lib/publication/dossiers";
import { exigerModulePage, lireMediatheque } from "../donnees";
import { lireContexteEditeur, libelleFuseau } from "../editeur-donnees";
import { Editeur } from "../Editeur";

// Nouvelle publication. ?date=AAAA-MM-JJ préremplit la date (clic dans le calendrier).
export default async function NouvellePublicationPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const { date } = await searchParams;
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const reglages = await exigerModulePage(supabase, user.id);
  const [medias, contexte, dossiers] = await Promise.all([
    lireMediatheque(supabase, user.id),
    lireContexteEditeur(supabase, user.id),
    user.compteExamen ? Promise.resolve([]) : lireDossiers(supabase, user.id),
  ]);
  const aujourdhui = utcVersLocal(new Date(), reglages.fuseau).date;
  const dateInitiale = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= aujourdhui ? date : "";

  return (
    <div className="space-y-4">
      <div>
        <Link href="/dashboard/publication" className="text-sm text-texte-secondaire underline">
          ← {traduire(user.langue, "Calendrier")}
        </Link>
        <h1 className="mt-1 font-display text-2xl font-semibold text-encre">{traduire(user.langue, "Nouvelle publication")}</h1>
      </div>
      <Editeur
        publication={
          dateInitiale
            ? { id: "", titre: null, texte_commun: "", theme: null, statut: "brouillon", date: dateInitiale, heure: "10:00", refus_commentaire: null, validee_le: null }
            : null
        }
        nouvelle
        versionsInitiales={[]}
        historique={[]}
        medias={medias}
        dossiers={dossiers}
        comptes={contexte.comptes}
        simulation={reglages.simulation}
        validationRequise={reglages.validationRequise}
        fuseauLibelle={libelleFuseau(reglages.fuseau)}
        nomEntreprise={contexte.nomEntreprise}
        aujourdhui={aujourdhui}
        reseaux={user.parcoursExamen ? (RESEAUX_PARCOURS[user.parcoursExamen] as Reseau[]) : undefined}
        choixImmediat={!user.compteExamen}
      />
    </div>
  );
}
