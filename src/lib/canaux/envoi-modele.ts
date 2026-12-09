import type { SupabaseClient } from "@supabase/supabase-js";
import { apresReponseHumaine, conversationDuGestionnaire, ErreurReponse } from "./reponse-humaine";
import { envoyerModeleWhatsApp, type DependancesEnvoiModele } from "@/lib/whatsapp/envoi";
import {
  categorieEffective,
  compteTwilioDuNumero,
  COLONNES_COMPTE_NUMERO,
  COLONNES_MODELE,
  ErreurModele,
  nettoyerValeurVariable,
  remplirCorps,
  variablesDuCorps,
  variablesTwilio,
  type CompteNumero,
  type Modele,
} from "@/lib/whatsapp/modeles";
import { refusMarketing } from "@/lib/whatsapp/consentement";
import { enregistrerCout } from "@/lib/whatsapp/couts";
import { debiterCredits, estimerModeleVers, lierCoutAuDebit, rembourserCredits } from "@/lib/credits/credits";

// ============================================================================
// Envoi d'un modèle approuvé depuis la boîte de réception (fenêtre de 24 h
// fermée, ou à tout moment).
//
// - Conversation WhatsApp du gestionnaire de la session ;
// - modèle approuvé, du MÊME numéro que la conversation (un modèle est
//   approuvé pour le WABA de son numéro) ;
// - modèle marketing (catégorie retenue par Meta) : contact avec accord
//   « oui » et non exclu (STOP) ;
// - envoi par envoi.ts depuis le sous-compte du numéro, message enregistré
//   avec metadonnees.modele, coût inscrit au registre, puis même pause de
//   l'IA qu'une réponse humaine ;
// - crédits : débit avant l'envoi (refus propre en mode actif si le solde
//   est insuffisant), remboursé si Twilio refuse le message.
// ============================================================================

export type DemandeEnvoiModeleDashboard = {
  gestionnaireId: string;
  conversationId: string;
  modeleId: unknown;
  valeurs: unknown;
};

