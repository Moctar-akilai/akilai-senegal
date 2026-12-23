import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarDays, Megaphone, MessagesSquare, Users } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { type StatutContact } from "@/lib/crm/statuts";
import { ContactInfoForm } from "./ContactInfoForm";
import { ResumeContact } from "./ResumeContact";
import { ConsentementForm } from "./ConsentementForm";
import { CoordonneesForm } from "./CoordonneesForm";
import { EtiquettesContact } from "./EtiquettesContact";
import { SupprimerContact } from "./SupprimerContact";
import { roleSensible } from "@/lib/auth/roles";
import { IconesCanaux } from "../IconesCanaux";
import { LIBELLE_CONSENTEMENT, LIBELLE_SOURCE, type Consentement, type SourceConsentement } from "@/lib/whatsapp/consentement-libelles";
import { dechiffrerCleApi } from "@/lib/integrations/chiffrement";
import { recupererPageNotion, mapperPageNotionEnContact, type ContactNotion } from "@/lib/integrations/notion";
import type { ConfigIntegration, CrmActif } from "@/lib/integrations/fournisseurs";
import { Carte, EnTeteCarte, Pastille } from "@/components/ui";
import { accordAffiche, CANAUX_CONTACT, LIBELLE_ACCORD, LIBELLE_CANAL_CONTACT, TON_ACCORD, type CanalContact } from "@/lib/crm/contacts-commun";
import { etiquettesDuCompte } from "@/lib/crm/contacts";
import { segmentsDuContact } from "@/lib/campagnes/segments";
import {
  LIBELLE_STATUT_CAMPAGNE,
  LIBELLE_STATUT_ENVOI,
  TON_STATUT_ENVOI,
  type StatutCampagne,
  type StatutEnvoiCampagne,
} from "@/lib/campagnes/campagnes-commun";
import { formaterDateHeure } from "@/lib/fuseau";
import { lireMemoire, type MemoireContact } from "@/lib/contacts/memoire-commun";
import { adresseComplete } from "@/lib/restaurant/commandes-commun";

