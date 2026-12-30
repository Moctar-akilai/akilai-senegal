import { mesurer } from "@/lib/mesures/chrono";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { compteEmetteur, envoyerTexteLibreWhatsApp, type DependancesEnvoi } from "@/lib/whatsapp/envoi";
import { creerContenuBrut } from "@/lib/whatsapp/modeles";
import { couper } from "./prix-commun";
import { ECRAN_ACCUEIL_FLOW } from "@/lib/restaurant/flows/flow-commun";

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
export type CarteCarrousel = { titre: string; corps: string; image: string; boutons: { id: string; titre: string }[] };
export type Interactif =
  | { type: "liste"; bouton: string; items: ElementListe[] }
  | { type: "boutons"; boutons: { id: string; titre: string }[] }
  // R1-d : bouton de lien « Payer » (twilio/call-to-action, un seul bouton
  // URL : possible en session sans approbation d'après la doc Twilio).
  // chemin = fin variable de l'adresse fixe AkilAI /api/restaurant/payer/.
  | { type: "cta"; bouton: string; chemin: string; url: string }
  // R1-d : carrousel de la vente additionnelle (twilio/carousel) ; repli en
  // boutons si Twilio ou Meta le refusent en session.
  | { type: "carrousel"; cartes: CarteCarrousel[]; repli: Interactif }
  // Vente additionnelle avant le récapitulatif (29/12) : une carte
  // (twilio/card : photo, texte, boutons de réponse rapide, 3 au plus en
  // session sans approbation d'après la doc Twilio). image = URL signée de la
  // photo, dont la partie après chemin_image est une variable ({{2}}) pour
  // réutiliser le même contenu. Repli en boutons simples si refusé.
  | { type: "carte"; image: string; base_image: string; boutons: { id: string; titre: string }[]; repli: Interactif }
  // R1-d : menu WhatsApp (contenu whatsapp/flows, possible en session sans
  // approbation : flow_id et flow_token en variables d'après la doc Twilio).
  // jeton = flow_token neuf (restaurant_flow_sessions) ; repli en liste.
  | { type: "flow"; flowId: string; jeton: string; bouton: string; repli: Interactif };

// Limites WhatsApp : liste 10 lignes (titre 24, description 72, bouton 20),
// 3 boutons de réponse rapide (titre 20).
export const LIMITES_INTERACTIF = { lignes: 10, titreLigne: 24, description: 72, bouton: 20, boutons: 3, titreBouton: 20, corps: 1024 };

