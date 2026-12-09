import type { SupabaseClient } from "@supabase/supabase-js";
import { VERSION_GRAPH, type DiagnosticJeton } from "./meta-inscription";

// ============================================================================
// Obligations Meta à l'inscription d'un numéro en coexistence, exécutées
// pendant l'Embedded Signup avec le jeton business échangé (avant qu'il soit
// oublié, il n'est jamais stocké) :
//   1. POST /{waba_id}/subscribed_apps : abonne l'app AkilAI aux webhooks du
//      WABA du client. Les champs reçus sont ceux choisis dans le tableau de
//      bord de l'app (WhatsApp > Configuration), pas par WABA : seuls
//      smb_message_echoes, history, smb_app_state_sync et account_update y
//      sont cochés (pas « messages » : Twilio reste la source des entrants).
//      L'abonnement de Twilio sur le même WABA n'est pas modifié.
//   2. POST /{phone_number_id}/smb_app_data, sync_type = smb_app_state_sync
//      (contacts), puis sync_type = history (historique). Chaque appel n'est
//      possible qu'UNE fois, et doit être fait dans les 24 h suivant
//      l'inscription, sinon le client doit se déconnecter depuis son
//      application et refaire l'inscription.
// Chaque résultat (date, request_id ou erreur) est enregistré dans
// channel_accounts ; un appel déjà réussi n'est jamais refait. La date de
// connexion et le délai de 24 h sont posés à chaque connexion réussie par
// enregistrerNumeroVerifie (connexion.ts).
//
// Refus « (#10) Application does not have permission for this action » sur
// smb_app_data : relancer l'inscription n'y change rien (même app, mêmes
// permissions). La synchronisation est alors marquée « prise en charge par
// AkilAI » (synchro_prise_en_charge_le) : plus de bouton côté client, détail
// et diagnostic du jeton dans la fiche admin.
//
// Source : developers.facebook.com/documentation/business-messaging/whatsapp/
//   embedded-signup/onboarding-business-app-users (« Synchronizing WhatsApp
//   Business app data ») et embedded-signup/onboarding-customers-as-a-tech-provider
//   (« Subscribe to webhooks on the customer's WABA »).
// ============================================================================

const GRAPH = "https://graph.facebook.com";
export const DELAI_SYNCHRO_MS = 24 * 60 * 60 * 1000;

type RequeteGraph = (url: string, init?: RequestInit) => Promise<Response>;

export type LigneSynchro = {
  id: string;
  mode: string | null;
  waba_id: string | null;
  phone_number_id: string | null;
  meta_connecte_le: string | null;
  meta_synchro_limite_le: string | null;
  meta_abonnement_le: string | null;
  meta_abonnement_erreur: string | null;
  synchro_contacts_le: string | null;
  synchro_contacts_erreur: string | null;
  synchro_historique_le: string | null;
  synchro_historique_erreur: string | null;
  historique_statut: string | null;
  historique_progression: number | null;
  synchro_prise_en_charge_le: string | null;
};

export const COLONNES_SYNCHRO =
  "id, mode, waba_id, phone_number_id, meta_connecte_le, meta_synchro_limite_le, meta_abonnement_le, meta_abonnement_erreur, synchro_contacts_le, synchro_contacts_erreur, synchro_historique_le, synchro_historique_erreur, historique_statut, historique_progression, synchro_prise_en_charge_le";

// Code d'erreur Graph « permission manquante pour cette action ».
export const CODE_PERMISSION_META = 10;

export type DependancesSynchro = { requete?: RequeteGraph; maintenant?: () => Date };

// Message lisible (sans jeton ni donnée personnelle) à partir d'une erreur Graph.
async function erreurGraph(reponse: Response): Promise<{ erreur: string; code: number | null }> {
  const corps = (await reponse.json().catch(() => null)) as { error?: { message?: string; code?: number } } | null;
  const code = typeof corps?.error?.code === "number" ? corps.error.code : null;
  const message = (corps?.error?.message ?? "").slice(0, 200);
  return {
    erreur: `Meta a refusé la demande (HTTP ${reponse.status}${code ? `, code ${code}` : ""})${message ? ` : ${message}` : ""}`,
    code,
  };
}