// Fiche contact simplifiée pour un contact Notion : lecture seule, pas de
// section notes/statut modifiable (statut vient de Notion) ni d'historique
// WhatsApp/tickets (l'id est une page Notion, pas un contact_id de notre
// base — ces sections n'ont pas de sens ici).
async function FicheContactNotion({ gestionnaireId, pageId }: { gestionnaireId: string; pageId: string }) {
  const supabase = createServiceClient();

  const { data: integration } = await supabase
    .from("integrations")
    .select("cle_api_chiffree, config")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("fournisseur", "notion")
    .maybeSingle();

  const config = (integration?.config as ConfigIntegration | null) ?? null;
  if (!integration?.cle_api_chiffree || !config?.mapping?.nom || !config.mapping?.telephone) {
    notFound();
  }

  let contact: ContactNotion | null = null;
  let erreurLecture: string | null = null;
  try {
    const cleApi = dechiffrerCleApi(integration.cle_api_chiffree);
    const page = await recupererPageNotion(cleApi, pageId);
    contact = mapperPageNotionEnContact(page, config.mapping);
  } catch (erreur) {
    console.error("[crm/[id]] Échec de la lecture de la page Notion:", erreur);
    erreurLecture =
      erreur instanceof Error ? erreur.message : "La page a peut-être été supprimée ou déplacée.";
  }

  if (erreurLecture || !contact) {
    return (
      <div className="space-y-6">
        <div>
          <Link href="/dashboard/crm" className="text-sm text-texte-secondaire hover:text-encre">
            ← CRM
          </Link>
        </div>
        <div className="rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] p-8 text-center">
          <p className="text-sm font-medium text-encre">Impossible de lire ce contact Notion</p>
          <p className="mt-1 text-sm text-texte-secondaire">{erreurLecture}</p>
          <Link
            href="/dashboard/integrations"
            className="mt-4 inline-block rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol"
          >
            Aller à Intégrations
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/crm" className="text-sm text-texte-secondaire hover:text-encre">
          ← CRM
        </Link>
      </div>

      <div>
        <h1 className="font-display text-2xl font-semibold text-encre">
          {contact.nom || `Contact sans nom (${contact.telephone || contact.id})`}
        </h1>
        <p className="text-sm text-texte-secondaire">Lu en direct depuis Notion — lecture seule.</p>
      </div>

      <div className="max-w-md rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] p-5">
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="text-texte-secondaire">Nom</dt>
            <dd className="text-encre">{contact.nom || "—"}</dd>
          </div>
          <div>
            <dt className="text-texte-secondaire">Téléphone</dt>
            <dd className="text-encre">{contact.telephone || "—"}</dd>
          </div>
          <div>
            <dt className="text-texte-secondaire">Email</dt>
            <dd className="text-encre">{contact.email || "—"}</dd>
          </div>
          <div>
            <dt className="text-texte-secondaire">Statut (Notion)</dt>
            <dd>
              {contact.statut ? (
                <span className="inline-block rounded-full bg-neutre-pastel px-2 py-0.5 text-xs font-medium text-neutre-pastel-texte">
                  {contact.statut}
                </span>
              ) : (
                <span className="text-encre">—</span>
              )}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

const LIBELLE_STATUT_CONVERSATION: Record<string, string> = { ouvert: "Ouverte", en_attente: "En attente", resolu: "Traitée" };

function dateCourte(iso: string | null, fuseau: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric", timeZone: fuseau });
}

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Client service_role avec gestionnaire_id venant de la session.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const { data: parametresCompte } = await supabase
    .from("parametres_compte")
    .select("crm_actif, fuseau_horaire")
    .eq("gestionnaire_id", user.id)
    .maybeSingle();
  const crmActif = (parametresCompte?.crm_actif ?? "crm_akilai") as CrmActif;

  if (crmActif === "notion") {
    return <FicheContactNotion gestionnaireId={user.id} pageId={id} />;
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const fuseau = parametresCompte?.fuseau_horaire ?? "Africa/Dakar";

  const { data: contact } = await supabase
    .from("contacts")
    .select(
      "id, nom, telephone, email, statut, notes, consentement_marketing, consentement_le, consentement_source, consentement_preuve, canal_origine, importe, derniere_interaction, premiere_interaction, nom_utilisateur, identifiant_externe, etiquettes, memoire"
    )
    .eq("id", id)
    .eq("gestionnaire_id", user.id)
    .maybeSingle();

  if (!contact) notFound();
  const maintenant = new Date();

  const [{ data: exclusion }, { data: conversations }, { data: rendezVous }, { data: envois }, { data: historique }, segments, connues] = await Promise.all([
    contact.telephone
      ? supabase.from("exclusions_whatsapp").select("id, created_at").eq("gestionnaire_id", user.id).eq("telephone", contact.telephone).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("conversations")
      .select("id, canal, statut, ia_active, dernier_message_apercu, dernier_message_le, non_lus, etiquettes, publication_id")
      .eq("gestionnaire_id", user.id)
      .eq("contact_id", id)
      .order("dernier_message_le", { ascending: false, nullsFirst: false })
      .limit(20),
    supabase.from("rendez_vous").select("id, titre, debut, statut").eq("gestionnaire_id", user.id).eq("contact_id", id).order("debut", { ascending: false }).limit(20),
    supabase
      .from("envois_campagne")
      .select("id, statut, envoye_le, created_at, motif_exclusion, campagne:campagne_id(id, nom, statut)")
      .eq("gestionnaire_id", user.id)
      .eq("contact_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
    supabase.from("historique_consentement").select("id, ancien, nouveau, source, preuve, created_at").eq("gestionnaire_id", user.id).eq("contact_id", id).order("created_at", { ascending: false }).limit(20),
    segmentsDuContact(supabase, user.id, id, contact, maintenant),
    etiquettesDuCompte(supabase, user.id),
  ]);

  type Conversation = { id: string; canal: string; statut: string; ia_active: boolean; dernier_message_apercu: string | null; dernier_message_le: string | null; non_lus: number; etiquettes: string[] | null; publication_id: string | null };
  const listeConversations = (conversations ?? []) as Conversation[];
  const canaux = [...new Set(listeConversations.map((c) => c.canal).filter((c): c is CanalContact => (CANAUX_CONTACT as readonly string[]).includes(c)))];
  if (canaux.length === 0) canaux.push(((contact.canal_origine ?? "whatsapp") as CanalContact) in LIBELLE_CANAL_CONTACT ? ((contact.canal_origine ?? "whatsapp") as CanalContact) : "whatsapp");
  const etiquettesConversations = [...new Set(listeConversations.flatMap((c) => c.etiquettes ?? []))];
  const accord = accordAffiche(contact.consentement_marketing, !!exclusion);
  const identifiant = contact.nom_utilisateur ? `@${contact.nom_utilisateur}` : contact.telephone ? null : contact.identifiant_externe;

  const rdv = ((rendezVous ?? []) as { id: string; titre: string | null; debut: string; statut: string }[]);
  const rdvAVenir = rdv.filter((r) => r.statut !== "annule" && new Date(r.debut) >= maintenant).reverse();
  const rdvPasses = rdv.filter((r) => r.statut === "annule" || new Date(r.debut) < maintenant);

  const listeEnvois = ((envois ?? []) as unknown as {
    id: string;
    statut: StatutEnvoiCampagne;
    envoye_le: string | null;
    created_at: string;
    campagne: { id: string; nom: string; statut: StatutCampagne } | null;
  }[]).filter((e) => e.campagne);

  type Historique = { id: string; ancien: string | null; nouveau: string; source: string | null; preuve: string | null; created_at: string };
  const listeHistorique = (historique ?? []) as Historique[];

  return (
    <div className="space-y-6">
      <Link href="/dashboard/crm" className="inline-flex items-center gap-1 text-sm text-texte-secondaire hover:text-encre">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Contacts
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold text-encre">{contact.nom || "Contact sans nom"}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-texte-secondaire">
            <span className="tabular-nums">{contact.telephone ?? identifiant ?? "—"}</span>
            <IconesCanaux canaux={canaux} />
            <Pastille ton={TON_ACCORD[accord]} point>
              WhatsApp : {LIBELLE_ACCORD[accord]}
            </Pastille>
          </p>
        </div>
        {listeConversations[0] && (
          <Link
            href={`/dashboard/messages?c=${listeConversations[0].id}`}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-encre px-4 text-sm font-medium text-white hover:bg-encre-survol"
          >
            <MessagesSquare className="h-4 w-4" aria-hidden="true" />
            Ouvrir dans la boîte de réception
          </Link>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4">
          <Carte>
            <EnTeteCarte titre="Coordonnées" />
            <CoordonneesForm
              contactId={contact.id}
              nom={contact.nom}
              telephone={contact.telephone}
              email={contact.email}
              identifiant={identifiant}
              telephoneModifiable={(contact.canal_origine ?? "whatsapp") !== "whatsapp" || !contact.telephone}
            />
            <p className="mt-4 border-t border-bordure pt-3 text-xs text-texte-secondaire">
              Source : {contact.importe ? "Import" : LIBELLE_CANAL_CONTACT[(contact.canal_origine ?? "whatsapp") as CanalContact] ?? "WhatsApp"} · premier contact le{" "}
              {dateCourte(contact.premiere_interaction, fuseau)}
            </p>
          </Carte>

          <Carte>
            <ConsentementForm
              contactId={contact.id}
              consentement={(contact.consentement_marketing ?? "inconnu") as Consentement}
              date={contact.consentement_le}
              source={(contact.consentement_source as SourceConsentement | null) ?? null}
              preuve={contact.consentement_preuve}
              exclu={!!exclusion}
            />
            {listeHistorique.length > 0 && (
              <div className="mt-4 border-t border-bordure pt-3">
                <h3 className="mb-2 text-xs font-medium text-texte-secondaire">Historique de l&apos;accord</h3>
                <ol className="space-y-2">
                  {listeHistorique.map((h) => (
                    <li key={h.id} className="text-xs">
                      <span className="text-encre">
                        {h.ancien ? `${LIBELLE_CONSENTEMENT[h.ancien as Consentement] ?? h.ancien} → ` : ""}
                        {LIBELLE_CONSENTEMENT[h.nouveau as Consentement] ?? h.nouveau}
                      </span>
                      <span className="block text-texte-secondaire">
                        {formaterDateHeure(h.created_at, fuseau)}
                        {h.source ? ` · ${LIBELLE_SOURCE[h.source as SourceConsentement] ?? h.source}` : ""}
                        {h.preuve ? ` · ${h.preuve}` : ""}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Carte>

          <Carte>
            <EnTeteCarte titre="Étiquettes" />
            <EtiquettesContact contactId={contact.id} initiales={contact.etiquettes ?? []} deConversations={etiquettesConversations} connues={connues} />
          </Carte>

          <Carte>
            <EnTeteCarte titre="Statut et notes" />
            <ContactInfoForm contactId={contact.id} statutInitial={contact.statut as StatutContact} notesInitial={contact.notes ?? ""} />
            <MemoireAssistant contactId={contact.id} memoire={lireMemoire((contact as { memoire?: unknown }).memoire)} fuseau={fuseau} />
          </Carte>
        </div>

        <div className="space-y-4 lg:col-span-2">
          <Carte>
            <EnTeteCarte titre="Conversations" />
            {listeConversations.length === 0 ? (
              <p className="text-sm text-texte-secondaire">Aucune conversation pour l&apos;instant.</p>
            ) : (
              <ul className="divide-y divide-bordure">
                {listeConversations.map((c) => (
                  <li key={c.id}>
                    <Link href={`/dashboard/messages?c=${c.id}`} className="-mx-2 flex items-start gap-3 rounded-lg px-2 py-3 hover:bg-brume/60">
                      <IconesCanaux canaux={[((CANAUX_CONTACT as readonly string[]).includes(c.canal) ? c.canal : "whatsapp") as CanalContact]} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-encre">
                            {LIBELLE_CANAL_CONTACT[c.canal as CanalContact] ?? c.canal}
                            {c.publication_id ? " · commentaire" : ""}
                          </span>
                          <span className="shrink-0 text-xs text-texte-secondaire">{c.dernier_message_le ? formaterDateHeure(c.dernier_message_le, fuseau) : ""}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-sm text-texte-secondaire">{c.dernier_message_apercu ?? "—"}</span>
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          <Pastille ton={c.statut === "resolu" ? "succes" : "neutre"}>{LIBELLE_STATUT_CONVERSATION[c.statut] ?? c.statut}</Pastille>
                          {!c.ia_active && <Pastille ton="attention">IA en pause</Pastille>}
                          {c.non_lus > 0 && <Pastille ton="info">{c.non_lus} non lu{c.non_lus > 1 ? "s" : ""}</Pastille>}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Carte>

          <div className="grid gap-4 xl:grid-cols-2">
            <Carte>
              <EnTeteCarte titre="Rendez-vous" />
              {rdv.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-texte-secondaire">
                  <CalendarDays className="h-4 w-4" aria-hidden="true" />
                  Aucun rendez-vous.
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {[...rdvAVenir, ...rdvPasses].map((r) => (
                    <li key={r.id} className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate text-encre">{r.titre || "Rendez-vous"}</span>
                        <span className="text-xs text-texte-secondaire">{formaterDateHeure(r.debut, fuseau)}</span>
                      </span>
                      <Pastille ton={r.statut === "annule" ? "neutre" : new Date(r.debut) >= maintenant ? "info" : "succes"}>
                        {r.statut === "annule" ? "Annulé" : new Date(r.debut) >= maintenant ? "À venir" : "Passé"}
                      </Pastille>
                    </li>
                  ))}
                </ul>
              )}
            </Carte>

            <Carte>
              <EnTeteCarte titre="Campagnes reçues" />
              {listeEnvois.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-texte-secondaire">
                  <Megaphone className="h-4 w-4" aria-hidden="true" />
                  Aucune campagne reçue.
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {listeEnvois.map((e) => (
                    <li key={e.id} className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <Link href={`/dashboard/campagnes/${e.campagne!.id}`} className="block truncate text-encre hover:underline">
                          {e.campagne!.nom}
                        </Link>
                        <span className="text-xs text-texte-secondaire">
                          {dateCourte(e.envoye_le ?? e.created_at, fuseau)} · campagne {LIBELLE_STATUT_CAMPAGNE[e.campagne!.statut]?.toLowerCase()}
                        </span>
                      </span>
                      <Pastille ton={TON_STATUT_ENVOI[e.statut] ?? "neutre"}>{LIBELLE_STATUT_ENVOI[e.statut] ?? e.statut}</Pastille>
                    </li>
                  ))}
                </ul>
              )}
            </Carte>
          </div>

          <Carte>
            <EnTeteCarte titre="Segments" description="Mêmes règles que les campagnes : seuls les contacts ayant accepté vos messages les reçoivent." />
            {segments.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-texte-secondaire">
                <Users className="h-4 w-4" aria-hidden="true" />
                Ce contact ne fait partie d&apos;aucun segment.
              </p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {segments.map((s) => (
                  <li key={s.id}>
                    <Link href={`/dashboard/crm?segment=${s.id}`} className="inline-flex rounded-full border border-bordure bg-brume px-2.5 py-0.5 text-xs text-encre hover:border-bordure-forte">
                      {s.nom}
                      <span className="ml-1 text-texte-secondaire">· {s.type === "statique" ? "statique" : "dynamique"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Carte>
        </div>
      </div>

      {!user.parcoursExamen && roleSensible(user.utilisateurId, user.id, false) && <SupprimerContact contactId={contact.id} nom={contact.nom || "Contact sans nom"} />}
    </div>
  );
}

// Ce que l'assistant garde de ce contact (mémoire client, migration 057) :
// adresse habituelle, allergies et préférences dites par le client. Effacé
// quand le client écrit « oublie mes informations ».
function MemoireAssistant({ contactId, memoire, fuseau }: { contactId: string; memoire: MemoireContact; fuseau: string }) {
  const prefs = memoire.preferences ?? [];
  const allergies = prefs.filter((p) => p.type === "allergie");
  const autres = prefs.filter((p) => p.type !== "allergie");
  return (
    <div className="mt-4 space-y-3 border-t border-bordure pt-4 text-sm">
      <p className="font-medium text-encre">Retenu par l&apos;assistant</p>
      <ResumeContact contactId={contactId} initial={memoire.resume?.texte ?? ""} source={memoire.resume?.source ?? null} le={memoire.resume?.le || null} />
      {!memoire.adresse && prefs.length === 0 ? (
        <p className="text-texte-secondaire">
          Pas encore d&apos;adresse ni de préférence. L&apos;assistant garde la dernière adresse de livraison confirmée et les allergies ou préférences dites par le client.
          {memoire.oubli_le ? ` Le client a demandé l'effacement de ses informations le ${new Date(memoire.oubli_le).toLocaleDateString("fr-FR", { timeZone: fuseau })}.` : ""}
        </p>
      ) : (
        <dl className="space-y-2">
          {memoire.adresse && (
            <div>
              <dt className="text-texte-secondaire">Adresse habituelle</dt>
              <dd className="break-words text-encre">{adresseComplete(memoire.adresse)}</dd>
            </div>
          )}
          {allergies.length > 0 && (
            <div>
              <dt className="text-texte-secondaire">Allergies</dt>
              <dd className="flex flex-wrap gap-1.5 pt-0.5">
                {allergies.map((p) => (
                  <Pastille key={p.texte} ton="erreur">
                    {p.texte}
                  </Pastille>
                ))}
              </dd>
            </div>
          )}
          {autres.length > 0 && (
            <div>
              <dt className="text-texte-secondaire">Préférences</dt>
              <dd className="break-words text-encre">{autres.map((p) => p.texte).join(" · ")}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}
