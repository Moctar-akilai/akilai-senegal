import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { ReponseMode } from "@/lib/commandes/etape-adresse";
import type { PiecesRestaurant } from "./outils-restaurant";
import type { RaisonTransfert } from "./ia";

// ============================================================================
// Module métier branché sur l'assistant (Commerce) : ce qu'il ajoute au
// prompt, les réponses écrites par le serveur sans OpenAI, ses outils, ses
// garde-fous. Le Restaurant garde son propre branchement dans ia.ts.
// ============================================================================

export type ReponseMetier = { texte: string; transfert?: { raison: RaisonTransfert; resume: string | null } };

export type ExtensionMetier = {
  // Boutons, liste, carte, photo, commande et lien de paiement à envoyer.
  pieces: PiecesRestaurant;
  // Identité et ton (premières lignes du prompt), puis règles du métier.
  identite: (assistant: string, canal: string) => string[];
  regles: () => string[];
  phraseTransfert: string;
  // Panier non vide : pas d'outils de rendez-vous.
  commandeEnCours: () => boolean;
  // Réponse du serveur au dernier message ; null : l'IA répond.
  // classerMode : l'IA lit une réponse floue à « livraison ou retrait ? ».
  avantIA: (o?: { classerMode?: (question: string, message: string) => Promise<ReponseMode | null> }) => Promise<ReponseMetier | null>;
  outils: ChatCompletionTool[];
  executer: (nom: string, args: string) => Promise<string>;
  // Texte fixé par les outils de ce tour ; null : l'IA rédige.
  apresOutils: () => string | null;
  // Garde-fou sur le texte de l'IA. sources : textes sur lesquels elle peut
  // s'appuyer (prompt, résultats d'outils, messages déjà envoyés).
  verifier: (contenu: string, sources: string[], dejaRelance: boolean) => Promise<{ relance: string } | { texte: string } | null>;
  // Reprise de l'étape en cours après une réponse de l'IA.
  completer: (contenu: string) => string;
  // Étape posée dans ce tour, gardée au panier.
  enregistrer: () => Promise<void>;
};
