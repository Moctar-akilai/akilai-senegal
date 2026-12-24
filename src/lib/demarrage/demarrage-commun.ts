import type { Module } from "@/lib/publication/modules";

// ============================================================================
// Démarrage guidé (« Démarrage x/5 ») : étapes cochées automatiquement à
// partir des vraies données du compte. Module sans dépendance serveur : le
// calcul est pur, les faits sont lus par demarrage.ts.
// ============================================================================

export type FaitsDemarrage = {
  // Fuseau du compte choisi ou confirmé (migration 067) : un nouveau compte
  // ne reste jamais sur Dakar par défaut sans l'avoir vu.
  fuseauConfirme: boolean;
  canalMessagesConnecte: boolean;
  consignesRenseignees: boolean;
  reponseIaRecue: boolean;
  reseauSocialConnecte: boolean;
  publicationProgrammee: boolean;
  // Premier assistant du compte (bouton « Configurer l'assistant »).
  assistantId: string | null;
};

export type EtapeDemarrage = {
  id: "fuseau" | "canal" | "assistant" | "test" | "reseau" | "publication";
  titre: string;
  aide: string;
  action: string;
  href: string;
  faite: boolean;
};

type Definition = Omit<EtapeDemarrage, "faite" | "href"> & {
  module?: Module;
  // Jamais proposée aux comptes de parcours d'examen (démos des examinateurs).
  horsParcoursExamen?: boolean;
  href: (f: FaitsDemarrage) => string;
  faite: (f: FaitsDemarrage) => boolean;
};

const ETAPES: Definition[] = [
  {
    id: "fuseau",
    horsParcoursExamen: true,
    titre: "Choisir votre fuseau horaire",
    aide: "Vérifiez le fuseau horaire de votre entreprise : il sert à l'agenda, aux campagnes, aux rappels et aux publications programmées.",
    action: "Choisir le fuseau",
    href: () => "/dashboard/parametres/compte",
    faite: (f) => f.fuseauConfirme,
  },
  {
    id: "canal",
    titre: "Connecter WhatsApp",
    aide: "Reliez votre numéro WhatsApp Business, ou une Page Facebook ou un compte Instagram, pour recevoir les messages de vos clients.",
    action: "Connecter un canal",
    href: () => "/dashboard/parametres#whatsapp",
    faite: (f) => f.canalMessagesConnecte,
  },
  {
    id: "assistant",
    titre: "Configurer l'assistant",
    aide: "Écrivez les consignes de votre assistant : vos produits ou services, vos horaires, votre façon de répondre.",
    action: "Écrire les consignes",
    href: (f) => (f.assistantId ? `/dashboard/assistants/${f.assistantId}` : "/dashboard/assistants"),
    faite: (f) => f.consignesRenseignees,
  },
  {
    id: "test",
    titre: "Tester l'assistant",
    aide: "Envoyez un message à votre numéro depuis un autre téléphone : la réponse de l'assistant apparaît dans la boîte de réception.",
    action: "Ouvrir la boîte de réception",
    href: () => "/dashboard/messages",
    faite: (f) => f.reponseIaRecue,
  },
  {
    id: "reseau",
    module: "publication",
    titre: "Connecter un réseau social",
    aide: "Reliez un compte LinkedIn, TikTok, YouTube, Facebook ou Instagram pour y publier depuis Akilai.",
    action: "Connecter un réseau",
    href: () => "/dashboard/parametres#publication",
    faite: (f) => f.reseauSocialConnecte,
  },
  {
    id: "publication",
    module: "publication",
    titre: "Programmer une première publication",
    aide: "Préparez un texte et une image, choisissez la date : Akilai publie pour vous.",
    action: "Créer une publication",
    href: () => "/dashboard/publication/nouvelle",
    faite: (f) => f.publicationProgrammee,
  },
];

// Options du compte : un compte de parcours d'examen ne voit jamais l'étape
// du fuseau horaire.
export type OptionsDemarrage = { parcoursExamen?: boolean };

// Étapes du compte (seulement celles des modules actifs), dans l'ordre.
export function etapesDemarrage(faits: FaitsDemarrage, modules: readonly string[], options: OptionsDemarrage = {}): EtapeDemarrage[] {
  return ETAPES.filter((e) => (!e.module || modules.includes(e.module)) && !(options.parcoursExamen && e.horsParcoursExamen)).map((e) => ({
    id: e.id,
    titre: e.titre,
    aide: e.aide,
    action: e.action,
    href: e.href(faits),
    faite: e.faite(faits),
  }));
}

export type EtatDemarrage = {
  etapes: EtapeDemarrage[];
  faites: number;
  total: number;
  termine: boolean;
  // Carte de l'Accueil : visible tant que le démarrage n'est ni masqué ni
  // terminé ET vu (la carte de félicitations s'affiche une fois terminé).
  carteVisible: boolean;
  // Compteur de la barre du haut : seulement tant qu'il reste des étapes.
  compteurVisible: boolean;
};

export function etatDemarrage(
  faits: FaitsDemarrage,
  modules: readonly string[],
  reglages: { masqueLe: string | null; termineVuLe: string | null },
  options: OptionsDemarrage = {}
): EtatDemarrage {
  const etapes = etapesDemarrage(faits, modules, options);
  const faites = etapes.filter((e) => e.faite).length;
  const termine = faites === etapes.length;
  const masque = !!reglages.masqueLe;
  return {
    etapes,
    faites,
    total: etapes.length,
    termine,
    carteVisible: !masque && !(termine && reglages.termineVuLe),
    compteurVisible: !masque && !termine,
  };
}
