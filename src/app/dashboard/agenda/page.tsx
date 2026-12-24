import Link from "next/link";
import { BellRing, CalendarDays } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { chargerRappelsVue } from "@/lib/automatiques/rappels-vue";
import { nomCourtFuseau, utcVersLocal } from "@/lib/fuseau";
import { BoutonLien, EnTetePage, PageVide, Pastille } from "@/components/ui";
import { AgendaView } from "./AgendaView";
import { RappelRendezVous } from "./RappelRendezVous";

// Agenda (refonte, étape 7) : vues Jour, Semaine, Mois, Liste dans le fuseau
// de l'entreprise ; rendez-vous distingués par origine et statut ; état de la
// synchronisation Google Agenda. La connexion Google (/api/integrations/
// google-calendar/autoriser) et sa déconnexion (Intégrations → Google Agenda
// → Déconnecter) ne changent pas.

function dateCourte(iso: string, fuseau: string) {
  return new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: fuseau });
}

export default async function AgendaPage() {
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: integration }, { data: contacts }, { data: derniereVerif }, rappels, { data: etabs }] = await Promise.all([
    supabase.from("integrations").select("statut, connecte_le, message_erreur").eq("gestionnaire_id", user.id).eq("fournisseur", "google_calendar").maybeSingle(),
    supabase
      .from("contacts")
      .select("id, nom, telephone")
      .eq("gestionnaire_id", user.id)
      .not("telephone", "is", null)
      .order("derniere_interaction", { ascending: false, nullsFirst: false })
      .limit(1000),
    supabase
      .from("rendez_vous")
      .select("verifie_le")
      .eq("gestionnaire_id", user.id)
      .not("verifie_le", "is", null)
      .order("verifie_le", { ascending: false })
      .limit(1)
      .maybeSingle(),
    chargerRappelsVue(supabase, user.id),
    // Établissements (migration 067) : proposés à la création d'un rendez-vous
    // quand le compte en a plusieurs.
    supabase.from("restaurant_etablissements").select("id, nom, fuseau_horaire").eq("gestionnaire_id", user.id).order("position").limit(10),
  ]);
  const etablissements = ((etabs ?? []) as { id: string; nom: string; fuseau_horaire: string }[]).map((e) => ({
    id: e.id,
    nom: e.nom,
    fuseau: e.fuseau_horaire,
    libelleFuseau: nomCourtFuseau(e.fuseau_horaire),
  }));

  const fuseau = rappels.fuseau;
  const connecte = integration?.statut === "connecte";
  const enErreur = integration?.statut === "erreur";
  const aujourdhui = utcVersLocal(new Date(), fuseau).date;

  const enTete = (
    <EnTetePage
      titre="Agenda"
      description="Vos rendez-vous Google Agenda et ceux pris par votre assistant, à l'heure de votre entreprise."
      actions={
        <BoutonLien href="/dashboard/campagnes?vue=rappels" variante="secondaire" icone={<BellRing className="h-4 w-4" aria-hidden="true" />}>
          Rappels de RDV
        </BoutonLien>
      }
    />
  );

  if (!connecte) {
    return (
      <div className="space-y-6">
        {enTete}
        <PageVide
          icone={<CalendarDays className="h-5 w-5" aria-hidden="true" />}
          titre={enErreur ? "Google Agenda doit être reconnecté" : "Connectez Google Agenda"}
          aide={
            <>
              <p>
                {enErreur
                  ? integration?.message_erreur || "Google a refusé l'accès à votre agenda. Reconnectez-le pour que l'assistant puisse de nouveau proposer des créneaux."
                  : "Votre assistant pourra proposer des créneaux libres, prendre, déplacer et annuler des rendez-vous, et vos clients recevront un rappel avant chaque rendez-vous."}
              </p>
              <p className="mt-2">AkilAI ne demande que l&apos;accès à vos événements. Vous pouvez le retirer à tout moment dans Intégrations → Google Agenda → Déconnecter.</p>
            </>
          }
          action={
            <>
              <a href="/api/integrations/google-calendar/autoriser" className="inline-flex min-h-10 items-center justify-center rounded-lg bg-encre px-4 text-sm font-medium text-white hover:bg-encre-survol">
                {enErreur ? "Reconnecter Google Agenda" : "Connecter Google Agenda"}
              </a>
              <BoutonLien href="/dashboard/integrations" variante="secondaire">
                Voir les intégrations
              </BoutonLien>
            </>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {enTete}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-bordure bg-carte px-4 py-3 text-sm">
        <Pastille ton="succes" point>
          Google Agenda connecté
        </Pastille>
        <span className="text-texte-secondaire">
          {derniereVerif?.verifie_le
            ? `Dernière synchronisation des rendez-vous : ${dateCourte(derniereVerif.verifie_le, fuseau)}`
            : integration?.connecte_le
              ? `Connecté le ${dateCourte(integration.connecte_le, fuseau)}`
              : "Les rendez-vous sont relus chez Google à chaque ouverture de l'agenda."}
        </span>
        <Link href="/dashboard/integrations" className="ml-auto text-sm font-medium text-bleu-texte hover:underline">
          Gérer la connexion
        </Link>
      </div>

      <AgendaView contacts={contacts ?? []} etablissements={etablissements} fuseau={fuseau} aujourdhui={aujourdhui} />

      <div id="rappels">
        <RappelRendezVous {...rappels} />
      </div>
    </div>
  );
}
