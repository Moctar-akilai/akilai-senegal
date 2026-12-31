import Link from "next/link";
import { Calendar, ChefHat, ClipboardList, Coins, HandCoins, Inbox, MessageCircle, Receipt, ShoppingBag, SquarePen, UserRound, Users, UtensilsCrossed } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/service";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { localVersUtc, utcVersLocal } from "@/lib/fuseau";
import { lireEtatDemarrage } from "@/lib/demarrage/demarrage";
import { metiersOuverts } from "@/lib/metiers/metiers";
import { blocsAccueil, type BlocAccueil } from "@/lib/accueil/blocs-commun";
import { etablissementsCommande } from "@/lib/restaurant/commandes";
import { fuseauCommun } from "@/lib/restaurant/fuseau-etablissement";
import { formaterPrix, type Devise } from "@/lib/restaurant/menu-commun";
import { gesteEnAttente } from "@/lib/restaurant/reclamations";
import { BoutonLien, Carte, Compteur, PageVide, Pastille } from "@/components/ui";
import { CarteDemarrage } from "./CarteDemarrage";
import { BarrePause } from "@/components/commandes/BarrePause";
import { BlocBoutique, donneesBoutique } from "./BlocBoutique";
import { Chiffre, decalerJour, EnTeteBloc, formater, LIBELLES_CANAL, premierPrenom, quand, un, type Contact } from "./AccueilClassique";

// ============================================================================
// Accueil adapté aux métiers (blocs choisis par blocsAccueil) :
// - Restaurant (module actif) : commandes à accepter, commandes et chiffre du
//   jour, réclamations et gestes à valider, raccourcis Menu et Pause ;
// - Général (et métiers dont les blocs ne sont pas encore construits) :
//   demandes qualifiées en attente, rendez-vous du jour, conversations en
//   attente d'un humain ;
// - communs : démarrage guidé, messages non lus, solde de crédits.
// Client service_role : chaque requête filtrée par gestionnaire_id.
// ============================================================================

const NB_LIGNES = 5;
// Commandes comptées dans le chiffre du jour (ni refusées, ni annulées, ni en
// attente de paiement).
const STATUTS_CHIFFRE = ["nouvelle", "acceptee", "en_preparation", "prete", "en_livraison", "terminee"];

function bornesJour(maintenant: Date, fuseau: string) {
  const jour = utcVersLocal(maintenant, fuseau).date;
  return {
    debut: (localVersUtc(jour, "00:00", fuseau) ?? maintenant).toISOString(),
    fin: (localVersUtc(decalerJour(jour, 1), "00:00", fuseau) ?? maintenant).toISOString(),
  };
}

async function compter(q: PromiseLike<{ count: number | null }>) {
  return (await q).count ?? 0;
}

// Données du restaurant (seulement si un bloc Restaurant est affiché).
async function donneesRestaurant(supabase: SupabaseClient, g: string, fuseauCompte: string, maintenant: Date) {
  const etablissements = await etablissementsCommande(supabase, g);
  const fuseau = fuseauCommun(etablissements, fuseauCompte);
  const { debut, fin } = bornesJour(maintenant, fuseau);
  const [{ data: nouvelles, count: nbNouvelles }, { data: duJour }, { data: reclamations }] = await Promise.all([
    supabase
      .from("restaurant_commandes")
      .select("id, numero, total, devise, mode, created_at, contacts(nom, telephone)", { count: "exact" })
      .eq("gestionnaire_id", g)
      .eq("metier", "restaurant")
      .eq("statut", "nouvelle")
      .order("created_at", { ascending: true })
      .limit(NB_LIGNES),
    supabase.from("restaurant_commandes").select("total, devise, demonstration").eq("gestionnaire_id", g).eq("metier", "restaurant").in("statut", STATUTS_CHIFFRE).gte("created_at", debut).lt("created_at", fin).limit(2000),
    supabase
      .from("restaurant_reclamations")
      .select("id, statut, geste, motif_transfert, created_at")
      .eq("gestionnaire_id", g)
      .gte("created_at", new Date(maintenant.getTime() - 14 * 86_400_000).toISOString())
      .limit(200),
  ]);
  const totaux = new Map<string, number>();
  // Restaurant de démonstration (migration 081) : hors chiffre du jour.
  const ventes = ((duJour ?? []) as { total: number | null; devise: string; demonstration?: boolean }[]).filter((c) => c.demonstration !== true);
  for (const c of ventes) totaux.set(c.devise, (totaux.get(c.devise) ?? 0) + Number(c.total ?? 0));
  const chiffre = [...totaux.entries()].map(([devise, montant]) => formaterPrix(montant, (devise === "EUR" ? "EUR" : "XOF") as Devise)).join(" · ") || formaterPrix(0, (etablissements[0]?.devise === "EUR" ? "EUR" : "XOF") as Devise);
  const lignesRecl = (reclamations ?? []) as { id: string; statut: string; geste: { code?: string | null } | null; motif_transfert: string | null; created_at: string }[];
  const gestes = lignesRecl.filter((r) => gesteEnAttente(r as Parameters<typeof gesteEnAttente>[0])).length;
  const reclamationsDuJour = lignesRecl.filter((r) => r.created_at >= debut && r.created_at < fin).length;
  return {
    etablissements,
    fuseau,
    nouvelles: (nouvelles ?? []) as unknown as { id: string; numero: number; total: number; devise: string; mode: string; created_at: string; contacts: Contact | Contact[] }[],
    nbNouvelles: nbNouvelles ?? 0,
    nbDuJour: ventes.length,
    chiffre,
    gestes,
    reclamationsDuJour,
  };
}

