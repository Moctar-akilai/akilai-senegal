import { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { estFuseau, FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";
import { Carte, EnTeteCarte, EnTetePage } from "@/components/ui";
import { CompteForm } from "../CompteForm";
import { FuseauForm } from "../FuseauForm";
import { SecuriteForm } from "../SecuriteForm";
import { ChoixLangue } from "@/components/ChoixLangue";
import { traduire } from "@/lib/i18n/langue";

// Paramètres → Mon compte (refonte, étape 7) : nom, téléphone, adresse
// e-mail de connexion (lecture), fuseau horaire et mot de passe. Les
// formulaires et leurs actions (compte.update, parametres.setFuseau,
// compte.updatePassword) sont ceux de l'ancienne page Paramètres.
export default async function MonComptePage() {
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  const session = await createClient();
  const [{ data: profil }, { data: parametres }, { data: auth }, { data: entreprise }] = await Promise.all([
    supabase.from("profils").select("nom, telephone").eq("id", user.id).single(),
    supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", user.id).maybeSingle(),
    session.auth.getUser(),
    supabase.from("profils_entreprise").select("pays").eq("gestionnaire_id", user.id).maybeSingle(),
  ]);
  const fuseau = estFuseau(parametres?.fuseau_horaire) ? parametres.fuseau_horaire : FUSEAU_PAR_DEFAUT;
  const email = auth?.user?.email ?? null;

  const t = (x: string) => traduire(user.langue, x);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <EnTetePage titre={t("Mon compte")} description={t("Vos informations de connexion et les réglages de votre compte.")} />

      <Carte>
        <EnTeteCarte titre={t("Langue de l'interface")} description={t("Choix personnel : il ne change ni les messages envoyés à vos clients ni la langue de votre assistant.")} />
        <ChoixLangue enregistrer />
      </Carte>

      <Carte>
        <EnTeteCarte titre="Informations" />
        <div className="mb-4 max-w-sm">
          <p className="mb-1 text-sm font-medium text-encre">Adresse e-mail</p>
          <p className="rounded-lg border border-bordure bg-brume px-3 py-2 text-sm text-encre">{email ?? "—"}</p>
          <p className="mt-1 text-xs text-texte-secondaire">Adresse de connexion. Pour la changer, écrivez au support.</p>
        </div>
        <CompteForm nomInitial={profil?.nom ?? ""} telephoneInitial={profil?.telephone ?? ""} />
      </Carte>

      <Carte>
        <EnTeteCarte titre="Fuseau horaire" description="Utilisé pour l'agenda, les campagnes programmées, les rappels et les statistiques." />
        <FuseauForm fuseauInitial={fuseau} pays={(entreprise as { pays?: string | null } | null)?.pays ?? null} telephone={profil?.telephone ?? null} />
      </Carte>

      <Carte>
        <EnTeteCarte titre="Mot de passe" />
        <SecuriteForm />
      </Carte>
    </div>
  );
}