// Appel Graph POST, avec une nouvelle tentative en cas d'erreur réseau ou 5xx.
async function appelGraph(
  requete: RequeteGraph,
  chemin: string,
  jeton: string,
  corps?: Record<string, string>
): Promise<{ ok: true; donnees: Record<string, unknown> } | { ok: false; erreur: string; code: number | null }> {
  let derniere = "Meta ne répond pas.";
  let code: number | null = null;
  for (let tentative = 1; tentative <= 2; tentative++) {
    try {
      const reponse = await requete(`${GRAPH}/${VERSION_GRAPH}/${chemin}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${jeton}`,
          ...(corps ? { "Content-Type": "application/json" } : {}),
        },
        body: corps ? JSON.stringify(corps) : undefined,
        cache: "no-store",
      });
      if (reponse.ok) {
        return { ok: true, donnees: ((await reponse.json().catch(() => ({}))) ?? {}) as Record<string, unknown> };
      }
      ({ erreur: derniere, code } = await erreurGraph(reponse));
      if (reponse.status < 500) break;
    } catch {
      derniere = "Meta ne répond pas.";
      code = null;
    }
  }
  return { ok: false, erreur: derniere, code };
}

export class ErreurSynchro extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErreurSynchro";
  }
}

async function lireLigne(supabase: SupabaseClient, channelId: string): Promise<LigneSynchro> {
  const { data, error } = await supabase.from("channel_accounts").select(COLONNES_SYNCHRO).eq("id", channelId).single();
  if (error || !data) throw new ErreurSynchro("Lecture du numéro connecté impossible.");
  return data as LigneSynchro;
}

async function ecrire(supabase: SupabaseClient, channelId: string, maj: Record<string, unknown>) {
  const { error } = await supabase.from("channel_accounts").update(maj).eq("id", channelId);
  if (error) throw new ErreurSynchro("Enregistrement du résultat de la synchronisation impossible.");
}

// Abonnement + synchronisation. Ne lève que si la base est inaccessible ;
// les refus de Meta sont enregistrés et renvoyés dans l'état.
export async function synchroniserCoexistence(
  jeton: string,
  channelId: string,
  supabase: SupabaseClient,
  deps: DependancesSynchro = {}
): Promise<EtatSynchro> {
  const requete = deps.requete ?? fetch;
  const maintenant = (deps.maintenant ?? (() => new Date()))();
  const ligne = await lireLigne(supabase, channelId);
  if (ligne.mode !== "coexistence") return etatSynchro(ligne, maintenant);

  // 1. Abonnement de l'app au WABA (sans risque à refaire).
  if (ligne.waba_id) {
    const r = await appelGraph(requete, `${ligne.waba_id}/subscribed_apps`, jeton);
    await ecrire(
      supabase,
      channelId,
      r.ok
        ? { meta_abonnement_le: maintenant.toISOString(), meta_abonnement_erreur: null }
        : { meta_abonnement_erreur: r.erreur }
    );
  }

  // 2. Synchronisations : une seule fois chacune, dans le délai.
  const limite = ligne.meta_synchro_limite_le ? new Date(ligne.meta_synchro_limite_le) : null;
  if (ligne.phone_number_id && (!limite || limite >= maintenant)) {
    if (!ligne.synchro_contacts_le) {
      const r = await appelGraph(requete, `${ligne.phone_number_id}/smb_app_data`, jeton, {
        messaging_product: "whatsapp",
        sync_type: "smb_app_state_sync",
      });
      await ecrire(
        supabase,
        channelId,
        r.ok
          ? {
              synchro_contacts_le: maintenant.toISOString(),
              synchro_contacts_requete: typeof r.donnees.request_id === "string" ? r.donnees.request_id : null,
              synchro_contacts_erreur: null,
            }
          : { synchro_contacts_erreur: r.erreur, ...priseEnCharge(r.code, ligne, maintenant) }
      );
    }
    if (!ligne.synchro_historique_le) {
      const r = await appelGraph(requete, `${ligne.phone_number_id}/smb_app_data`, jeton, {
        messaging_product: "whatsapp",
        sync_type: "history",
      });
      await ecrire(
        supabase,
        channelId,
        r.ok
          ? {
              synchro_historique_le: maintenant.toISOString(),
              synchro_historique_requete: typeof r.donnees.request_id === "string" ? r.donnees.request_id : null,
              synchro_historique_erreur: null,
              historique_statut: ligne.historique_statut ?? "en_attente",
            }
          : { synchro_historique_erreur: r.erreur, ...priseEnCharge(r.code, ligne, maintenant) }
      );
    }
  }

  const etat = etatSynchro(await lireLigne(supabase, channelId), maintenant);
  console.info("[meta-synchro] Résultat", { canal: channelId, etat: etat.etat });
  return etat;
}

// Refus de permission (code 10) : la synchronisation passe à AkilAI.
function priseEnCharge(code: number | null, ligne: LigneSynchro, maintenant: Date) {
  if (code !== CODE_PERMISSION_META || ligne.synchro_prise_en_charge_le) return {};
  return { synchro_prise_en_charge_le: maintenant.toISOString() };
}

// --- Diagnostic de l'inscription (backoffice) --------------------------------

