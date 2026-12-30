import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTeteCarte, EnTetePage } from "@/components/ui";
import { ResumeCanaux, type CanalResume } from "./ResumeCanaux";
import { WhatsappEmbeddedSignup, type ConnexionWhatsapp } from "./WhatsappEmbeddedSignup";
import { etatSynchro, type LigneSynchro } from "@/lib/whatsapp/meta-coexistence";
import { ConnexionMetaSocial, type CompteSocialVue } from "./ConnexionMetaSocial";
import { pagesProposeesSansJeton } from "@/lib/meta-social/connexion";
import { ConnexionPublication, type CarteFournisseurVue, type ComptePublicationVue, type SelectionVue } from "./ConnexionPublication";
import { comptesProposesSansJeton, fournisseurDuCompte, marquerComptesTiktokAutreApp } from "@/lib/publication/comptes/comptes";
import { FOURNISSEURS_COMPTES, fournisseurComptes } from "@/lib/publication/comptes/fournisseurs";
import { limitesActuelles } from "@/lib/publication/comptes/limites";
import { lireReglagesPublication } from "@/lib/publication/modules";
import { etatJetonClient } from "@/lib/whatsapp/jeton-compte";
import { urlsAvatars } from "@/lib/comptes/avatars-stockage";
import { FOURNISSEURS_PARCOURS } from "@/lib/auth/parcours-examen";
import { traduire } from "@/lib/i18n/langue";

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

  const [{ data: connexions }, { data: assistants }, { data: comptesSociaux }, pagesProposees] = await Promise.all([
    supabase
      .from("channel_accounts")
      .select(
        "id, numero_e164, statut, derniere_erreur, automatisation_id, mode, meta_synchro_limite_le, meta_abonnement_le, meta_abonnement_erreur, synchro_contacts_le, synchro_contacts_erreur, synchro_historique_le, synchro_historique_erreur, historique_statut, historique_progression, synchro_prise_en_charge_le, sender_a_reenregistrer, phone_number_id, avatar_chemin, jeton_chiffre, jeton_expire_le, jeton_invalide_le, numero_interne"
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
  ]);
  // Comptes de publication (module « publication » seulement). Jamais de jeton ici.
  const reglagesPublication = await lireReglagesPublication(supabase, user.id);
  let publication: { cartes: CarteFournisseurVue[]; comptes: ComptePublicationVue[]; selection: SelectionVue | null } | null = null;
  if (reglagesPublication.moduleActif) {
    // Compte TikTok connecté avec une autre application (sandbox) : à reconnecter.
    await marquerComptesTiktokAutreApp(supabase, user.id);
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
    profilModifiable: !!c.phone_number_id && c.statut !== "en_cours",
    // Seul l'état du jeton de gestion est calculé ici, jamais sa valeur.
    autorisationMeta: c.phone_number_id ? etatJetonClient(c) : null,
  }));
  // Photo du profil WhatsApp Business (copie réduite, URL signée 1 h).
  const avatarsWhatsapp = await urlsAvatars(supabase, (connexions ?? []).map((c) => c.avatar_chemin));

  // Vue d'ensemble : mêmes filtres que les sections (parcours d'examen, module).
  const resume: CanalResume[] = [
    ...(!user.parcoursExamen
      ? [
          { id: "whatsapp", libelle: "WhatsApp", canal: "whatsapp", ancre: "whatsapp", comptes: (connexions ?? []).map((c) => ({ nom: c.numero_e164, avatarUrl: c.avatar_chemin ? (avatarsWhatsapp.get(c.avatar_chemin) ?? null) : null, statut: c.statut })) },
          ...(["facebook", "instagram"] as const).map((canal) => ({
            id: canal,
            libelle: canal === "facebook" ? "Facebook" : "Instagram",
            canal,
            ancre: "facebook-instagram",
            comptes: comptesMeta.filter((c) => c.canal === canal).map((c) => ({ nom: c.nom, avatarUrl: c.avatarUrl, statut: c.statut })),
          })),
        ]
      : []),
    ...(publication?.cartes ?? []).map((carte) => ({
      id: carte.fournisseur,
      libelle: fournisseurComptes(carte.fournisseur).libelle,
      canal: carte.fournisseur.startsWith("linkedin") ? "linkedin" : carte.fournisseur,
      ancre: "publication",
      comptes: (publication?.comptes ?? []).filter((c) => c.fournisseur === carte.fournisseur).map((c) => ({ nom: c.nom, avatarUrl: c.avatarUrl, statut: c.statut })),
    })),
  ];

  const t = (texte: string) => traduire(user.langue, texte);
  return (
    <div className="space-y-6">
      <EnTetePage
        titre={t("Paramètres")}
        description={t("Canaux et réseaux : les comptes sur lesquels votre assistant répond et ceux où AkilAI publie vos contenus.")}
      />

      {resume.length > 0 && (
        <section aria-label={t("Vue d'ensemble des canaux")}>
          <h2 className="mb-3 font-display text-lg font-semibold text-encre">{t("Canaux et réseaux")}</h2>
          <ResumeCanaux canaux={resume} />
        </section>
      )}

      {!user.parcoursExamen && (
        <>
          <section id="whatsapp" className="scroll-mt-20 border-t border-bordure pt-6">
              <EnTeteCarte titre="WhatsApp" description={t("Votre numéro WhatsApp Business, relié à l'assistant qui répond à vos clients.")} />
              <WhatsappEmbeddedSignup connexions={connexionsWhatsapp} assistants={(assistants ?? []).map((a) => ({ id: a.id, nom: a.nom }))} />
          </section>

          <section id="facebook-instagram" className="scroll-mt-20 border-t border-bordure pt-6">
              <EnTeteCarte
                titre="Facebook & Instagram"
                description={t("Messages Messenger et Instagram Direct, commentaires de vos publications : tout arrive dans la boîte de réception.")}
              />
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
        <section id="publication" className="scroll-mt-20 border-t border-bordure pt-6">
            <EnTeteCarte
              titre={t("Comptes de publication")}
              description={`${t("Les comptes sur lesquels AkilAI publie vos contenus programmés : LinkedIn, TikTok et YouTube.")}${user.parcoursExamen ? "" : ` ${t("Facebook et Instagram utilisent la connexion ci-dessus.")}`}`}
            />
            <ConnexionPublication
              cartes={publication.cartes}
              comptes={publication.comptes}
              selection={publication.selection}
              notice={pub === "choisir" && !publication.selection ? "erreur" : pub}
              reseauNotice={reseauPub}
            />
        </section>
      )}

      <p className="text-sm text-texte-secondaire">
        {t("Votre nom, votre mot de passe et votre fuseau horaire se trouvent dans")}{" "}
        <a href="/dashboard/parametres/compte" className="font-medium text-bleu-texte hover:underline">
          {t("Mon compte")}
        </a>
        .
      </p>
    </div>
  );
}
