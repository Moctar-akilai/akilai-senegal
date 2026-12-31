// Dernier tour du menu WhatsApp (Flow), commun à tous les métiers. Meta
// interdit les cycles entre écrans et n'accepte qu'un bouton par écran : au
// dernier tour, le lien « + Continuer… » ferme le menu (réponse « SUCCESS » du
// point de terminaison, panier déjà enregistré) et l'assistant renvoie aussitôt
// un menu neuf avec le même panier, autant de fois que le client le veut.
// Sans dépendance serveur.

// Réponse qui ferme le menu ; ses paramètres reviennent dans la conversation.
export const ECRAN_SUCCES = "SUCCESS";
export const fermerPourContinuer = (jeton: string) => ({ screen: ECRAN_SUCCES, data: { extension_message_response: { params: { flow_token: jeton, continuer: "1" } } } });

// Texte gardé dans la conversation à la place de « commande enregistrée ».
export const CONTENU_CONTINUER = "(panier gardé, suite des achats)";

// Le client vient de fermer le menu pour continuer (et non pour valider).
export const veutContinuer = (metadonnees: Record<string, unknown> | null | undefined): boolean => (metadonnees?.flow_reponse as { continuer?: unknown } | null | undefined)?.continuer === true;

// Phrase du haut de l'écran panier au dernier tour, juste au-dessus du lien :
// remplace « ✓ … ajouté » (le panier est affiché dessous), jamais un avis
// (article ajusté ou indisponible).
export function messageDernierTour(message: string | null | undefined, o: { vide: boolean; tutoiement: boolean; articles: string }): string {
  if (message && !message.startsWith("✓")) return message;
  if (o.vide) return o.tutoiement ? `Ton panier est vide, ajoute des ${o.articles} 👇` : `Votre panier est vide, ajoutez des ${o.articles} 👇`;
  return o.tutoiement ? `Tu peux valider maintenant ou ajouter d'autres ${o.articles} 👇` : `Vous pouvez valider maintenant ou ajouter d'autres ${o.articles} 👇`;
}