export async function envoyerModeleDepuisDashboard(
  supabase: SupabaseClient,
  demande: DemandeEnvoiModeleDashboard,
  deps: DependancesEnvoiModele = {}
) {
  if (typeof demande.modeleId !== "string") throw new ErreurReponse("Modèle invalide.");
  const conversation = await conversationDuGestionnaire(supabase, demande.gestionnaireId, demande.conversationId);
  if (conversation.canal !== "whatsapp") throw new ErreurReponse("Les modèles ne s'envoient que sur WhatsApp.", 409);
  if (!conversation.channel_account_id) {
    throw new ErreurReponse("Le numéro WhatsApp de cette conversation n'est plus connecté.", 409);
  }

  const [{ data: modeleBrut }, { data: compteBrut }, { data: contactBrut }] = await Promise.all([
    supabase
      .from("modeles_whatsapp")
      .select(COLONNES_MODELE)
      .eq("id", demande.modeleId)
      .eq("gestionnaire_id", demande.gestionnaireId)
      .maybeSingle(),
    supabase
      .from("channel_accounts")
      .select(`${COLONNES_COMPTE_NUMERO}, automatisation_id`)
      .eq("id", conversation.channel_account_id)
      .eq("gestionnaire_id", demande.gestionnaireId)
      .maybeSingle(),
    supabase
      .from("contacts")
      .select("telephone, consentement_marketing")
      .eq("id", conversation.contact_id)
      .eq("gestionnaire_id", demande.gestionnaireId)
      .maybeSingle(),
  ]);
  const modele = modeleBrut as Modele | null;
  const compte = compteBrut as (CompteNumero & { automatisation_id: string | null }) | null;
  const contact = contactBrut as { telephone: string | null; consentement_marketing: string | null } | null;

  if (!modele || modele.origine === "interne") throw new ErreurReponse("Modèle introuvable.", 404);
  if (modele.channel_account_id !== conversation.channel_account_id) {
    throw new ErreurReponse("Ce modèle appartient à un autre numéro WhatsApp.", 409);
  }
  if (modele.statut !== "approuve" || !modele.twilio_content_sid) {
    throw new ErreurReponse("Ce modèle n'est pas (ou plus) approuvé par Meta.", 409);
  }
  if (!compte?.numero_e164 || compte.statut === "deconnecte") {
    throw new ErreurReponse("Le numéro WhatsApp de cette conversation n'est plus connecté.", 409);
  }
  if (!contact?.telephone) throw new ErreurReponse("Numéro du client introuvable.", 409);

  const categorie = categorieEffective(modele);
  if (categorie === "marketing") {
    const refus = await refusMarketing(supabase, demande.gestionnaireId, contact);
    if (refus) throw new ErreurReponse(refus, 403);
  }

  // Valeurs des variables : toutes obligatoires, nettoyées (une ligne).
  const brutes = (demande.valeurs && typeof demande.valeurs === "object" ? demande.valeurs : {}) as Record<string, unknown>;
  const valeurs: Record<string, string> = {};
  for (const nom of variablesDuCorps(modele.corps)) {
    const valeur = nettoyerValeurVariable(brutes[nom]);
    if (!valeur) throw new ErreurReponse(`Remplissez la variable « ${nom} ».`);
    valeurs[nom] = valeur;
  }

  let compteTwilio;
  try {
    compteTwilio = compteTwilioDuNumero(compte);
  } catch (erreur) {
    if (erreur instanceof ErreurModele) throw new ErreurReponse(erreur.message, erreur.statut);
    throw erreur;
  }

  // Crédits : débit avant l'envoi (référence propre à cet envoi).
  const estimation = await estimerModeleVers(supabase, categorie, contact.telephone);
  const referenceId = crypto.randomUUID();
  const debit = await debiterCredits(supabase, {
    gestionnaireId: demande.gestionnaireId,
    montant: estimation.credits,
    motif: `Modèle « ${modele.nom} » envoyé depuis la boîte de réception`,
    module: "whatsapp_modele",
    action: "message_modele",
    referenceType: "modele_boite",
    referenceId,
  });
  if (!debit.autorise) throw new ErreurReponse(debit.message ?? "Solde de crédits insuffisant.", 402);

  const maintenant = deps.maintenant?.() ?? new Date();
  let resultat;
  try {
    resultat = await envoyerModeleWhatsApp(
      {
        supabase,
        compte: compteTwilio,
        conversationId: conversation.id,
        from: `whatsapp:${compte.numero_e164}`,
        to: `whatsapp:${contact.telephone}`,
        contentSid: modele.twilio_content_sid,
        variables: variablesTwilio(modele.corps, valeurs),
        contenu: remplirCorps(modele.corps, valeurs),
        auteur: "humain",
        metadonnees: { source: "dashboard", modele: { id: modele.id, nom: modele.nom, categorie } },
      },
      deps
    );
  } catch (erreur) {
    console.error("[envoi-modele] Envoi impossible", {
      conversation: conversation.id,
      modele: modele.id,
      erreur: erreur instanceof Error ? erreur.message.slice(0, 120) : "inconnue",
    });
    await rembourserCredits(supabase, {
      gestionnaireId: demande.gestionnaireId,
      referenceType: "modele_boite",
      referenceId,
      motif: "Envoi refusé : crédits rendus",
    }).catch(() => undefined);
    throw new ErreurReponse("Le modèle n'a pas pu être envoyé. Réessayez dans un instant.", 502);
  }

  const coutId = await enregistrerCout(supabase, {
    gestionnaireId: demande.gestionnaireId,
    messageId: resultat.messageId,
    modeleId: modele.id,
    nature: "modele",
    categorie,
    messageSid: resultat.messageSid,
    compte: compteTwilio,
    telephone: contact.telephone,
    estimation: { montant: estimation.cout || null, devise: estimation.devise },
  });
  await lierCoutAuDebit(supabase, debit.mouvementId, coutId);
  await apresReponseHumaine(supabase, demande.gestionnaireId, conversation, compte.automatisation_id, maintenant);
  return { messageId: resultat.messageId };
}
