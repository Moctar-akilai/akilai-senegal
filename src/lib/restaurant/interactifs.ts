import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { compteEmetteur, envoyerTexteLibreWhatsApp, type DependancesEnvoi } from "@/lib/whatsapp/envoi";
import { creerContenuBrut } from "@/lib/whatsapp/modeles";
import { couper } from "./menu-commun";

// ============================================================================
// Messages interactifs WhatsApp du module Restaurant (API Content de Twilio) :
// liste (catégories, plats) et boutons de réponse rapide (« Ajouter »,
// « Voir le panier », « Valider »). Ce sont des messages de session (fenêtre
// de 24 h) : aucune approbation Meta. Le texte du message est une variable
// ({{1}}) : un contenu est créé une fois par liste de choix et par compte
// Twilio, puis réutilisé (restaurant_contenus_interactifs).
// Messenger et Instagram : repli en texte (pas d'appel ici).
// ============================================================================

export type ElementListe = { id: string; titre: string; description?: string | null };
export type Interactif =
  | { type: "liste"; bouton: string; items: ElementListe[] }
  | { type: "boutons"; boutons: { id: string; titre: string }[] };

// Limites WhatsApp : liste 10 lignes (titre 24, description 72, bouton 20),
// 3 boutons de réponse rapide (titre 20).
export const LIMITES_INTERACTIF = { lignes: 10, titreLigne: 24, description: 72, bouton: 20, boutons: 3, titreBouton: 20, corps: 1024 };

export function definitionContenu(i: Interactif) {
  if (i.type === "liste") {
    return {
      "twilio/list-picker": {
        body: "{{1}}",
        button: couper(i.bouton, LIMITES_INTERACTIF.bouton),
        items: i.items.slice(0, LIMITES_INTERACTIF.lignes).map((x) => ({
          item: couper(x.titre, LIMITES_INTERACTIF.titreLigne),
          id: x.id.slice(0, 200),
          ...(x.description ? { description: couper(x.description, LIMITES_INTERACTIF.description) } : {}),
        })),
      },
    };
  }
  return {
    "twilio/quick-reply": {
      body: "{{1}}",
      actions: i.boutons.slice(0, LIMITES_INTERACTIF.boutons).map((b) => ({ title: couper(b.titre, LIMITES_INTERACTIF.titreBouton), id: b.id.slice(0, 200) })),
    },
  };
}

// Texte de repli (et contenu gardé dans la conversation) : le message suivi
// des choix numérotés.
export function texteAvecChoix(corps: string, i: Interactif) {
  if (i.type === "boutons") return corps;
  const lignes = i.items.slice(0, LIMITES_INTERACTIF.lignes).map((x, n) => `${n + 1}. ${x.titre}${x.description ? ` — ${x.description}` : ""}`);
  return `${corps}\n\n${lignes.join("\n")}`;
}

export type DependancesInteractif = DependancesEnvoi & { creerContenu?: typeof creerContenuBrut };

export async function envoyerInteractifWhatsApp(
  supabase: SupabaseClient,
  entree: { gestionnaireId: string; conversationId: string; from: string; to: string; corps: string; interactif: Interactif; metadonnees?: Record<string, unknown> },
  deps: DependancesInteractif = {}
) {
  const compte = await compteEmetteur(supabase, entree.from);
  const cle = compte.type === "principal" ? "principal" : compte.accountSid;
  const types = definitionContenu(entree.interactif);
  const empreinte = createHash("sha256").update(JSON.stringify(types)).digest("hex").slice(0, 40);
  const { data } = await supabase
    .from("restaurant_contenus_interactifs")
    .select("content_sid")
    .eq("compte_cle", cle)
    .eq("empreinte", empreinte)
    .maybeSingle();
  let contentSid = (data as { content_sid: string } | null)?.content_sid;
  if (!contentSid) {
    contentSid = await (deps.creerContenu ?? creerContenuBrut)(compte, {
      friendly_name: `akilai_resto_${empreinte.slice(0, 16)}`,
      language: "fr",
      variables: { "1": "Bonjour" },
      types,
    });
    await supabase.from("restaurant_contenus_interactifs").upsert(
      { gestionnaire_id: entree.gestionnaireId, compte_cle: cle, empreinte, content_sid: contentSid },
      { onConflict: "compte_cle,empreinte" }
    );
  }
  let corps = entree.corps.trim() || "Faites votre choix :";
  let metadonnees = entree.metadonnees ?? {};
  // Texte trop long pour un message interactif (récapitulatif détaillé) : il
  // part d'abord seul, puis la liste ou les boutons avec une phrase courte.
  if (corps.length > LIMITES_INTERACTIF.corps) {
    await envoyerTexteLibreWhatsApp(
      { supabase, compte, conversationId: entree.conversationId, from: entree.from, to: entree.to, corps, auteur: "ia", metadonnees: entree.metadonnees },
      deps
    );
    corps = entree.interactif.type === "liste" ? "Faites votre choix :" : "Que souhaitez-vous faire ?";
    metadonnees = {};
  }
  return envoyerTexteLibreWhatsApp(
    {
      supabase,
      compte,
      conversationId: entree.conversationId,
      from: entree.from,
      to: entree.to,
      corps: texteAvecChoix(corps, entree.interactif),
      auteur: "ia",
      contentSid,
      contentVariables: { "1": corps },
      metadonnees: { ...metadonnees, interactif: entree.interactif.type },
    },
    deps
  );
}