const LIBELLES_MODE: Record<string, string> = { sur_place: "Sur place", a_emporter: "À emporter", livraison: "Livraison" };

export async function AccueilMetiers({ user }: { user: { id: string; parcoursExamen: string | null } }) {
  const supabase = createServiceClient();
  const g = user.id;
  const maintenant = new Date();
  const [fuseau, { data: profil }, { data: parametres }, { data: entreprise }] = await Promise.all([
    lireFuseau(supabase, g),
    supabase.from("profils").select("nom").eq("id", g).maybeSingle(),
    supabase.from("parametres_compte").select("modules_actifs").eq("gestionnaire_id", g).maybeSingle(),
    supabase.from("profils_entreprise").select("secteur_code, metiers_supplementaires").eq("gestionnaire_id", g).maybeSingle(),
  ]);
  const modules = ((parametres as { modules_actifs?: string[] | null } | null)?.modules_actifs ?? []) as string[];
  const metiers = metiersOuverts(entreprise?.secteur_code, entreprise?.metiers_supplementaires);
  const blocs = blocsAccueil(metiers, modules);
  const a = (b: BlocAccueil) => blocs.includes(b);
  const restaurant = a("commandes_a_accepter");
  const boutique = a("boutique");
  const attenteHumain = a("attente_humain");
  const general = a("demandes");
  const { debut, fin } = bornesJour(maintenant, fuseau);

  const [demarrage, resto, nonLus, credits, demandes, rdvJour, attente, publicationsSemaine, commerce] = await Promise.all([
    lireEtatDemarrage(supabase, g, modules, { parcoursExamen: !!user.parcoursExamen }),
    restaurant ? donneesRestaurant(supabase, g, fuseau, maintenant) : Promise.resolve(null),
    supabase.from("conversations").select("non_lus").eq("gestionnaire_id", g).gt("non_lus", 0).limit(1000),
    supabase.from("comptes_credits").select("solde").eq("gestionnaire_id", g).maybeSingle(),
    general
      ? supabase
          .from("demandes")
          .select("id, reference, resume, created_at, contacts(nom, telephone)", { count: "exact" })
          .eq("gestionnaire_id", g)
          .eq("statut", "nouvelle")
          .order("created_at", { ascending: false })
          .limit(NB_LIGNES)
      : Promise.resolve({ data: [], count: 0 }),
    general
      ? supabase
          .from("rendez_vous")
          .select("id, titre, debut, contacts(nom, telephone)")
          .eq("gestionnaire_id", g)
          .eq("statut", "prevu")
          .gte("debut", debut)
          .lt("debut", fin)
          .order("debut", { ascending: true })
          .limit(20)
      : Promise.resolve({ data: [] }),
    attenteHumain
      ? supabase
          .from("conversations")
          .select("id, canal, dernier_message_apercu, dernier_message_le, non_lus, contacts(nom, telephone)", { count: "exact" })
          .eq("gestionnaire_id", g)
          .eq("ia_active", false)
          .eq("ia_pause_raison", "transfert_outil")
          .neq("statut", "resolu")
          .order("dernier_message_le", { ascending: false, nullsFirst: false })
          .limit(NB_LIGNES)
      : Promise.resolve({ data: [], count: 0 }),
    a("publications")
      ? compter(
          supabase
            .from("publications")
            .select("id", { count: "exact", head: true })
            .eq("gestionnaire_id", g)
            .eq("statut", "planifie")
            .gte("prevue_le", maintenant.toISOString())
            .lt("prevue_le", new Date(maintenant.getTime() + 7 * 86_400_000).toISOString())
        )
      : Promise.resolve(0),
    boutique ? donneesBoutique(supabase, g, fuseau, maintenant) : Promise.resolve(null),
  ]);

  const prenom = premierPrenom(profil?.nom);
  const dateDuJour = formater(maintenant.toISOString(), fuseau, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const totalNonLus = (nonLus.data ?? []).reduce((s, c) => s + Number((c as { non_lus: number }).non_lus ?? 0), 0);
  const solde = Number((credits.data as { solde?: number } | null)?.solde ?? 0);
  const listeDemandes = (demandes.data ?? []) as unknown as { id: string; reference: string | null; resume: string | null; created_at: string; contacts: Contact | Contact[] }[];
  const listeRdv = (rdvJour.data ?? []) as unknown as { id: string; titre: string | null; debut: string; contacts: Contact | Contact[] }[];
  const listeAttente = (attente.data ?? []) as unknown as { id: string; canal: string; dernier_message_apercu: string | null; dernier_message_le: string | null; non_lus: number; contacts: Contact | Contact[] }[];
  const icone = (I: typeof Coins) => <I className="h-4 w-4" strokeWidth={1.75} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-encre">{prenom ? `Bonjour ${prenom}` : "Bonjour"}</h1>
        <p className="mt-1 text-sm text-texte-secondaire first-letter:uppercase">{dateDuJour}</p>
      </div>

      {demarrage.carteVisible && <CarteDemarrage etapes={demarrage.etapes} faites={demarrage.faites} total={demarrage.total} termine={demarrage.termine} />}

      <section aria-labelledby="titre-chiffres">
        <h2 id="titre-chiffres" className="mb-3 text-sm font-medium text-texte-secondaire">
          Aujourd&apos;hui
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
          {resto && (
            <>
              <Chiffre libelle="Commandes à accepter" valeur={resto.nbNouvelles} icone={icone(ShoppingBag)} href="/dashboard/restaurant/commandes" accent={resto.nbNouvelles > 0} />
              <Chiffre libelle="Commandes du jour" valeur={resto.nbDuJour} icone={icone(Receipt)} href="/dashboard/restaurant/commandes?vue=historique" />
              <Chiffre libelle="Chiffre du jour" valeur={<span className="text-2xl">{resto.chiffre}</span>} icone={icone(HandCoins)} href="/dashboard/restaurant" />
              <Chiffre libelle="Gestes à valider" valeur={resto.gestes} icone={icone(ClipboardList)} href="/dashboard/restaurant/commandes" accent={resto.gestes > 0} />
            </>
          )}
          {commerce && (
            <>
              <Chiffre libelle="Commandes à accepter" valeur={commerce.aAccepter} icone={icone(ShoppingBag)} href="/dashboard/commerce/commandes" accent={commerce.aAccepter > 0} />
              <Chiffre libelle="Commandes à préparer" valeur={commerce.aPreparer} icone={icone(Receipt)} href="/dashboard/commerce/commandes" />
              <Chiffre libelle="Ventes du jour" valeur={<span className="text-2xl">{commerce.chiffre}</span>} icone={icone(HandCoins)} href="/dashboard/commerce/commandes?vue=historique" />
            </>
          )}
          {general && (
            <>
              <Chiffre libelle="Demandes en attente" valeur={demandes.count ?? 0} icone={icone(Inbox)} href="/dashboard/demandes" accent={(demandes.count ?? 0) > 0} />
              <Chiffre libelle="Rendez-vous aujourd'hui" valeur={listeRdv.length} icone={icone(Calendar)} href="/dashboard/agenda" />
            </>
          )}
          {attenteHumain && <Chiffre libelle="En attente d'un humain" valeur={attente.count ?? 0} icone={icone(UserRound)} href="/dashboard/messages?vue=humain" accent={(attente.count ?? 0) > 0} />}
          <Chiffre libelle="Messages non lus" valeur={totalNonLus} icone={icone(MessageCircle)} href="/dashboard/messages?vue=nonlues" />
          {a("publications") && <Chiffre libelle="Publications cette semaine" valeur={publicationsSemaine} icone={icone(SquarePen)} href="/dashboard/publication" />}
          <Chiffre libelle="Crédits restants" valeur={new Intl.NumberFormat("fr-FR").format(solde)} icone={icone(Coins)} href="/dashboard/credits" />
        </div>
      </section>

      {commerce && <BlocBoutique donnees={commerce} fuseau={fuseau} maintenant={maintenant} />}

      {resto && (
        <section aria-labelledby="titre-restaurant" className="space-y-4">
          <h2 id="titre-restaurant" className="flex items-center gap-2 font-display text-lg font-semibold text-encre">
            <UtensilsCrossed className="h-5 w-5 text-texte-secondaire" strokeWidth={1.75} aria-hidden="true" /> Restaurant
          </h2>
          <BarrePause
            fuseau={resto.fuseau}
            etablissements={resto.etablissements.map((e) => ({ id: e.id, nom: e.nom, fuseau: e.fuseau_horaire, actives: e.reglages.commandes_actives && e.reglages.modes.length > 0, pauseJusqua: e.reglages.pause_jusqu_au }))}
          />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
            <Carte padding={false} className="h-full min-w-0">
              <EnTeteBloc
                titre={
                  <span className="flex items-center gap-2">
                    Commandes à accepter <Compteur valeur={resto.nbNouvelles} />
                  </span>
                }
                lien={{ href: "/dashboard/restaurant/commandes", label: "Écran Commandes" }}
              />
              {resto.nouvelles.length > 0 ? (
                <ul className="divide-y divide-bordure">
                  {resto.nouvelles.map((c) => {
                    const contact = un(c.contacts);
                    return (
                      <li key={c.id}>
                        <Link href="/dashboard/restaurant/commandes" className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brume sm:px-5">
                          <span className="flex h-9 w-12 shrink-0 items-center justify-center rounded-md bg-attention-pastel font-display text-sm font-semibold text-attention-pastel-texte">#{String(c.numero).padStart(3, "0")}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-encre">{contact?.nom || contact?.telephone || "Client"}</span>
                            <span className="mt-0.5 block truncate text-sm text-texte-secondaire">
                              {LIBELLES_MODE[c.mode] ?? c.mode} · {formaterPrix(Number(c.total), (c.devise === "EUR" ? "EUR" : "XOF") as Devise)}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs text-texte-secondaire">{quand(c.created_at, resto.fuseau, maintenant)}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <PageVide className="m-4 border-0 py-8 sm:m-5" icone={<ShoppingBag className="h-5 w-5" strokeWidth={1.75} />} titre="Aucune commande en attente" aide="Les nouvelles commandes prises par votre assistant s'afficheront ici." />
              )}
            </Carte>
            <div className="flex min-w-0 flex-col gap-4">
              <Carte>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-base font-semibold text-encre">Réclamations</p>
                    <p className="mt-1 text-sm text-texte-secondaire">
                      {resto.reclamationsDuJour === 0 ? "Aucune réclamation aujourd'hui" : `${resto.reclamationsDuJour} réclamation${resto.reclamationsDuJour > 1 ? "s" : ""} aujourd'hui`}
                      {resto.gestes > 0 ? ` · ${resto.gestes} geste${resto.gestes > 1 ? "s" : ""} à valider` : ""}
                    </p>
                  </div>
                  {resto.gestes > 0 && <Pastille ton="attention">À valider</Pastille>}
                </div>
                {resto.gestes > 0 && (
                  <BoutonLien href="/dashboard/restaurant/commandes" taille="petit" className="mt-3">
                    Voir les dossiers
                  </BoutonLien>
                )}
              </Carte>
              <Carte>
                <p className="mb-3 font-display text-base font-semibold text-encre">Raccourcis</p>
                <div className="flex flex-wrap gap-2">
                  <BoutonLien href="/dashboard/restaurant/menu" variante="secondaire" taille="petit" icone={<ChefHat className="h-4 w-4" aria-hidden="true" />}>
                    Menu
                  </BoutonLien>
                  <BoutonLien href="/dashboard/restaurant/commandes" variante="secondaire" taille="petit" icone={<ShoppingBag className="h-4 w-4" aria-hidden="true" />}>
                    Commandes
                  </BoutonLien>
                  <BoutonLien href="/dashboard/restaurant/reglages?vue=commandes" variante="secondaire" taille="petit">
                    Pause et réglages
                  </BoutonLien>
                </div>
              </Carte>
            </div>
          </div>
        </section>
      )}

      {general && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
          <Carte padding={false} className="h-full min-w-0">
            <EnTeteBloc
              titre={
                <span className="flex items-center gap-2">
                  En attente d&apos;un humain <Compteur valeur={attente.count ?? 0} />
                </span>
              }
              lien={listeAttente.length > 0 ? { href: "/dashboard/messages?vue=humain", label: "Tout voir" } : undefined}
            />
            {listeAttente.length > 0 ? (
              <ul className="divide-y divide-bordure">
                {listeAttente.map((c) => {
                  const contact = un(c.contacts);
                  return (
                    <li key={c.id}>
                      <Link href={`/dashboard/messages?c=${c.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brume sm:px-5">
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-encre">{contact?.nom || contact?.telephone || "Contact"}</span>
                            <Pastille ton="neutre" className="shrink-0">
                              {LIBELLES_CANAL[c.canal] ?? c.canal}
                            </Pastille>
                          </span>
                          <span className="mt-0.5 block truncate text-sm text-texte-secondaire">{c.dernier_message_apercu || "Transférée par l'assistant"}</span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          {c.dernier_message_le && <span className="text-xs text-texte-secondaire">{quand(c.dernier_message_le, fuseau, maintenant)}</span>}
                          <Compteur valeur={c.non_lus} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <PageVide className="m-4 border-0 py-8 sm:m-5" icone={<Users className="h-5 w-5" strokeWidth={1.75} />} titre="Rien à traiter" aide="Quand l'assistant transfère une conversation à votre équipe, elle apparaît ici." />
            )}
          </Carte>

          <div className="flex min-w-0 flex-col gap-4">
            <Carte padding={false}>
              <EnTeteBloc
                titre={
                  <span className="flex items-center gap-2">
                    Demandes en attente <Compteur valeur={demandes.count ?? 0} />
                  </span>
                }
                lien={{ href: "/dashboard/demandes", label: "Toutes les demandes" }}
              />
              {listeDemandes.length > 0 ? (
                <ul className="divide-y divide-bordure">
                  {listeDemandes.map((d) => {
                    const contact = un(d.contacts);
                    return (
                      <li key={d.id}>
                        <Link href={`/dashboard/demandes/${d.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brume sm:px-5">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-encre">
                              {d.reference ? `#${d.reference} · ` : ""}
                              {contact?.nom || contact?.telephone || "Contact"}
                            </span>
                            {d.resume && <span className="mt-0.5 block truncate text-sm text-texte-secondaire">{d.resume}</span>}
                          </span>
                          <span className="shrink-0 text-xs text-texte-secondaire">{quand(d.created_at, fuseau, maintenant)}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="px-4 py-5 text-sm text-texte-secondaire sm:px-5">Aucune demande en attente.</p>
              )}
            </Carte>
            <Carte padding={false}>
              <EnTeteBloc titre={<span>Rendez-vous du jour</span>} lien={{ href: "/dashboard/agenda", label: "Agenda" }} />
              {listeRdv.length > 0 ? (
                <ul className="divide-y divide-bordure">
                  {listeRdv.slice(0, NB_LIGNES).map((r) => {
                    const contact = un(r.contacts);
                    return (
                      <li key={r.id}>
                        <Link href="/dashboard/agenda" className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brume sm:px-5">
                          <span className="w-12 shrink-0 font-display text-sm font-semibold tabular-nums text-encre">{formater(r.debut, fuseau, { hour: "2-digit", minute: "2-digit" })}</span>
                          <span className="min-w-0 flex-1 truncate text-sm text-encre">
                            {r.titre?.trim() || "Rendez-vous"}
                            {contact?.nom || contact?.telephone ? <span className="text-texte-secondaire"> · {contact?.nom || contact?.telephone}</span> : null}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="px-4 py-5 text-sm text-texte-secondaire sm:px-5">Aucun rendez-vous aujourd&apos;hui.</p>
              )}
            </Carte>
          </div>
        </div>
      )}
    </div>
  );
}
