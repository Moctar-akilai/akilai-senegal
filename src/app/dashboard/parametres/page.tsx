import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { CompteForm } from "./CompteForm";
import { SecuriteForm } from "./SecuriteForm";
import { WhatsappEmbeddedSignup, type ConnexionWhatsapp } from "./WhatsappEmbeddedSignup";
import { etatSynchro, type LigneSynchro } from "@/lib/whatsapp/meta-coexistence";
import { ConnexionMetaSocial, type CompteSocialVue } from "./ConnexionMetaSocial";
import { pagesProposeesSansJeton } from "@/lib/meta-social/connexion";
import { FuseauForm } from "./FuseauForm";
import { estFuseau, FUSEAU_PAR_DEFAUT } from "@/lib/fuseau";

export default async function ParametresPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const meta = typeof params.meta === "string" ? params.meta : null;
  const attenteId = typeof params.s === "string" && /^[0-9a-f-]{36}$/.test(params.s) ? params.s : null;
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: profil }, { data: connexions }, { data: assistants }, { data: comptesSociaux }, pagesProposees, { data: parametres }] = await Promise.all([
    supabase.from("profils").select("nom, telephone").eq("id", user.id).single(),
    supabase
      .from("channel_accounts")
      .select(
        "id, numero_e164, statut, derniere_erreur, automatisation_id, mode, meta_synchro_limite_le, meta_abonnement_le, meta_abonnement_erreur, synchro_contacts_le, synchro_contacts_erreur, synchro_historique_le, synchro_historique_erreur, historique_statut, historique_progression, synchro_prise_en_charge_le, sender_a_reenregistrer"
      )
      .eq("gestionnaire_id", user.id)
      .eq("canal", "whatsapp")
      .eq("numero_interne", false)
      .neq("statut", "deconnecte")
      .order("created_at", { ascending: true }),
    supabase
      .from("automatisations")
      .select("id, nom")
      .eq("gestionnaire_id", user.id)
      .order("created_at", { ascending: true }),
    // Jamais jeton_chiffre ici.
    supabase
      .from("channel_accounts")
      .select("id, canal, nom, page_id, statut, repondre_commentaires, automatisation_id, meta_abonnement_erreur")
      .eq("gestionnaire_id", user.id)
      .in("canal", ["facebook", "instagram"])
      .neq("statut", "deconnecte")
      .order("page_id", { ascending: true })
      .order("canal", { ascending: true }),
    meta === "choisir" && attenteId ? pagesProposeesSansJeton(supabase, user.id, attenteId) : Promise.resolve(null),
    supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", user.id).maybeSingle(),
  ]);
  const fuseau = estFuseau(parametres?.fuseau_horaire) ? parametres.fuseau_horaire : FUSEAU_PAR_DEFAUT;

  const comptesMeta: CompteSocialVue[] = (comptesSociaux ?? []).map((c) => ({
    id: c.id,
    canal: c.canal as CompteSocialVue["canal"],
    nom: c.nom,
    pageId: c.page_id,
    statut: c.statut,
    repondreCommentaires: c.repondre_commentaires,
    automatisationId: c.automatisation_id,
    erreurAbonnement: c.canal === "facebook" ? c.meta_abonnement_erreur : null,
  }));

  const connexionsWhatsapp: ConnexionWhatsapp[] = (connexions ?? []).map((c) => ({
    id: c.id,
    numero: c.numero_e164,
    statut: c.statut as ConnexionWhatsapp["statut"],
    derniereErreur: c.derniere_erreur,
    automatisationId: c.automatisation_id,
    mode: (c.mode as ConnexionWhatsapp["mode"]) ?? null,
    synchro: etatSynchro(c as Partial<LigneSynchro>),
    aReconnecter: c.sender_a_reenregistrer === true && c.statut === "hors_ligne",
  }));

  return (
    <div className="space-y-10">
      <h1 className="font-display text-2xl font-semibold text-encre">Paramètres</h1>

      <section>
        <h2 className="mb-4 text-lg font-medium text-encre">Mon compte</h2>
        <CompteForm nomInitial={profil?.nom ?? ""} telephoneInitial={profil?.telephone ?? ""} />
        <div className="mt-4">
          <FuseauForm fuseauInitial={fuseau} />
        </div>
      </section>

      <section id="whatsapp">
        <h2 className="mb-1 text-lg font-medium text-encre">WhatsApp</h2>
        <p className="mb-4 text-sm text-texte-secondaire">
          Votre numéro WhatsApp Business, relié à l&apos;assistant qui répond à vos clients.
        </p>
        <WhatsappEmbeddedSignup
          connexions={connexionsWhatsapp}
          assistants={(assistants ?? []).map((a) => ({ id: a.id, nom: a.nom }))}
        />
      </section>

      <section id="facebook-instagram">
        <h2 className="mb-1 text-lg font-medium text-encre">Facebook & Instagram</h2>
        <p className="mb-4 text-sm text-texte-secondaire">
          Messages Messenger et Instagram Direct, commentaires de vos publications : tout arrive dans la boîte de réception.
        </p>
        <ConnexionMetaSocial
          comptes={comptesMeta}
          assistants={(assistants ?? []).map((a) => ({ id: a.id, nom: a.nom }))}
          selection={attenteId && pagesProposees ? { attenteId, pages: pagesProposees } : null}
          notice={meta === "choisir" && !pagesProposees ? "erreur" : meta}
        />
      </section>

      <section>
        <h2 className="mb-4 text-lg font-medium text-encre">Sécurité</h2>
        <SecuriteForm />
      </section>
    </div>
  );
}