// Lit les applications abonnées au WABA (dont Twilio, si son abonnement
// existe encore) avec le jeton de l'inscription, puis enregistre le
// diagnostic complet. Aucun secret : ni jeton, ni numéro, ni contenu.
export async function enregistrerDiagnostic(
  jeton: string,
  channelId: string,
  wabaId: string,
  diagnostic: DiagnosticJeton,
  supabase: SupabaseClient,
  deps: DependancesSynchro = {}
) {
  const requete = deps.requete ?? fetch;
  const maintenant = (deps.maintenant ?? (() => new Date()))();
  let applications: { id: string | null; nom: string | null }[] | string;
  try {
    const reponse = await requete(`${GRAPH}/${VERSION_GRAPH}/${encodeURIComponent(wabaId)}/subscribed_apps`, {
      headers: { Authorization: `Bearer ${jeton}` },
      cache: "no-store",
    });
    if (reponse.ok) {
      const corps = (await reponse.json().catch(() => null)) as { data?: unknown[] } | null;
      applications = (Array.isArray(corps?.data) ? corps.data : []).map((a) => {
        const app = (a as { whatsapp_business_api_data?: { id?: unknown; name?: unknown } })?.whatsapp_business_api_data;
        return {
          id: typeof app?.id === "string" ? app.id : null,
          nom: typeof app?.name === "string" ? app.name.slice(0, 100) : null,
        };
      });
    } else {
      applications = (await erreurGraph(reponse)).erreur;
    }
  } catch {
    applications = "Meta ne répond pas.";
  }
  const complet = { ...diagnostic, applications_abonnees: applications, le: maintenant.toISOString() };
  console.info("[meta-synchro] Diagnostic de l'inscription", { canal: channelId, ...complet });
  const { error } = await supabase.from("channel_accounts").update({ meta_diagnostic: complet }).eq("id", channelId);
  if (error) console.error("[meta-synchro] Diagnostic non enregistré", { canal: channelId, code: error.code });
}

// --- État affiché au client ---------------------------------------------------

export type EtatSynchro = {
  etat: "non_requise" | "ok" | "erreur" | "expiree" | "prise_en_charge";
  message: string | null;
  // Import encore en cours : la page se rafraîchit pour suivre l'avancement.
  suivi?: boolean;
};

export function etatSynchro(ligne: Partial<LigneSynchro>, maintenant = new Date()): EtatSynchro {
  if (ligne.mode !== "coexistence") return { etat: "non_requise", message: null };
  const complete = Boolean(ligne.meta_abonnement_le && ligne.synchro_contacts_le && ligne.synchro_historique_le);

  if (complete) {
    switch (ligne.historique_statut) {
      case "termine":
        return { etat: "ok", message: "Contacts et historique importés depuis WhatsApp Business." };
      case "refuse":
        return {
          etat: "ok",
          message: "Contacts importés. Vous avez choisi de ne pas partager l'historique de vos discussions.",
        };
      case "en_cours":
        return {
          etat: "ok",
          message: `Import de l'historique en cours (${ligne.historique_progression ?? 0} %). Gardez l'application WhatsApp Business ouverte.`,
          suivi: true,
        };
      default:
        return {
          etat: "ok",
          message: "Synchronisation lancée. Gardez l'application WhatsApp Business ouverte quelques minutes.",
          suivi: true,
        };
    }
  }

  // Refus de permission côté Meta : rien à refaire par le client.
  if (ligne.synchro_prise_en_charge_le && ligne.meta_abonnement_le) {
    return {
      etat: "prise_en_charge",
      message:
        "L'import de vos contacts et de votre historique WhatsApp Business est pris en charge par l'équipe AkilAI : rien à faire de votre côté. Votre assistant et vos messages fonctionnent normalement.",
    };
  }

  const limite = ligne.meta_synchro_limite_le ? new Date(ligne.meta_synchro_limite_le) : null;
  if (limite && limite < maintenant && !(ligne.synchro_contacts_le && ligne.synchro_historique_le)) {
    return {
      etat: "expiree",
      message:
        "Le délai de 24 h fixé par WhatsApp pour importer vos contacts et votre historique est dépassé. Dans l'application WhatsApp Business, ouvrez Paramètres > Compte > Plateforme Business et déconnectez le compte, puis reconnectez votre WhatsApp ici.",
    };
  }

  const erreur = ligne.meta_abonnement_erreur ?? ligne.synchro_contacts_erreur ?? ligne.synchro_historique_erreur;
  const delai = limite
    ? ` Vous pouvez réessayer jusqu'au ${limite.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Dakar" })} (heure de Dakar).`
    : "";
  return {
    etat: "erreur",
    message: `La synchronisation de vos messages WhatsApp Business n'a pas abouti${erreur ? ` (${erreur})` : ""}. Les messages tapés dans l'application n'apparaîtront pas dans AkilAI tant qu'elle n'est pas faite.${delai}`,
  };
}