export function definitionContenu(i: Interactif): Record<string, unknown> {
  if (i.type === "cta") {
    return {
      "twilio/call-to-action": {
        body: "{{1}}",
        actions: [{ type: "URL", title: couper(i.bouton, LIMITES_INTERACTIF.titreBouton), url: `${i.url.slice(0, i.url.length - i.chemin.length)}{{2}}` }],
      },
    };
  }
  if (i.type === "flow") {
    return {
      "whatsapp/flows": {
        body: "{{1}}",
        button_text: couper(i.bouton, 20),
        flow_id: i.flowId,
        flow_token: "{{2}}",
        // Ouverture en « navigate » sur l'écran statique ACCUEIL : aucun
        // appel au point de terminaison avant le bouton « Voir le menu ».
        flow_first_page_id: ECRAN_ACCUEIL_FLOW,
        is_flow_first_page_endpoint: false,
      },
    };
  }
  if (i.type === "carte") {
    return {
      "twilio/card": {
        title: "{{1}}",
        media: [`${i.base_image}{{2}}`],
        actions: i.boutons.slice(0, LIMITES_INTERACTIF.boutons).map((b) => ({ type: "QUICK_REPLY", title: couper(b.titre, LIMITES_INTERACTIF.titreBouton), id: b.id.slice(0, 200) })),
      },
    };
  }
  if (i.type === "carrousel") {
    return {
      "twilio/carousel": {
        body: "{{1}}",
        cards: i.cartes.slice(0, 10).map((c) => ({
          title: couper(c.titre, 25),
          body: couper(c.corps, Math.max(10, 160 - Math.min(25, c.titre.length))),
          media: c.image,
          actions: c.boutons.slice(0, 2).map((b) => ({ type: "QUICK_REPLY", title: couper(b.titre, LIMITES_INTERACTIF.titreBouton), id: b.id.slice(0, 200) })),
        })),
      },
    };
  }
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

// Libellé du bouton de paiement : « Payer 21,70 € » (20 caractères au plus
// chez WhatsApp, sinon « Payer » seul).
export function libelleBoutonPayer(montant: string | null | undefined): string {
  const l = montant ? `Payer ${montant}` : "Payer";
  return l.length <= LIMITES_INTERACTIF.titreBouton ? l : "Payer";
}

// Texte gardé dans la conversation quand le message interactif est parti :
// le bouton de paiement y figure par son libellé, jamais par l'adresse brute
// (l'adresse ne sert qu'au texte de repli).
export function texteConserve(corps: string, i: Interactif): string {
  if (i.type === "cta") return `${corps}\n\n[${i.bouton}]`;
  // Boutons réellement envoyés (carte de la vente additionnelle, réponses
  // rapides) : gardés par leur libellé, pour que la boîte de réception montre
  // ce que le client a vu.
  const boutons = (b: { titre: string }[]) => b.slice(0, LIMITES_INTERACTIF.boutons).map((x) => `[${couper(x.titre, LIMITES_INTERACTIF.titreBouton)}]`).join(" ");
  if (i.type === "boutons" && i.boutons.length) return `${corps}\n\n${boutons(i.boutons)}`;
  if (i.type === "carte" && i.boutons.length) return `${corps}\n\n${boutons(i.boutons)}`;
  if (i.type === "carrousel") return `${corps}\n\n${i.cartes.map((c) => `${c.titre} ${boutons(c.boutons)}`).join("\n")}`;
  return texteAvecChoix(corps, i);
}

// Texte de repli (message sans bouton) : le message suivi des choix
// numérotés, ou de l'adresse du lien.
export function texteAvecChoix(corps: string, i: Interactif): string {
  if (i.type === "cta") return `${corps}\n\n${i.url}`;
  if (i.type === "carrousel" || i.type === "flow" || i.type === "carte") return texteAvecChoix(corps, i.repli);
  if (i.type === "boutons") return corps;
  const lignes = i.items.slice(0, LIMITES_INTERACTIF.lignes).map((x, n) => `${n + 1}. ${x.titre}${x.description ? ` — ${x.description}` : ""}`);
  return `${corps}\n\n${lignes.join("\n")}`;
}

export type DependancesInteractif = DependancesEnvoi & { creerContenu?: typeof creerContenuBrut };

export async function envoyerInteractifWhatsApp(
  supabase: SupabaseClient,
  entree: { gestionnaireId: string; conversationId: string; from: string; to: string; corps: string; interactif: Interactif; metadonnees?: Record<string, unknown> },
  deps: DependancesInteractif = {}
): Promise<unknown> {
  // Carrousel : la doc Twilio se contredit sur son usage en session (tableau
  // des approbations : « Approval required to reply to inbound messages » ;
  // page « session definitions » : « Can reply to inbound messages »). Essai,
  // puis repli en boutons simples en cas de refus.
  if (entree.interactif.type === "carrousel" || entree.interactif.type === "flow" || entree.interactif.type === "carte") {
    try {
      return await envoyerInteractifSimple(supabase, entree, deps);
    } catch (erreur) {
      console.warn(`[restaurant] ${entree.interactif.type === "flow" ? "Menu WhatsApp" : entree.interactif.type === "carte" ? "Carte" : "Carrousel"} refusé : repli`, { conversation: entree.conversationId, erreur: (erreur as Error)?.name });
      return envoyerInteractifSimple(supabase, { ...entree, interactif: entree.interactif.repli }, deps);
    }
  }
  return envoyerInteractifSimple(supabase, entree, deps);
}

async function envoyerInteractifSimple(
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
    contentSid = await mesurer("twilio:contenu", () => (deps.creerContenu ?? creerContenuBrut)(compte, {
      friendly_name: `akilai_resto_${empreinte.slice(0, 16)}`,
      language: "fr",
      variables: entree.interactif.type === "cta" || entree.interactif.type === "flow" || entree.interactif.type === "carte" ? { "1": "Bonjour", "2": "exemple" } : { "1": "Bonjour" },
      types,
    }));
    await supabase.from("restaurant_contenus_interactifs").upsert(
      { gestionnaire_id: entree.gestionnaireId, compte_cle: cle, empreinte, content_sid: contentSid },
      { onConflict: "compte_cle,empreinte" }
    );
  }
  if (entree.interactif.type === "flow") {
    // Identifiants techniques seulement (ni numéro, ni texte, ni jeton).
    console.info("[restaurant] Flow : message envoyé", {
      flow_id: entree.interactif.flowId,
      content_sid: contentSid,
      compte: cle,
      contenu_neuf: !data,
      premier_ecran: (types["whatsapp/flows"] as { flow_first_page_id?: string } | undefined)?.flow_first_page_id ?? null,
    });
  }
  let corps = entree.corps.trim() || "Faites votre choix :";
  let metadonnees = entree.metadonnees ?? {};
  // Texte trop long pour un message interactif (récapitulatif détaillé) : il
  // part d'abord seul, puis la liste ou les boutons avec une phrase courte.
  const limiteCorps = entree.interactif.type === "cta" ? 640 : entree.interactif.type === "carrousel" || entree.interactif.type === "carte" ? 1024 : LIMITES_INTERACTIF.corps;
  if (corps.length > limiteCorps) {
    await envoyerTexteLibreWhatsApp(
      { supabase, compte, conversationId: entree.conversationId, from: entree.from, to: entree.to, corps, auteur: "ia", metadonnees: entree.metadonnees },
      deps
    );
    corps = entree.interactif.type === "liste" ? "Faites votre choix :" : entree.interactif.type === "cta" ? "Pour régler ta commande :" : "Que souhaitez-vous faire ?";
    metadonnees = {};
  }
  return envoyerTexteLibreWhatsApp(
    {
      supabase,
      compte,
      conversationId: entree.conversationId,
      from: entree.from,
      to: entree.to,
      corps: texteConserve(corps, entree.interactif),
      auteur: "ia",
      contentSid,
      contentVariables:
        entree.interactif.type === "cta"
          ? { "1": corps, "2": entree.interactif.chemin }
          : entree.interactif.type === "flow"
            ? { "1": corps, "2": entree.interactif.jeton }
            : entree.interactif.type === "carte"
              ? { "1": corps, "2": entree.interactif.image.slice(entree.interactif.base_image.length) }
              : { "1": corps },
      metadonnees: { ...metadonnees, interactif: entree.interactif.type },
    },
    deps
  );
}


