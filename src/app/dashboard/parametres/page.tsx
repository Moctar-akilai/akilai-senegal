import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { CompteForm } from "./CompteForm";
import { SecuriteForm } from "./SecuriteForm";
import { WhatsappEmbeddedSignup, type ConnexionWhatsapp } from "./WhatsappEmbeddedSignup";
import { etatSynchro, type LigneSynchro } from "@/lib/whatsapp/meta-coexistence";

export default async function ParametresPage() {
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: profil }, { data: connexions }, { data: assistants }] = await Promise.all([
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
  ]);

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

      <section>
        <h2 className="mb-4 text-lg font-medium text-encre">Sécurité</h2>
        <SecuriteForm />
      </section>
    </div>
  );
}
