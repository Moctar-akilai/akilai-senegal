import type { Module } from "@/lib/publication/modules";
import { pageAutorisee, type ParcoursExamen } from "@/lib/auth/parcours-examen";

// ============================================================================
// Menu du dashboard, organisé par rubriques (barre d'icônes) et sous-menus.
// Chaque rubrique pointe vers des pages existantes ; une rubrique rattachée
// à un module à la carte (migration 033) n'apparaît que si le module est
// actif pour le compte, et un compte d'examen ne voit que les pages de son
// parcours (parcours-examen.ts).
//
// Libellés et chemins utilisés par les examinateurs (Meta, TikTok, LinkedIn,
// Google) : « Boîte de réception », « Publications », « Paramètres » et
// « Intégrations » (Google Agenda) gardent leur nom et leur page.
// ============================================================================

// Lien d'un sous-menu. Un href avec paramètres (ex. ?vue=segments) n'est
// actif que si ces paramètres sont présents dans l'adresse courante.
export type LienNavigation = { href: string; label: string; icone: string; module?: Module };

export type RubriqueNavigation = {
  id: string;
  label: string;
  icone: string;
  module?: Module;
  // Sous-pages ; le premier lien est la page d'arrivée de la rubrique, sauf
  // si `arrivee` en désigne une autre (Paramètres : Canaux et réseaux).
  // `horsParcours` : jamais proposé à un compte d'examen.
  // `aussi` : autres chemins qui allument ce lien (onglets d'une même page).
  // `horsExamen` : jamais proposé aux comptes d'examen (ancien affichage).
  liens: { href: string; label: string; horsParcours?: boolean; horsExamen?: boolean; aussi?: string[] }[];
  arrivee?: string;
  // `ancienMenu` : "seulement" = rubrique gardée pour les comptes d'examen
  // (ancien affichage pendant les examens), "jamais" = leur est cachée.
  ancienMenu?: "seulement" | "jamais";
};

// Page ouverte par un clic sur la rubrique.
export function arriveeRubrique(r: Pick<RubriqueNavigation, "liens" | "arrivee">): string {
  return (r.arrivee && r.liens.some((l) => l.href === r.arrivee) ? r.arrivee : r.liens[0]?.href) ?? "/dashboard";
}

export const RUBRIQUES_DASHBOARD: RubriqueNavigation[] = [
  { id: "accueil", label: "Accueil", icone: "House", liens: [{ href: "/dashboard", label: "Accueil" }] },
  { id: "messages", label: "Boîte de réception", icone: "MessageCircle", liens: [{ href: "/dashboard/messages", label: "Boîte de réception" }] },
  // Demandes qualifiées enregistrées par l'assistant (migration 043).
  { id: "demandes", label: "Demandes", icone: "ClipboardList", liens: [{ href: "/dashboard/demandes", label: "Demandes" }] },
  {
    id: "contacts",
    label: "Contacts",
    icone: "Users",
    liens: [
      { href: "/dashboard/crm", label: "Fiches contacts" },
      { href: "/dashboard/campagnes?vue=segments", label: "Segments" },
    ],
  },
  {
    id: "publications",
    label: "Publications",
    icone: "SquarePen",
    module: "publication",
    liens: [
      { href: "/dashboard/publication", label: "Calendrier" },
      { href: "/dashboard/publication/medias", label: "Médiathèque" },
    ],
  },
  {
    id: "campagnes",
    label: "Campagnes",
    icone: "Megaphone",
    liens: [
      { href: "/dashboard/campagnes", label: "Vue d'ensemble" },
      { href: "/dashboard/campagnes?vue=programmees", label: "Programmées" },
      { href: "/dashboard/modeles", label: "Modèles WhatsApp" },
      { href: "/dashboard/campagnes?vue=rappels", label: "Rappels de RDV" },
    ],
  },
  // Assistants : une seule entrée, les sections sont des onglets dans la page
  // (assistants/layout.tsx). Les comptes d'examen gardent l'ancien sous-menu.
  {
    id: "assistant",
    label: "Assistants",
    icone: "Bot",
    ancienMenu: "jamais",
    liens: [
      {
        href: "/dashboard/assistants",
        label: "Assistants",
        aussi: ["/dashboard/programmation", "/dashboard/automatisations"],
      },
    ],
  },
  {
    id: "assistant",
    label: "Assistant IA",
    icone: "Bot",
    ancienMenu: "seulement",
    liens: [
      { href: "/dashboard/assistants", label: "Assistants" },
      { href: "/dashboard/assistants/connaissances", label: "Base de connaissances" },
      { href: "/dashboard/assistants/formulaire", label: "Formulaire de demande" },
      { href: "/dashboard/assistants/horaires", label: "Horaires", aussi: ["/dashboard/programmation"] },
      { href: "/dashboard/automatisations", label: "Automatisations" },
    ],
  },
  // Module Restaurant (migration 044) : aperçu (R1-c), menu, commandes (R1-b), réglages.
  {
    id: "restaurant",
    label: "Restaurant",
    icone: "UtensilsCrossed",
    module: "restaurant",
    liens: [
      { href: "/dashboard/restaurant", label: "Aperçu" },
      { href: "/dashboard/restaurant/menu", label: "Menu" },
      { href: "/dashboard/restaurant/commandes", label: "Commandes" },
      { href: "/dashboard/restaurant/fidelisation", label: "Fidélisation" },
      { href: "/dashboard/restaurant/reglages", label: "Réglages" },
    ],
  },
  // Module Commerce (migrations 083 et 085) : même ordre que le Restaurant,
  // les boutiques sont le premier onglet des Réglages.
  {
    id: "commerce",
    label: "Commerce",
    icone: "ShoppingBag",
    module: "commerce",
    liens: [
      { href: "/dashboard/commerce/catalogue", label: "Catalogue" },
      { href: "/dashboard/commerce/stock", label: "Stock" },
      { href: "/dashboard/commerce/commandes", label: "Commandes" },
      { href: "/dashboard/commerce/reglages", label: "Réglages" },
    ],
  },
  { id: "agenda", label: "Agenda", icone: "Calendar", liens: [{ href: "/dashboard/agenda", label: "Agenda" }] },
  { id: "statistiques", label: "Statistiques", icone: "ChartColumn", liens: [{ href: "/dashboard/statistiques", label: "Statistiques" }] },
  // Rubrique gardée au premier niveau : l'examen Google suit le chemin
  // « Intégrations → Google Agenda → Déconnecter ».
  { id: "integrations", label: "Intégrations", icone: "Plug", liens: [{ href: "/dashboard/integrations", label: "Intégrations" }] },
  {
    id: "parametres",
    label: "Paramètres",
    icone: "Settings",
    // Les retours OAuth, les notifications et les examinateurs (« Paramètres
    // → YouTube → Déconnecter ») arrivent sur /dashboard/parametres : la page
    // Canaux et réseaux reste la page d'arrivée de la rubrique.
    arrivee: "/dashboard/parametres",
    liens: [
      { href: "/dashboard/parametres/entreprise", label: "Profil de l'entreprise", horsParcours: true },
      { href: "/dashboard/parametres/compte", label: "Mon compte" },
      { href: "/dashboard/parametres", label: "Canaux et réseaux" },
      { href: "/dashboard/equipe", label: "Équipe" },
      { href: "/dashboard/parametres/abonnement", label: "Abonnement", horsParcours: true, horsExamen: true },
      { href: "/dashboard/credits", label: "Crédits et facturation", aussi: ["/dashboard/factures"] },
      { href: "/dashboard/parametres/notifications", label: "Notifications", horsParcours: true },
      { href: "/dashboard/tickets", label: "Support" },
    ],
  },
];

