import { FournisseurAncienMenu } from "./cadre/useNavigation";
import { texteBandeau, type Restriction } from "@/lib/abonnements/factures-commun";
import Link from "next/link";
import { cookies } from "next/headers";
import { Search } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { NotificationBell } from "./NotificationBell";
import { Logo, ZoneNotifications } from "@/components/ui";
import { BarreLaterale } from "./cadre/BarreLaterale";
import { COOKIE_MENU_DEPLIE } from "@/lib/dashboard/navigation";
import { SousMenu } from "./cadre/SousMenu";
import { TitrePage } from "./cadre/TitrePage";
import { MenuProfil } from "./cadre/MenuProfil";
import { CompteurDemarrage } from "./cadre/CompteurDemarrage";
import { BarreBasMobile } from "./cadre/BarreBasMobile";
import { libelleCredits } from "@/lib/credits/credits-commun";
import { lireEtatDemarrage } from "@/lib/demarrage/demarrage";
import { lireIdentite } from "@/lib/entreprise/identite";
import { IdentiteCadre } from "./cadre/IdentiteCadre";
import { FournisseurLangue } from "@/lib/i18n/contexte";
import { traduire } from "@/lib/i18n/langue";

const NB_NOTIFICATIONS_AFFICHEES = 20;

// Force le rendu dynamique (par requête) pour tout le sous-arbre
// /dashboard/*. Avant le passage à createServiceClient(), l'appel à
// cookies() dans le client anon forçait ce comportement implicitement ;
// service_role n'a aucune dépendance à cookies()/headers(), donc sans
// cette directive Next.js préverrait certaines pages (Vue d'ensemble,
// Automatisations, WhatsApp & IA, Programmation, Intégrations, Agenda,
// Factures, Paramètres) en pages STATIQUES au build — figeant leurs
// données pour toujours au lieu de les recharger à chaque visite. À
// retirer seulement si on revient un jour à un rendu volontairement
// statique/caché pour certaines pages.
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  // Client service_role (contourne le RLS) avec gestionnaire_id venant de
  // getGestionnaireActuel() (résolu depuis la session réelle) — même
  // architecture que le reste du dashboard, voir
  // src/lib/auth/gestionnaire-actuel.ts.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  let nom = "";
  let plan = "Essentiel";
  let solde = 0;
  let soldeFaible = false;
  let modules: string[] = [];
  let bandeauFacture: string | null = null;
  const parcours = user.parcoursExamen;
  if (user) {
    const [{ data: profil }, { data: parametresCompte }, { data: compteCredits }] = await Promise.all([
      supabase.from("profils").select("nom").eq("id", user.id).single(),
      supabase.from("parametres_compte").select("plan, modules_actifs, restriction_abonnement").eq("gestionnaire_id", user.id).maybeSingle(),
      supabase.from("comptes_credits").select("solde, seuil_alerte").eq("gestionnaire_id", user.id).maybeSingle(),
    ]);
    nom = profil?.nom ?? "";
    plan = parametresCompte?.plan ?? "Essentiel";
    modules = (parametresCompte as { modules_actifs?: string[] | null } | null)?.modules_actifs ?? [];
    // Facture en retard (relances actives, migration 079) : bandeau dès J+10.
    bandeauFacture = texteBandeau(((parametresCompte as { restriction_abonnement?: string } | null)?.restriction_abonnement ?? "aucune") as Restriction);
    solde = Number(compteCredits?.solde ?? 0);
    soldeFaible = compteCredits?.seuil_alerte !== null && compteCredits?.seuil_alerte !== undefined && solde <= Number(compteCredits.seuil_alerte);
  }

  const { data: notifications } = await supabase
    .from("notifications")
    .select("id, type, titre, message, lien, lu, created_at")
    .eq("gestionnaire_id", user.id)
    .order("created_at", { ascending: false })
    .limit(NB_NOTIFICATIONS_AFFICHEES);

  // Identité de l'entreprise (nom + logo) en haut du menu ; les comptes
  // d'examen gardent le logo Akilai.
  const identite = user.compteExamen ? null : await lireIdentite(supabase, user.id, nom);

  const deplie = (await cookies()).get(COOKIE_MENU_DEPLIE)?.value === "1";

  // Démarrage guidé : compteur de la barre du haut, jamais pour un compte
  // d'examen (mêmes écrans qu'avant pour les examinateurs).
  const t = (texte: string) => traduire(user.langue, texte);
  const demarrage = parcours ? null : await lireEtatDemarrage(supabase, user.id, modules, { parcoursExamen: !!parcours });

  return (
    // Cadre en pleine hauteur (100dvh) : aucune barre de défilement de page ;
    // chaque panneau (barre d'icônes, sous-menu, contenu) défile seul.
    <FournisseurLangue langue={user.langue}>
    <FournisseurAncienMenu actif={user.compteExamen}>
    <div className="relative flex h-dvh overflow-hidden bg-brume">
      <BarreLaterale modules={modules} parcours={parcours} deplieInitial={deplie} identite={identite} />
      <SousMenu modules={modules} parcours={parcours} deplieInitial={deplie} />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="relative z-20 flex h-14 shrink-0 items-center gap-3 border-b border-bordure bg-carte px-4 lg:px-8">
          {identite ? (
            <div className="flex min-w-0 shrink items-center lg:hidden">
              <IdentiteCadre identite={identite} deplie mobile />
            </div>
          ) : (
            <Link href="/dashboard" className="shrink-0 rounded-md lg:hidden" aria-label={t("Akilai, accueil")}>
              <Logo variante="symbole" hauteur={20} />
            </Link>
          )}
          <div className={`min-w-0 flex-1 ${identite ? "max-sm:invisible" : ""}`}>
            <TitrePage modules={modules} parcours={parcours} />
          </div>

          {/* Recherche de contacts (fiche CRM) ; absente des parcours d'examen. */}
          {!parcours && (
            <form action="/dashboard/crm" method="get" role="search" className="relative hidden w-64 md:block xl:w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" />
              <label htmlFor="recherche-globale" className="sr-only">
                {t("Rechercher un contact")}
              </label>
              <input
                id="recherche-globale"
                name="q"
                type="search"
                placeholder={t("Rechercher un contact")}
                className="h-9 w-full rounded-lg border border-bordure bg-brume pl-9 pr-3 text-sm text-encre placeholder:text-texte-secondaire outline-none transition-colors focus:border-bleu focus:bg-carte focus:ring-2 focus:ring-bleu/25"
              />
            </form>
          )}

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {demarrage?.compteurVisible && <CompteurDemarrage faites={demarrage.faites} total={demarrage.total} />}
            {!parcours && (
              <Link
                href="/dashboard/credits"
                className={`hidden h-9 items-center rounded-full px-3 text-xs font-medium transition-colors sm:inline-flex ${
                  soldeFaible ? "bg-attention-pastel text-attention-pastel-texte" : "bg-brume text-encre hover:bg-bordure"
                }`}
                title={t("Solde de crédits")}
              >
                {user.langue === "en" ? `${solde.toLocaleString("en-GB", { maximumFractionDigits: 1 })} credits` : libelleCredits(solde)}
              </Link>
            )}
            <NotificationBell notificationsInitiales={notifications ?? []} />
            <MenuProfil nom={nom} plan={plan} avecCredits={!parcours} />
          </div>
        </header>

        {bandeauFacture && !user.compteExamen && (
          <div role="alert" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-bordure bg-erreur-pastel px-4 py-2 text-sm text-erreur-pastel-texte lg:px-8">
            <span>{bandeauFacture}</span>
            <Link href="/dashboard/parametres/abonnement" className="font-medium underline">
              {t("Voir mon abonnement")}
            </Link>
          </div>
        )}

        {/* Seule zone de défilement du contenu ; sur téléphone, elle s'arrête
            au-dessus de la barre de navigation du bas (marge). Une barre
            collée en bas dans une page utilise « sticky -bottom-5 lg:-bottom-4 »
            (rembourrage du bas de cette zone). Une page marquée
            data-pleine-largeur (boîte de réception) occupe toute la hauteur
            et la largeur, sans marges, et gère elle-même ses défilements. */}
        <main
          id="contenu"
          className="relative min-h-0 flex-1 overflow-y-auto px-4 mb-[var(--hauteur-barre-basse)] pb-5 pt-5 [scrollbar-gutter:stable] lg:px-8 lg:py-8 has-[[data-pleine-largeur]]:overflow-hidden has-[[data-pleine-largeur]]:p-0 has-[[data-pleine-largeur]]:[scrollbar-gutter:auto] lg:has-[[data-pleine-largeur]]:p-0"
        >
          <div className="mx-auto max-w-6xl has-[[data-pleine-largeur]]:h-full has-[[data-pleine-largeur]]:max-w-none">{children}</div>
        </main>
      </div>

      <BarreBasMobile modules={modules} parcours={parcours} />
      <ZoneNotifications />
    </div>
    </FournisseurAncienMenu>
    </FournisseurLangue>
  );
}
