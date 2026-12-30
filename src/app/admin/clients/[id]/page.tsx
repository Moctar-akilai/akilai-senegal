import Link from "next/link";
import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import type { StatutTicket, PrioriteTicket } from "@/lib/crm/statuts";
import { ClientTabs } from "./ClientTabs";
import { LimiteAssistantsForm } from "./LimiteAssistantsForm";
import { ChangerSecteurAdmin } from "./ChangerSecteurAdmin";
import { MetiersCompteAdmin } from "./MetiersCompteAdmin";
import { FormuleCompteAdmin } from "./FormuleCompteAdmin";
import { lireFormulesSupplementaires, lireOffres } from "@/lib/abonnements/offres";
import { libelleSecteurCompte } from "@/lib/entreprise/secteur";
import { MESSAGES_ALERTE } from "@/lib/whatsapp/surveillance";
import { MESSAGES_ALERTE_SOCIAL } from "@/lib/meta-social/surveillance";

const NB_MESSAGES_HISTORIQUE = 30;

function debutMoisISO() {
  const maintenant = new Date();
  return new Date(maintenant.getFullYear(), maintenant.getMonth(), 1).toISOString();
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatDateHeure(date: string) {
  return new Date(date).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function anciennete(dateCreation: string) {
  const jours = Math.floor((Date.now() - new Date(dateCreation).getTime()) / (24 * 60 * 60 * 1000));
  if (jours < 30) return `${jours} jour${jours > 1 ? "s" : ""}`;
  const mois = Math.floor(jours / 30);
  return `${mois} mois`;
}

export default async function AdminFicheClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = createServiceClient();

  const { data: profil } = await supabase
    .from("profils")
    .select("id, nom, telephone, created_at, notes, est_admin")
    .eq("id", id)
    .maybeSingle();

  if (!profil || profil.est_admin) notFound();

  const debutMois = debutMoisISO();

  const [
    { data: authUser },
    { data: parametresCompte },
    { data: automatisations },
    { data: tickets },
    { count: nbContacts },
    { count: nbMessagesCeMois },
    { count: nbTicketsOuverts },
    { data: historiqueBrut },
    { data: factures },
    { data: abonnement },
    { data: sousComptesTwilio },
    { data: connexionsWhatsapp },
    { data: comptesSociaux },
    { data: profilEntreprise },
  ] = await Promise.all([
    supabase.auth.admin.getUserById(id),
    supabase.from("parametres_compte").select("plan, devise_facturation, type_client_facturation, numero_tva, facturation_active, adresse_facturation, limite_assistants, modules_actifs").eq("gestionnaire_id", id).maybeSingle(),
    supabase.from("automatisations").select("id, nom, type, statut, description, metier_code").eq("gestionnaire_id", id),
    supabase
      .from("tickets")
      .select("id, titre, statut, priorite, created_at")
      .eq("gestionnaire_id", id)
      .order("created_at", { ascending: false }),
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("gestionnaire_id", id),
    supabase
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("gestionnaire_id", id)
      .gte("created_at", debutMois),
    supabase
      .from("tickets")
      .select("id", { count: "exact", head: true })
      .eq("gestionnaire_id", id)
      .in("statut", ["ouvert", "en_cours"]),
    supabase
      .from("messages")
      .select("id, direction, contenu, created_at, contacts(nom, telephone)")
      .eq("gestionnaire_id", id)
      .order("created_at", { ascending: false })
      .limit(NB_MESSAGES_HISTORIQUE),
    supabase
      .from("factures")
      .select("id, numero, montant, statut, date_emission")
      .eq("gestionnaire_id", id)
      .order("date_emission", { ascending: false }),
    supabase.from("abonnements").select("date_prochain_paiement").eq("gestionnaire_id", id).maybeSingle(),
    supabase.from("sous_comptes_twilio").select("account_sid, nom_convivial, waba_id").eq("gestionnaire_id", id).order("created_at", { ascending: true }),
    supabase
      .from("channel_accounts")
      .select(
        "id, numero_e164, statut, statut_fournisseur, etape, mode, twilio_sous_compte_sid, twilio_sender_sid, derniere_erreur, tentatives, updated_at, meta_connecte_le, meta_synchro_limite_le, meta_abonnement_le, meta_abonnement_erreur, synchro_contacts_le, synchro_contacts_requete, synchro_contacts_erreur, synchro_historique_le, synchro_historique_requete, synchro_historique_erreur, historique_statut, historique_progression, meta_deconnecte_le, sender_a_reenregistrer, synchro_prise_en_charge_le, meta_diagnostic, numero_interne, dernier_entrant_twilio_le, dernier_echo_meta_le, alerte_surveillance, alerte_surveillance_le",
      )
      .eq("gestionnaire_id", id)
      .eq("canal", "whatsapp")
      .order("created_at", { ascending: false }),
    // Facebook & Instagram : jamais jeton_chiffre ici.
    supabase
      .from("channel_accounts")
      .select(
        "id, canal, nom, page_id, ig_user_id, statut, repondre_commentaires, meta_connecte_le, jeton_invalide_le, meta_abonnement_le, meta_abonnement_erreur, derniere_verification_le, meta_diagnostic, dernier_entrant_social_le, alerte_surveillance, alerte_surveillance_le",
      )
      .eq("gestionnaire_id", id)
      .in("canal", ["facebook", "instagram"])
      .order("page_id", { ascending: true })
      .order("canal", { ascending: true }),
    supabase.from("profils_entreprise").select("secteur_code, secteur_libelle, metiers_supplementaires").eq("gestionnaire_id", id).maybeSingle(),
  ]);

  const email = authUser?.user?.email ?? "";
  const plan = parametresCompte?.plan ?? "Essentiel";
  const estActif = (automatisations ?? []).some((a) => a.statut === "actif");

  const historique = (historiqueBrut ?? []).map((m) => {
    const contact = Array.isArray(m.contacts) ? m.contacts[0] : m.contacts;
    return {
      id: m.id as string,
      direction: m.direction as "entrant" | "sortant",
      contenu: m.contenu as string | null,
      createdAt: m.created_at as string,
      contactNom: (contact?.nom as string | null) ?? null,
      contactTelephone: (contact?.telephone as string) ?? "",
    };
  });

  const facturesPayees = (factures ?? []).filter((f) => f.statut === "payee");
  const totalEncaisse = facturesPayees.reduce((total, f) => total + f.montant, 0);
  const dernierPaiement = facturesPayees[0]?.date_emission ?? null; // déjà trié date_emission desc

  const kpis = [
    { label: "Contacts (total)", valeur: nbContacts ?? 0 },
    { label: "Messages (ce mois)", valeur: nbMessagesCeMois ?? 0 },
    { label: "Tickets ouverts", valeur: nbTicketsOuverts ?? 0 },
    { label: "Ancienneté", valeur: anciennete(profil.created_at) },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/clients" className="text-sm text-texte-secondaire hover:text-encre">
          ← Clients
        </Link>
      </div>

      <div className="rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold text-encre">{profil.nom || "—"}</h1>
            <p className="text-sm text-texte-secondaire">
              {email || "—"}
              {profil.telephone && ` · ${profil.telephone}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-neutre-pastel px-2 py-0.5 text-xs font-medium text-neutre-pastel-texte">
              {plan}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                estActif ? "bg-succes-pastel text-succes-pastel-texte" : "bg-bordure text-texte-secondaire"
              }`}
            >
              {estActif ? "Actif" : "Inactif"}
            </span>
          </div>
        </div>
        <p className="mt-1 text-xs text-texte-secondaire">Client depuis le {formatDate(profil.created_at)}</p>
        <div className="mt-3 border-t border-bordure pt-3">
          <FormuleCompteAdmin gestionnaireId={id} plan={plan} devise={parametresCompte?.devise_facturation === "EUR" ? "EUR" : "XOF"} offres={await lireOffres(supabase)} supplementaires={(await lireFormulesSupplementaires(supabase, id)).map((f) => f.offre_code)}
            typeClient={(parametresCompte?.type_client_facturation as string | null) ?? null}
            numeroTva={(parametresCompte?.numero_tva as string | null) ?? null}
            facturationActive={!!parametresCompte?.facturation_active}
            adresseFacturation={(parametresCompte?.adresse_facturation as string | null) ?? null}
          />
        </div>
        <div className="mt-3 border-t border-bordure pt-3">
          <LimiteAssistantsForm gestionnaireId={id} limiteInitiale={parametresCompte?.limite_assistants ?? 1} />
        </div>
        <div className="mt-3 border-t border-bordure pt-3">
          <ChangerSecteurAdmin
            gestionnaireId={id}
            secteurActuel={(profilEntreprise?.secteur_code as string | null) ?? null}
            libelleActuel={libelleSecteurCompte({ code: (profilEntreprise?.secteur_code as string | null) ?? null, libelle: (profilEntreprise?.secteur_libelle as string | null) ?? null })}
            nbAssistants={(automatisations ?? []).length}
            modules={(parametresCompte?.modules_actifs as string[] | null) ?? []}
          />
          <div className="mt-3">
            <MetiersCompteAdmin
              gestionnaireId={id}
              principal={(profilEntreprise?.secteur_code as string | null) ?? null}
              supplementaires={(profilEntreprise?.metiers_supplementaires as string[] | null) ?? []}
              modules={(parametresCompte?.modules_actifs as string[] | null) ?? []}
              assistants={(automatisations ?? []).map((a) => ({ id: a.id, nom: a.nom, metier: (a.metier_code as string | null) ?? null, statut: a.statut }))}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] p-5">
            <p className="text-sm text-texte-secondaire">{kpi.label}</p>
            <p className="mt-2 font-display text-3xl font-semibold text-encre tabular-nums">{kpi.valeur}</p>
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] p-5">
        <h2 className="font-display text-lg font-semibold text-encre">WhatsApp (Twilio)</h2>
        {/* Un sous-compte par WABA (Twilio n'en accepte qu'un par sous-compte). */}
        {(sousComptesTwilio ?? []).length === 0 ? (
          <p className="mt-1 text-sm text-texte-secondaire">Sous-compte : aucun</p>
        ) : (
          <ul className="mt-1 space-y-0.5 text-sm text-texte-secondaire break-all">
            {(sousComptesTwilio ?? []).map((s) => (
              <li key={s.account_sid}>
                Sous-compte : <span className="font-mono text-encre">{s.account_sid}</span>
                {s.nom_convivial && ` · ${s.nom_convivial}`}
                {` · WABA ${s.waba_id ?? "non renseigné"}`}
              </li>
            ))}
          </ul>
        )}
        {(connexionsWhatsapp ?? []).length === 0 ? (
          <p className="mt-3 text-sm text-texte-secondaire">Aucun numéro WhatsApp connecté.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {(connexionsWhatsapp ?? []).map((c) => (
              <li
                key={c.id}
                className={`rounded-md border p-3 text-sm ${
                  c.alerte_surveillance ? "border-erreur-pastel-texte bg-erreur-pastel/40" : "border-bordure"
                }`}
              >
                {c.alerte_surveillance && (
                  <p className="mb-2 rounded bg-erreur-pastel px-2 py-1 text-xs font-medium text-erreur-pastel-texte">
                    ⚠ Alerte surveillance ({c.alerte_surveillance_le ? formatDateHeure(c.alerte_surveillance_le) : "—"}) :{" "}
                    {MESSAGES_ALERTE[c.alerte_surveillance] ?? c.alerte_surveillance}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-encre tabular-nums">{c.numero_e164}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      c.statut === "en_ligne"
                        ? "bg-succes-pastel text-succes-pastel-texte"
                        : c.statut === "erreur" || c.statut === "hors_ligne"
                          ? "bg-erreur-pastel text-erreur-pastel-texte"
                          : "bg-neutre-pastel text-neutre-pastel-texte"
                    }`}
                  >
                    {c.statut}
                    {c.statut_fournisseur && ` (${c.statut_fournisseur})`}
                  </span>
                </div>
                <dl className="mt-2 grid gap-1 text-xs text-texte-secondaire sm:grid-cols-2">
                  <div className="break-all">
                    <dt className="inline">Sender : </dt>
                    <dd className="inline font-mono">{c.twilio_sender_sid ?? "—"}</dd>
                  </div>
                  <div className="break-all">
                    <dt className="inline">Sous-compte : </dt>
                    <dd className="inline font-mono">{c.twilio_sous_compte_sid ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="inline">Mode : </dt>
                    <dd className="inline">
                      {c.mode}
                      {c.numero_interne ? " · numéro interne AkilAI (compte principal)" : ""}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline">Dernier entrant Twilio : </dt>
                    <dd className="inline">{c.dernier_entrant_twilio_le ? formatDateHeure(c.dernier_entrant_twilio_le) : "jamais"}</dd>
                  </div>
                  <div>
                    <dt className="inline">Dernier écho Meta : </dt>
                    <dd className="inline">{c.dernier_echo_meta_le ? formatDateHeure(c.dernier_echo_meta_le) : "jamais"}</dd>
                  </div>
                  <div>
                    <dt className="inline">Étape : </dt>
                    <dd className="inline">
                      {c.etape} · {c.tentatives} tentative(s) · maj {formatDate(c.updated_at)}
                    </dd>
                  </div>
                </dl>
                {c.derniere_erreur && (
                  <p className="mt-2 text-xs text-erreur-pastel-texte">Dernière erreur : {c.derniere_erreur}</p>
                )}
                {c.mode === "coexistence" && (
                  <dl className="mt-2 grid gap-1 border-t border-bordure pt-2 text-xs text-texte-secondaire sm:grid-cols-2">
                    <div>
                      <dt className="inline">Connexion Meta : </dt>
                      <dd className="inline">
                        {c.meta_connecte_le ? formatDate(c.meta_connecte_le) : "—"}
                        {c.meta_synchro_limite_le && ` · limite ${new Date(c.meta_synchro_limite_le).toLocaleString("fr-FR", { timeZone: "UTC" })} UTC`}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline">Abonnement WABA : </dt>
                      <dd className="inline">{c.meta_abonnement_le ? "fait" : c.meta_abonnement_erreur ?? "non fait"}</dd>
                    </div>
                    <div className="break-all">
                      <dt className="inline">Synchro contacts : </dt>
                      <dd className="inline">
                        {c.synchro_contacts_le
                          ? `lancée (${c.synchro_contacts_requete ?? "sans request_id"})`
                          : c.synchro_contacts_erreur ?? "non lancée"}
                      </dd>
                    </div>
                    <div className="break-all">
                      <dt className="inline">Synchro historique : </dt>
                      <dd className="inline">
                        {c.synchro_historique_le
                          ? `lancée (${c.synchro_historique_requete ?? "sans request_id"}) · ${c.historique_statut ?? "en_attente"}${c.historique_progression !== null ? ` ${c.historique_progression} %` : ""}`
                          : c.synchro_historique_erreur ?? "non lancée"}
                      </dd>
                    </div>
                    {c.meta_deconnecte_le && (
                      <div>
                        <dt className="inline">Déconnexion Meta : </dt>
                        <dd className="inline">
                          {formatDate(c.meta_deconnecte_le)}
                          {c.sender_a_reenregistrer ? " · Sender à réenregistrer à la reconnexion" : ""}
                        </dd>
                      </div>
                    )}
                    {c.synchro_prise_en_charge_le && (
                      <div className="sm:col-span-2 text-erreur-pastel-texte">
                        Synchro prise en charge par AkilAI depuis le {formatDate(c.synchro_prise_en_charge_le)} : Meta refuse
                        smb_app_data à l&apos;app AkilAI (code 10). Le client ne voit plus de bouton.
                      </div>
                    )}
                    {c.meta_diagnostic !== null && c.meta_diagnostic !== undefined && (
                      <details className="sm:col-span-2">
                        <summary className="cursor-pointer">Diagnostic de la dernière inscription (sans secret)</summary>
                        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bordure/40 p-2 font-mono text-[11px]">
                          {JSON.stringify(c.meta_diagnostic, null, 2)}
                        </pre>
                      </details>
                    )}
                  </dl>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] p-5">
        <h2 className="font-display text-lg font-semibold text-encre">Facebook & Instagram (app AkilAI Social)</h2>
        {(comptesSociaux ?? []).length === 0 ? (
          <p className="mt-3 text-sm text-texte-secondaire">Aucune Page ni compte Instagram connecté.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {(comptesSociaux ?? []).map((c) => {
              const enErreur = !!c.alerte_surveillance || (c.canal === "facebook" && !!c.meta_abonnement_erreur && c.statut === "en_ligne");
              const abonnement = (c.meta_diagnostic as { abonnement_page?: Record<string, unknown> } | null)?.abonnement_page;
              return (
                <li
                  key={c.id}
                  className={`rounded-md border p-3 text-sm ${enErreur ? "border-erreur-pastel-texte bg-erreur-pastel/40" : "border-bordure"}`}
                >
                  {c.alerte_surveillance && (
                    <p className="mb-2 rounded bg-erreur-pastel px-2 py-1 text-xs font-medium text-erreur-pastel-texte">
                      ⚠ Alerte surveillance ({c.alerte_surveillance_le ? formatDateHeure(c.alerte_surveillance_le) : "—"}) :{" "}
                      {MESSAGES_ALERTE_SOCIAL[c.alerte_surveillance] ?? c.alerte_surveillance}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-encre">
                      {c.canal === "facebook" ? "Page" : "Instagram"} {c.nom ?? "—"}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        c.statut === "en_ligne"
                          ? "bg-succes-pastel text-succes-pastel-texte"
                          : c.statut === "a_reconnecter"
                            ? "bg-erreur-pastel text-erreur-pastel-texte"
                            : "bg-neutre-pastel text-neutre-pastel-texte"
                      }`}
                    >
                      {c.statut}
                    </span>
                  </div>
                  <dl className="mt-2 grid gap-1 text-xs text-texte-secondaire sm:grid-cols-2">
                    <div className="break-all">
                      <dt className="inline">{c.canal === "facebook" ? "Page : " : "Compte IG : "}</dt>
                      <dd className="inline font-mono">{c.canal === "facebook" ? c.page_id : c.ig_user_id}</dd>
                    </div>
                    <div>
                      <dt className="inline">Connexion : </dt>
                      <dd className="inline">{c.meta_connecte_le ? formatDateHeure(c.meta_connecte_le) : "—"}</dd>
                    </div>
                    <div>
                      <dt className="inline">Dernier message privé reçu : </dt>
                      <dd className="inline">{c.dernier_entrant_social_le ? formatDateHeure(c.dernier_entrant_social_le) : "jamais (ou avant le suivi)"}</dd>
                    </div>
                    <div>
                      <dt className="inline">Réponse IA aux commentaires : </dt>
                      <dd className="inline">{c.repondre_commentaires ? "oui" : "non"}</dd>
                    </div>
                    {c.jeton_invalide_le && (
                      <div className="sm:col-span-2 text-erreur-pastel-texte">Jeton refusé par Meta le {formatDateHeure(c.jeton_invalide_le)}</div>
                    )}
                    {c.canal === "facebook" && (
                      <div className="sm:col-span-2 break-all">
                        <dt className="inline">Abonnement webhooks : </dt>
                        <dd className={`inline ${c.meta_abonnement_erreur ? "text-erreur-pastel-texte" : ""}`}>
                          {c.meta_abonnement_erreur ??
                            (c.meta_abonnement_le ? `complet (vérifié le ${formatDateHeure(c.meta_abonnement_le)})` : "pas encore vérifié")}
                          {Array.isArray(abonnement?.constates) && ` · champs constatés : ${(abonnement.constates as string[]).join(", ") || "aucun"}`}
                          {Array.isArray(abonnement?.apres_reabonnement) &&
                            ` · après réabonnement : ${(abonnement.apres_reabonnement as string[]).join(", ") || "aucun"}`}
                          {c.derniere_verification_le && ` · dernière vérification ${formatDateHeure(c.derniere_verification_le)}`}
                        </dd>
                      </div>
                    )}
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ClientTabs
        gestionnaireId={id}
        automatisations={(automatisations ?? []).map((a) => ({
          id: a.id,
          nom: a.nom,
          type: a.type,
          statut: a.statut as "actif" | "inactif" | "erreur",
          description: a.description,
        }))}
        tickets={(tickets ?? []).map((t) => ({
          id: t.id,
          titre: t.titre,
          statut: t.statut as StatutTicket,
          priorite: t.priorite as PrioriteTicket,
          createdAt: t.created_at,
        }))}
        historique={historique}
        notesInitiales={profil.notes ?? ""}
        paiements={{
          totalEncaisse,
          nbPaiements: facturesPayees.length,
          dernierPaiement,
          prochainPaiement: abonnement?.date_prochain_paiement ?? null,
          factures: (factures ?? []).map((f) => ({
            id: f.id,
            numero: f.numero,
            montant: f.montant,
            statut: f.statut as "en_attente" | "payee" | "en_retard",
            dateEmission: f.date_emission,
          })),
        }}
      />
    </div>
  );
}
