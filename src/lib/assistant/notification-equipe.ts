import { urlApplication } from "@/lib/url-application";
import type { SupabaseClient } from "@supabase/supabase-js";
import { COMPTE_PRINCIPAL } from "@/lib/whatsapp/twilio";
import { envoyerModeleTwilio, urlRappelStatut } from "@/lib/whatsapp/envoi";
import { lireModeleInterne, MODELE_ALERTE_ALLERGIE, MODELE_NOTIFICATION_EQUIPE, MODELE_NOUVELLE_COMMANDE, MODELE_PUBLICATION_A_CONFIRMER, nettoyerValeurVariable, variablesTwilio, type DefinitionModele } from "@/lib/whatsapp/modeles";
import { enregistrerCout } from "@/lib/whatsapp/couts";
import { normaliserTelephone } from "@/lib/crm/import";

// ============================================================================
// Notification de transfert à l'équipe sur WhatsApp.
//
// - Réglage par assistant (automatisations.notifier_transfert_whatsapp) et
//   liste de numéros de l'équipe (numeros_equipe_notification), chacun avec
//   l'accord de la personne (case cochée par le client, date gardée).
// - À chaque transfert (outil de transfert ou sujet sensible), un modèle
//   utilitaire part du numéro d'AkilAI (compte Twilio principal) vers
//   chaque numéro actif. Tant que ce modèle n'est pas approuvé par Meta,
//   seule la notification du dashboard fonctionne.
// - Coût inscrit au registre, au nom du client (nature notification_equipe).
// ============================================================================

export const LIBELLE_CANAL: Record<string, string> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram: "Instagram",
  facebook: "Facebook",
};

export class ErreurNotificationEquipe extends Error {
  constructor(message: string, public statut = 400) {
    super(message);
    this.name = "ErreurNotificationEquipe";
  }
}

// Adresse publique de l'application (APP_URL) : module commun.
export { urlApplication };

export function normaliserNumeroEquipe(valeur: unknown): string | null {
  return typeof valeur === "string" ? normaliserTelephone(valeur) : null;
}

type NumeroEquipe = { id: string; telephone: string };

export type DependancesNotificationEquipe = {
  envoyerModele?: typeof envoyerModeleTwilio;
  maintenant?: () => Date;
};

async function envoyerAuxNumeros(
  supabase: SupabaseClient,
  gestionnaireId: string,
  numeros: NumeroEquipe[],
  valeurs: Record<string, string>,
  colonneDate: "dernier_envoi_le" | "dernier_test_le",
  deps: DependancesNotificationEquipe,
  definition: DefinitionModele = MODELE_NOTIFICATION_EQUIPE
) {
  const { compte, modele } = await lireModeleInterne(supabase, definition);
  if (!compte?.numero_e164 || !modele || modele.statut !== "approuve" || !modele.twilio_content_sid) {
    return { envoyes: 0, raison: "modele_non_approuve" as const };
  }
  const envoyer = deps.envoyerModele ?? envoyerModeleTwilio;
  const date = (deps.maintenant ?? (() => new Date()))().toISOString();
  const variables = variablesTwilio(
    modele.corps,
    definition.nom === MODELE_NOTIFICATION_EQUIPE.nom
      ? {
          canal: nettoyerValeurVariable(valeurs.canal ?? "", 30),
          extrait: nettoyerValeurVariable(valeurs.extrait ?? "", 120) || "nouveau message",
          lien: valeurs.lien,
        }
      : Object.fromEntries(Object.entries(valeurs).map(([k, v]) => [k, k === "lien" ? v : nettoyerValeurVariable(v, 80) || "—"]))
  );

  let envoyes = 0;
  for (const numero of numeros) {
    if (numero.telephone === compte.numero_e164) continue;
    try {
      const resultat = await envoyer(COMPTE_PRINCIPAL, {
        from: compte.numero_e164,
        to: numero.telephone,
        contentSid: modele.twilio_content_sid,
        variables,
        statusCallback: urlRappelStatut(),
      });
      envoyes++;
      await supabase.from("numeros_equipe_notification").update({ [colonneDate]: date, derniere_erreur: null }).eq("id", numero.id);
      await enregistrerCout(supabase, {
        gestionnaireId,
        modeleId: modele.id,
        nature: "notification_equipe",
        categorie: "utilitaire",
        messageSid: resultat.sid,
        compte: COMPTE_PRINCIPAL,
        telephone: numero.telephone,
      });
    } catch (erreur) {
      const code = erreur && typeof erreur === "object" && "code" in erreur ? String((erreur as { code: unknown }).code) : "inconnue";
      console.error("[notification-equipe] Envoi impossible", { numero: numero.id, code });
      await supabase
        .from("numeros_equipe_notification")
        .update({ derniere_erreur: `Envoi refusé par WhatsApp (code ${code}).` })
        .eq("id", numero.id);
    }
  }
  return { envoyes, raison: null };
}

