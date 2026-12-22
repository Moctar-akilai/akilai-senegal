import Link from "next/link";
import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireCompteCredits } from "@/lib/credits/credits";
import { lireReglagesPublication } from "@/lib/publication/modules";
import { Carte, EnTeteCarte, EnTetePage, Pastille } from "@/components/ui";
import { SeuilAlerte } from "../../credits/SeuilAlerte";
import { ReglageValidation } from "../../publication/ReglageValidation";

// Paramètres → Notifications (refonte, étape 7) : les préférences qui
// existaient déjà, regroupées. Aucun nouveau réglage : seuil d'alerte des
// crédits (credits.setSeuil), validation des publications
// (parametres.setValidationPublication), prévenir l'équipe sur WhatsApp lors
// d'un transfert (réglée par assistant). Absent des parcours d'examen.

const NOTIFICATIONS_TOUJOURS = [
  "Une conversation est transférée à votre équipe",
  "Google Agenda ou un compte de réseau doit être reconnecté",
  "Un modèle WhatsApp est approuvé, refusé ou mis en pause par Meta",
  "Une campagne s'arrête d'elle-même (qualité, échecs, solde)",
  "Une publication échoue ou attend votre confirmation dans TikTok",
  "Votre solde de crédits passe sous le seuil d'alerte",
];

export default async function NotificationsPage() {
  const user = await getGestionnaireActuel();
  if (user.parcoursExamen) redirect("/dashboard/parametres");
  const supabase = createServiceClient();
  const [credits, reglages, { data: assistants }, { data: numeros }] = await Promise.all([
    lireCompteCredits(supabase, user.id),
    lireReglagesPublication(supabase, user.id),
    supabase.from("automatisations").select("id, nom, notifier_transfert_whatsapp").eq("gestionnaire_id", user.id).order("created_at", { ascending: true }),
    supabase.from("numeros_equipe_notification").select("automatisation_id").eq("gestionnaire_id", user.id),
  ]);
  const nbNumeros = new Map<string, number>();
  for (const n of (numeros ?? []) as { automatisation_id: string }[]) nbNumeros.set(n.automatisation_id, (nbNumeros.get(n.automatisation_id) ?? 0) + 1);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <EnTetePage titre="Notifications" description="Ce qui vous est signalé, et les réglages qui en dépendent." />

      <Carte>
        <EnTeteCarte titre="Dans AkilAI" description="Ces notifications apparaissent sous la cloche, en haut de l'écran. Elles sont toujours actives." />
        <ul className="space-y-1.5 text-sm text-encre">
          {NOTIFICATIONS_TOUJOURS.map((n) => (
            <li key={n} className="flex gap-2">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-bleu" aria-hidden="true" />
              {n}
            </li>
          ))}
        </ul>
      </Carte>

      <Carte>
        <EnTeteCarte
          titre="Prévenir votre équipe sur WhatsApp"
          description="Quand l'assistant transfère une conversation, les numéros de votre équipe reçoivent un message. Le réglage se fait pour chaque assistant."
        />
        {(assistants ?? []).length === 0 ? (
          <p className="text-sm text-texte-secondaire">
            Aucun assistant pour l&apos;instant.{" "}
            <Link href="/dashboard/assistants/nouveau" className="font-medium text-bleu-texte hover:underline">
              Créer un assistant
            </Link>
          </p>
        ) : (
          <ul className="divide-y divide-bordure rounded-lg border border-bordure">
            {(assistants ?? []).map((a) => {
              const n = nbNumeros.get(a.id) ?? 0;
              const actif = a.notifier_transfert_whatsapp === true;
              return (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-encre">{a.nom}</p>
                    <p className="text-xs text-texte-secondaire">{n === 0 ? "Aucun numéro d'équipe" : `${n} numéro${n > 1 ? "s" : ""} d'équipe`}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Pastille ton={actif ? "succes" : "neutre"} point>
                      {actif ? "Activé" : "Désactivé"}
                    </Pastille>
                    <Link href={`/dashboard/assistants/${a.id}#notification-equipe`} className="text-sm font-medium text-bleu-texte hover:underline">
                      Régler
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Carte>

      <Carte>
        <EnTeteCarte titre="Solde de crédits" description="Une notification vous prévient quand votre solde passe sous ce seuil." />
        <SeuilAlerte seuilInitial={credits.seuilAlerte} />
      </Carte>

      {reglages.moduleActif && (
        <Carte>
          <EnTeteCarte titre="Publications" description="Avec la validation, vous êtes prévenu à chaque étape : publication à valider, validée, refusée, publiée ou en échec." />
          <ReglageValidation actif={reglages.validationRequise} />
        </Carte>
      )}
    </div>
  );
}