// R1-d : carte de localisation (twilio/location, message de session) pour
// faire confirmer l'adresse de livraison trouvée par le géocodage.
export async function envoyerLocalisationWhatsApp(
  supabase: SupabaseClient,
  entree: { gestionnaireId: string; conversationId: string; from: string; to: string; latitude: number; longitude: number; label: string; adresse: string },
  deps: DependancesInteractif = {}
) {
  const compte = await compteEmetteur(supabase, entree.from);
  const cle = compte.type === "principal" ? "principal" : compte.accountSid;
  const types = { "twilio/location": { latitude: Math.round(entree.latitude * 1e6) / 1e6, longitude: Math.round(entree.longitude * 1e6) / 1e6, label: couper(entree.adresse || entree.label, 100) } };
  const empreinte = createHash("sha256").update(JSON.stringify(types)).digest("hex").slice(0, 40);
  const { data } = await supabase.from("restaurant_contenus_interactifs").select("content_sid").eq("compte_cle", cle).eq("empreinte", empreinte).maybeSingle();
  let contentSid = (data as { content_sid: string } | null)?.content_sid;
  if (!contentSid) {
    contentSid = await mesurer("twilio:contenu", () => (deps.creerContenu ?? creerContenuBrut)(compte, { friendly_name: `akilai_resto_loc_${empreinte.slice(0, 12)}`, language: "fr", types }));
    await supabase.from("restaurant_contenus_interactifs").upsert({ gestionnaire_id: entree.gestionnaireId, compte_cle: cle, empreinte, content_sid: contentSid }, { onConflict: "compte_cle,empreinte" });
  }
  return envoyerTexteLibreWhatsApp(
    { supabase, compte, conversationId: entree.conversationId, from: entree.from, to: entree.to, corps: `${entree.label} : ${entree.adresse}`, auteur: "ia", contentSid, metadonnees: { localisation_livraison: true } },
    deps
  );
}