// Entrées de la barre du bas sur téléphone (les autres passent par « Plus »).
export const RUBRIQUES_BARRE_MOBILE = ["accueil", "messages", "publications", "agenda"];

function cheminDe(href: string) {
  return href.split("?")[0];
}

// Rubriques visibles pour le compte, avec seulement leurs liens autorisés.
// `ancienMenu` : compte d'examen (getGestionnaireActuel().compteExamen).
export function rubriquesVisibles(
  modules: readonly string[],
  parcours: ParcoursExamen | null = null,
  ancienMenu = false
): RubriqueNavigation[] {
  return RUBRIQUES_DASHBOARD.filter((r) => !r.module || modules.includes(r.module))
    .filter((r) => (ancienMenu ? r.ancienMenu !== "jamais" : r.ancienMenu !== "seulement"))
    .map((r) => ({ ...r, liens: r.liens.filter((l) => (!ancienMenu || !l.horsExamen) && (!parcours || (!l.horsParcours && pageAutorisee(parcours, cheminDe(l.href))))) }))
    .filter((r) => r.liens.length > 0);
}

// Liste à plat des pages accessibles depuis le menu (une entrée par lien).
export function liensVisibles(modules: readonly string[], parcours: ParcoursExamen | null = null, ancienMenu = false): LienNavigation[] {
  return rubriquesVisibles(modules, parcours, ancienMenu).flatMap((r) =>
    r.liens.map((l) => ({ href: l.href, label: l.label, icone: r.icone, module: r.module }))
  );
}

// Lien actif d'une liste à plat : le plus long préfixe correspondant
// (« Médiathèque » ne doit pas allumer aussi « Publications »).
export function lienActif(liens: { href: string }[], pathname: string): string | null {
  const candidats = liens.filter((l) => {
    const chemin = cheminDe(l.href);
    return chemin === "/dashboard" ? pathname === chemin : pathname === chemin || pathname.startsWith(`${chemin}/`);
  });
  return candidats.sort((a, b) => cheminDe(b.href).length - cheminDe(a.href).length)[0]?.href ?? null;
}

// Rubrique et lien actifs, en tenant compte des paramètres d'adresse
// (/dashboard/campagnes?vue=segments appartient à Contacts, pas à Campagnes).
export function navigationActive(
  rubriques: RubriqueNavigation[],
  pathname: string,
  params: URLSearchParams | null
): { rubrique: RubriqueNavigation | null; href: string | null } {
  let meilleur: { rubrique: RubriqueNavigation; href: string; score: number } | null = null;
  for (const rubrique of rubriques) {
    for (const lien of rubrique.liens) {
      const [chemin, requete] = lien.href.split("?");
      const cheminOk =
        (chemin === "/dashboard" ? pathname === chemin : pathname === chemin || pathname.startsWith(`${chemin}/`)) ||
        (lien.aussi ?? []).some((a) => pathname === a || pathname.startsWith(`${a}/`));
      if (!cheminOk) continue;
      const attendus = new URLSearchParams(requete ?? "");
      let ok = true;
      attendus.forEach((valeur, cle) => {
        if (params?.get(cle) !== valeur) ok = false;
      });
      if (!ok) continue;
      // Les paramètres correspondants comptent plus que la longueur du chemin.
      const score = [...attendus.keys()].length * 1000 + chemin.length;
      if (!meilleur || score > meilleur.score) meilleur = { rubrique, href: lien.href, score };
    }
  }
  return { rubrique: meilleur?.rubrique ?? null, href: meilleur?.href ?? null };
}

// Cookie du choix « menu déplié » (ordinateur), lu par le layout du dashboard.
export const COOKIE_MENU_DEPLIE = "menu_deplie";