// Appelée après chaque transfert ; ne lève jamais (le transfert a déjà eu
// lieu et la notification du dashboard est créée).
export async function notifierEquipeWhatsApp(
  supabase: SupabaseClient,
  demande: {
    automatisation: { id: string; gestionnaire_id: string; notifier_transfert_whatsapp?: boolean | null };
    conversation: { id: string; canal: string };
    extrait: string | null;
  },
  deps: DependancesNotificationEquipe = {}
) {
  if (!demande.automatisation.notifier_transfert_whatsapp) return { envoyes: 0, raison: "desactive" as const };
  try {
    const { data } = await supabase
      .from("numeros_equipe_notification")
      .select("id, telephone")
      .eq("automatisation_id", demande.automatisation.id)
      .eq("gestionnaire_id", demande.automatisation.gestionnaire_id)
      .eq("actif", true);
    const numeros = (data ?? []) as NumeroEquipe[];
    if (numeros.length === 0) return { envoyes: 0, raison: "aucun_numero" as const };
    const resultat = await envoyerAuxNumeros(
      supabase,
      demande.automatisation.gestionnaire_id,
      numeros,
      {
        canal: LIBELLE_CANAL[demande.conversation.canal] ?? demande.conversation.canal,
        extrait: demande.extrait ?? "",
        lien: `${urlApplication()}/dashboard/messages?c=${demande.conversation.id}`,
      },
      "dernier_envoi_le",
      deps
    );
    if (resultat.raison) console.info("[notification-equipe] Modèle AkilAI pas encore approuvé : dashboard seulement", { conversation: demande.conversation.id });
    return resultat;
  } catch (erreur) {
    console.error("[notification-equipe] Notification impossible", { conversation: demande.conversation.id, erreur: (erreur as Error)?.name });
    return { envoyes: 0, raison: "erreur" as const };
  }
}

// Bouton « Envoyer un test » d'un numéro de l'équipe.
export async function envoyerTestEquipe(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; numeroId: unknown },
  deps: DependancesNotificationEquipe = {}
) {
  if (typeof demande.numeroId !== "string") throw new ErreurNotificationEquipe("Numéro invalide.");
  const { data } = await supabase
    .from("numeros_equipe_notification")
    .select("id, telephone")
    .eq("id", demande.numeroId)
    .eq("gestionnaire_id", demande.gestionnaireId)
    .maybeSingle();
  if (!data) throw new ErreurNotificationEquipe("Numéro introuvable.", 404);
  const resultat = await envoyerAuxNumeros(
    supabase,
    demande.gestionnaireId,
    [data as NumeroEquipe],
    { canal: "WhatsApp", extrait: "Ceci est un message de test d'AkilAI", lien: `${urlApplication()}/dashboard/messages` },
    "dernier_test_le",
    deps
  );
  if (resultat.raison === "modele_non_approuve") {
    throw new ErreurNotificationEquipe(
      "Le message de notification d'AkilAI attend encore l'approbation de Meta : pour l'instant, seule la notification du tableau de bord fonctionne.",
      409
    );
  }
  if (resultat.envoyes === 0) throw new ErreurNotificationEquipe("Le test n'a pas pu être envoyé. Vérifiez le numéro (format international).", 502);
}

