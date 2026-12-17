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
import { ConnexionPublication, type CarteFournisseurVue, type ComptePublicationVue, type SelectionVue } from "./ConnexionPublication";
import { comptesProposesSansJeton, fournisseurDuCompte } from "@/lib/publication/comptes/comptes";
import { FOURNISSEURS_COMPTES, fournisseurComptes } from "@/lib/publication/comptes/fournisseurs";
import { limitesActuelles } from "@/lib/publication/comptes/limites";
import { lireReglagesPublication } from "@/lib/publication/modules";
import { urlsAvatars } from "@/lib/comptes/avatars-stockage";
import { FOURNISSEURS_PARCOURS } from "@/lib/auth/parcours-examen";

export default async function ParametresPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const meta = typeof params.meta === "string" ? params.meta : null;
  const pub = typeof params.pub === "string" ? params.pub : null;
  const reseauPub = typeof params.reseau === "string" ? params.reseau : null;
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
      .select("id, canal, nom, page_id, statut, repondre_commentaires, automatisation_id, meta_abonnement_erreur, avatar_chemin")
      .eq("gestionnaire_id", user.id)
      .in("canal", ["facebook", "instagram"])
      .neq("statut", "deconnecte")
      .order("page_id", { ascending: true })
      .order("canal", { ascending: true }),
    meta === "choisir" && attenteId ? pagesProposeesSansJeton(supabase, user.id, attenteId) : Promise.resolve(null),
    supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", user.id).maybeSingle(),
  ]);
  // Comptes de publication (module « publication » seulement). Jamais de jeton ici.
  const reglagesPublication = await lireReglagesPublication(supabase, user.id);
  let publication: { cartes: CarteFournisseurVue[]; comptes: ComptePublicationVue[]; selection: SelectionVue | null } | null = null;
  if (reglagesPublication.moduleActif) {
    const [{ data: lignes }, proposes] = await Promise.all([
      supabase
        .from("channel_accounts")
        .select("id, canal, nom, statut, infos_compte, jeton_expire_le, refresh_jeton_chiffre, refresh_expire_le, derniere_erreur, avatar_chemin")
        .eq("gestionnaire_id", user.id)
        .in("canal", ["linkedin", "tiktok", "youtube"])
        .neq("statut", "deconnecte")
        .order("created_at", { ascending: true }),
      pub === "choisir" && attenteId ? comptesProposesSansJeton(supabase, user.id, attenteId) : Promise.resolve(null),
    ]);
    const lignesPublication = (lignes ?? []) as { id: string; canal: "linkedin" | "tiktok" | "youtube"; nom: string | null; statut: string; infos_compte: Record<string, unknown>; jeton_expire_le: string | null; refresh_jeton_chiffre: string | null; refresh_expire_le: string | null; derniere_erreur: string | null; avatar_chemin: string | null }[];
    const avatarsPublication = await urlsAvatars(supabase, lignesPublication.map((c) => c.avatar_chemin));
    publication = {
      // Compte d'examen : seulement les fournisseurs du parcours.
      cartes: FOURNISSEURS_COMPTES.filter((f) => !user.parcoursExamen || FOURNISSEURS_PARCOURS[user.parcoursExamen].includes(f)).map((f) => ({ fournisseur: f, configure: fournisseurComptes(f).configure(), limites: limitesActuelles(f) })),
      comptes: lignesPublication.map((c) => ({
        id: c.id,
        fournisseur: fournisseurDuCompte(c),
        canal: c.canal,
        nom: c.nom,
        avatarUrl: c.avatar_chemin ? (avatarsPublication.get(c.avatar_chemin) ?? null) : null,
        statut: c.statut,
        // Seule la présence du jeton de renouvellement est lue, jamais sa valeur.
        echeance: c.refresh_jeton_chiffre ? c.refresh_expire_le : c.jeton_expire_le,
        erreur: c.derniere_erreur,
      })),
      selection: proposes && attenteId ? { attenteId, fournisseur: proposes.fournisseur, comptes: proposes.comptes } : null,
    };
  }

  const fuseau = estFuseau(parametres?.fuseau_horaire) ? parametres.fuseau_horaire : FUSEAU_PAR_DEFAUT;

  const avatarsMeta = await urlsAvatars(supabase, (comptesSociaux ?? []).map((c) => c.avatar_chemin));
  const comptesMeta: CompteSocialVue[] = (comptesSociaux ?? []).map((c) => ({
    id: c.id,
    canal: c.canal as CompteSocialVue["canal"],
    nom: c.nom,
    avatarUrl: c.avatar_chemin ? (avatarsMeta.get(c.avatar_chemin) ?? null) : null,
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

      {!user.parcoursExamen && (
      <>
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
      </>
      )}

      {publication && (
        <section id="publication">
          <h2 className="mb-1 text-lg font-medium text-encre">Comptes de publication</h2>
          <p className="mb-4 text-sm text-texte-secondaire">
            Les comptes sur lesquels AkilAI publie vos contenus programmés.{user.parcoursExamen ? "" : " Facebook et Instagram utilisent la connexion ci-dessus."}
          </p>
          <ConnexionPublication
            cartes={publication.cartes}
            comptes={publication.comptes}
            selection={publication.selection}
            notice={pub === "choisir" && !publication.selection ? "erreur" : pub}
            reseauNotice={reseauPub}
          />
        </section>
      )}

      <section>
        <h2 className="mb-4 text-lg font-medium text-encre">Sécurité</h2>
        <SecuriteForm />
      </section>
    </div>
  );
}