// Publication TikTok à confirmer (module de publication) : prévient les
// numéros de l'équipe déjà configurés pour la notification de transfert
// (assistants dont la notification WhatsApp est activée), une fois par
// numéro. Ne lève jamais : la notification du dashboard est déjà créée.
// Numéros de l'équipe déjà configurés pour la notification de transfert
// (assistants dont la notification WhatsApp est activée), sans doublon.
async function numerosEquipeDuCompte(supabase: SupabaseClient, gestionnaireId: string): Promise<NumeroEquipe[] | null> {
  const { data: assistants } = await supabase
    .from("automatisations")
    .select("id")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("notifier_transfert_whatsapp", true);
  const ids = ((assistants ?? []) as { id: string }[]).map((a) => a.id);
  if (ids.length === 0) return null;
  const { data } = await supabase
    .from("numeros_equipe_notification")
    .select("id, telephone")
    .eq("gestionnaire_id", gestionnaireId)
    .in("automatisation_id", ids)
    .eq("actif", true);
  const vus = new Set<string>();
  return ((data ?? []) as NumeroEquipe[]).filter((n) => !vus.has(n.telephone) && vus.add(n.telephone));
}

// Publication TikTok à confirmer (module de publication) : prévient les
// numéros de l'équipe déjà configurés pour la notification de transfert
// (assistants dont la notification WhatsApp est activée), une fois par
// numéro. Ne lève jamais : la notification du dashboard est déjà créée.
export async function notifierEquipePublication(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; titre: string; reseau: string; lien: string },
  deps: DependancesNotificationEquipe = {}
) {
  try {
    const numeros = await numerosEquipeDuCompte(supabase, demande.gestionnaireId);
    if (!numeros) return { envoyes: 0, raison: "desactive" as const };
    if (numeros.length === 0) return { envoyes: 0, raison: "aucun_numero" as const };
    return await envoyerAuxNumeros(
      supabase,
      demande.gestionnaireId,
      numeros,
      { titre: `« ${demande.titre} »`, reseau: demande.reseau, lien: demande.lien },
      "dernier_envoi_le",
      deps,
      MODELE_PUBLICATION_A_CONFIRMER
    );
  } catch (erreur) {
    console.error("[notification-equipe] Notification de publication impossible", { erreur: (erreur as Error)?.name });
    return { envoyes: 0, raison: "erreur" as const };
  }
}

// Nouvelle commande (module Restaurant) : mêmes numéros que la notification
// de transfert. Ne lève jamais : la notification du dashboard est déjà créée.
// Allergie signalée après une commande (migration 059) : mêmes numéros que
// la nouvelle commande, modèle dédié.
export async function notifierEquipeAllergie(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; numero: string; restaurant: string; allergie: string; lien: string },
  deps: DependancesNotificationEquipe = {}
) {
  try {
    const numeros = await numerosEquipeDuCompte(supabase, demande.gestionnaireId);
    if (!numeros) return { envoyes: 0, raison: "desactive" as const };
    if (numeros.length === 0) return { envoyes: 0, raison: "aucun_numero" as const };
    return await envoyerAuxNumeros(
      supabase,
      demande.gestionnaireId,
      numeros,
      { numero: demande.numero, restaurant: demande.restaurant, allergie: demande.allergie, lien: demande.lien },
      "dernier_envoi_le",
      deps,
      MODELE_ALERTE_ALLERGIE
    );
  } catch (erreur) {
    console.error("[notification-equipe] Alerte allergie impossible", { erreur: (erreur as Error)?.name });
    return { envoyes: 0, raison: "erreur" as const };
  }
}

export async function notifierEquipeCommande(
  supabase: SupabaseClient,
  demande: { gestionnaireId: string; numero: string; restaurant: string; articles: string; total: string; lien: string },
  deps: DependancesNotificationEquipe = {}
) {
  try {
    const numeros = await numerosEquipeDuCompte(supabase, demande.gestionnaireId);
    if (!numeros) return { envoyes: 0, raison: "desactive" as const };
    if (numeros.length === 0) return { envoyes: 0, raison: "aucun_numero" as const };
    return await envoyerAuxNumeros(
      supabase,
      demande.gestionnaireId,
      numeros,
      { numero: demande.numero, restaurant: demande.restaurant, articles: demande.articles, total: demande.total, lien: demande.lien },
      "dernier_envoi_le",
      deps,
      MODELE_NOUVELLE_COMMANDE
    );
  } catch (erreur) {
    console.error("[notification-equipe] Notification de commande impossible", { erreur: (erreur as Error)?.name });
    return { envoyes: 0, raison: "erreur" as const };
  }
}
