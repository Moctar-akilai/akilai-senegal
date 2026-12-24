import Link from "next/link";
import { redirect } from "next/navigation";
import { Bot, Calendar, ChevronRight, Coins, MessageCircle, SquarePen, UserRound, Users } from "lucide-react";
import type { ReactNode } from "react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { ACCUEIL_PARCOURS } from "@/lib/auth/parcours-examen";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import { localVersUtc, utcVersLocal } from "@/lib/fuseau";
import { questionnaireAAfficher } from "@/lib/entreprise/profil";
import { lireEtatDemarrage } from "@/lib/demarrage/demarrage";
import { BoutonLien, Carte, Compteur, PageVide, Pastille } from "@/components/ui";
import { CarteDemarrage } from "./CarteDemarrage";

// ============================================================================
// Accueil du dashboard : salutation, démarrage guidé, chiffres du jour (seuls
// les modules actifs), conversations à traiter et prochaines échéances.
// Client service_role : session vérifiée par getGestionnaireActuel(), chaque
// requête filtrée par gestionnaire_id.
// ============================================================================

const NB_LIGNES = 5;

const LIBELLES_CANAL: Record<string, string> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  facebook: "Facebook",
  instagram: "Instagram",
};

const LIBELLES_RESEAU: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  tiktok: "TikTok",
  youtube: "YouTube",
};

// Jour local « AAAA-MM-JJ » décalé de n jours (calcul sur la date seule).
function decalerJour(jour: string, n: number) {
  const [a, m, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, j + n)).toISOString().slice(0, 10);
}

function bornesDuJour(maintenant: Date, fuseau: string) {
  const aujourdhui = utcVersLocal(maintenant, fuseau).date;
  // Lundi = 0 … dimanche = 6, dans le fuseau de l'entreprise.
  const [a, m, j] = aujourdhui.split("-").map(Number);
  const rangJour = (new Date(Date.UTC(a, m - 1, j)).getUTCDay() + 6) % 7;
  return {
    debutJour: localVersUtc(aujourdhui, "00:00", fuseau) ?? maintenant,
    finSemaine: localVersUtc(decalerJour(aujourdhui, 7 - rangJour), "00:00", fuseau) ?? maintenant,
  };
}

function premierPrenom(nom: string | null | undefined) {
  const premier = (nom ?? "").trim().split(/\s+/)[0];
  return premier || null;
}

function formater(instant: string, fuseau: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: fuseau, ...options }).format(new Date(instant));
}

// Heure seule si c'est aujourd'hui, sinon jour et mois.
function quand(instant: string, fuseau: string, maintenant: Date) {
  const memeJour = utcVersLocal(instant, fuseau).date === utcVersLocal(maintenant, fuseau).date;
  return memeJour ? formater(instant, fuseau, { hour: "2-digit", minute: "2-digit" }) : formater(instant, fuseau, { day: "numeric", month: "short" });
}

function jourEtHeure(instant: string, fuseau: string) {
  return formater(instant, fuseau, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

type Contact = { nom: string | null; telephone: string | null } | null;

function un<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

function Chiffre({ libelle, valeur, icone, href, accent = false }: { libelle: string; valeur: ReactNode; icone: ReactNode; href: string; accent?: boolean }) {
  return (
    <Link
      href={href}
      className="group flex flex-col justify-between gap-3 rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)] transition-colors hover:border-bordure-forte"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm leading-snug text-texte-secondaire">{libelle}</p>
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${accent ? "bg-attention-pastel text-attention-pastel-texte" : "bg-brume text-texte-secondaire"}`} aria-hidden="true">
          {icone}
        </span>
      </div>
      <p className="font-display text-3xl font-semibold tabular-nums text-encre">{valeur}</p>
    </Link>
  );
}

function EnTeteBloc({ titre, lien }: { titre: ReactNode; lien?: { href: string; label: string } }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-bordure px-4 py-3 sm:px-5">
      <h2 className="flex items-center gap-2 font-display text-base font-semibold text-encre">{titre}</h2>
      {lien && (
        <Link href={lien.href} className="shrink-0 rounded-md text-sm font-medium text-bleu-texte hover:underline">
          {lien.label}
        </Link>
      )}
    </div>
  );
}

export default async function AccueilPage() {
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();
  if (user.parcoursExamen) redirect(ACCUEIL_PARCOURS[user.parcoursExamen]);
  if (await questionnaireAAfficher(supabase, user)) redirect("/dashboard/bienvenue");

  const maintenant = new Date();
  const [fuseau, { data: profil }, { data: parametres }] = await Promise.all([
    lireFuseau(supabase, user.id),
    supabase.from("profils").select("nom").eq("id", user.id).maybeSingle(),
    supabase.from("parametres_compte").select("modules_actifs").eq("gestionnaire_id", user.id).maybeSingle(),
  ]);
  const modules = ((parametres as { modules_actifs?: string[] | null } | null)?.modules_actifs ?? []) as string[];
  const publicationActive = modules.includes("publication");
  const { debutJour, finSemaine } = bornesDuJour(maintenant, fuseau);
  const maintenantIso = maintenant.toISOString();

  const [
    demarrage,
    { count: conversationsDuJour },
    { count: messagesIa },
    { count: enAttente },
    { count: rdvAVenir },
    { count: publicationsSemaine },
    { data: credits },
    { data: aTraiter },
    { data: prochainsRdv },
    { data: prochainesPublications },
  ] = await Promise.all([
    lireEtatDemarrage(supabase, user.id, modules, { parcoursExamen: !!user.parcoursExamen }),
    supabase.from("conversations").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id).gte("dernier_message_le", debutJour.toISOString()),
    supabase.from("messages").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id).eq("auteur", "ia").gte("created_at", debutJour.toISOString()),
    // Même règle que la boîte de réception (estTransfereeNonTraitee).
    supabase
      .from("conversations")
      .select("id", { count: "exact", head: true })
      .eq("gestionnaire_id", user.id)
      .eq("ia_active", false)
      .eq("ia_pause_raison", "transfert_outil")
      .neq("statut", "resolu"),
    supabase.from("rendez_vous").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id).eq("statut", "prevu").gte("debut", maintenantIso),
    publicationActive
      ? supabase
          .from("publications")
          .select("id", { count: "exact", head: true })
          .eq("gestionnaire_id", user.id)
          .eq("statut", "planifie")
          .gte("prevue_le", maintenantIso)
          .lt("prevue_le", finSemaine.toISOString())
      : Promise.resolve({ count: 0 }),
    supabase.from("comptes_credits").select("solde").eq("gestionnaire_id", user.id).maybeSingle(),
    supabase
      .from("conversations")
      .select("id, canal, dernier_message_apercu, dernier_message_le, ia_pause_le, non_lus, contacts(nom, telephone)")
      .eq("gestionnaire_id", user.id)
      .eq("ia_active", false)
      .eq("ia_pause_raison", "transfert_outil")
      .neq("statut", "resolu")
      .order("dernier_message_le", { ascending: false, nullsFirst: false })
      .limit(NB_LIGNES),
    supabase
      .from("rendez_vous")
      .select("id, titre, debut, contacts(nom, telephone)")
      .eq("gestionnaire_id", user.id)
      .eq("statut", "prevu")
      .gte("debut", maintenantIso)
      .order("debut", { ascending: true })
      .limit(NB_LIGNES),
    publicationActive
      ? supabase
          .from("publications")
          .select("id, titre, texte_commun, prevue_le, publication_versions(reseau)")
          .eq("gestionnaire_id", user.id)
          .eq("statut", "planifie")
          .gte("prevue_le", maintenantIso)
          .order("prevue_le", { ascending: true })
          .limit(NB_LIGNES)
      : Promise.resolve({ data: [] }),
  ]);

  const prenom = premierPrenom(profil?.nom);
  const dateDuJour = formater(maintenantIso, fuseau, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const solde = Number((credits as { solde?: number } | null)?.solde ?? 0);

  const conversations = (aTraiter ?? []) as unknown as {
    id: string;
    canal: string;
    dernier_message_apercu: string | null;
    dernier_message_le: string | null;
    ia_pause_le: string | null;
    non_lus: number;
    contacts: Contact | Contact[];
  }[];
  const rdv = (prochainsRdv ?? []) as unknown as { id: string; titre: string | null; debut: string; contacts: Contact | Contact[] }[];
  const publications = (prochainesPublications ?? []) as unknown as {
    id: string;
    titre: string | null;
    texte_commun: string;
    prevue_le: string;
    publication_versions: { reseau: string }[] | null;
  }[];
  const echeances = [
    ...rdv.map((r) => {
      const contact = un(r.contacts);
      return {
        cle: `rdv-${r.id}`,
        type: "rdv" as const,
        quand: r.debut,
        titre: r.titre?.trim() || "Rendez-vous",
        detail: contact?.nom || contact?.telephone || null,
        href: "/dashboard/agenda",
      };
    }),
    ...publications.map((p) => ({
      cle: `pub-${p.id}`,
      type: "publication" as const,
      quand: p.prevue_le,
      titre: p.titre?.trim() || p.texte_commun.trim().slice(0, 80) || "Publication",
      detail: [...new Set((p.publication_versions ?? []).map((v) => LIBELLES_RESEAU[v.reseau] ?? v.reseau))].join(", ") || null,
      href: `/dashboard/publication/${p.id}`,
    })),
  ]
    .sort((a, b) => a.quand.localeCompare(b.quand))
    .slice(0, NB_LIGNES);

  const canalConnecte = demarrage.etapes.find((e) => e.id === "canal")?.faite ?? true;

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
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          <Chiffre libelle="Conversations" valeur={conversationsDuJour ?? 0} icone={<MessageCircle className="h-4 w-4" strokeWidth={1.75} />} href="/dashboard/messages" />
          <Chiffre libelle="Messages traités par l'assistant" valeur={messagesIa ?? 0} icone={<Bot className="h-4 w-4" strokeWidth={1.75} />} href="/dashboard/messages" />
          <Chiffre
            libelle="En attente d'un humain"
            valeur={enAttente ?? 0}
            icone={<UserRound className="h-4 w-4" strokeWidth={1.75} />}
            href="/dashboard/messages"
            accent={(enAttente ?? 0) > 0}
          />
          <Chiffre libelle="Rendez-vous à venir" valeur={rdvAVenir ?? 0} icone={<Calendar className="h-4 w-4" strokeWidth={1.75} />} href="/dashboard/agenda" />
          {publicationActive && (
            <Chiffre libelle="Publications cette semaine" valeur={publicationsSemaine ?? 0} icone={<SquarePen className="h-4 w-4" strokeWidth={1.75} />} href="/dashboard/publication" />
          )}
          <Chiffre libelle="Crédits restants" valeur={new Intl.NumberFormat("fr-FR").format(solde)} icone={<Coins className="h-4 w-4" strokeWidth={1.75} />} href="/dashboard/credits" />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6">
        <section aria-labelledby="titre-a-traiter" className="min-w-0">
          <Carte padding={false} className="h-full">
            <EnTeteBloc
              titre={
                <span id="titre-a-traiter" className="flex items-center gap-2">
                  À traiter <Compteur valeur={enAttente ?? 0} />
                </span>
              }
              lien={conversations.length > 0 ? { href: "/dashboard/messages", label: "Tout voir" } : undefined}
            />
            {conversations.length > 0 ? (
              <ul className="divide-y divide-bordure">
                {conversations.map((c) => {
                  const contact = un(c.contacts);
                  const nom = contact?.nom || contact?.telephone || "Contact";
                  return (
                    <li key={c.id}>
                      <Link href={`/dashboard/messages?c=${c.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brume sm:px-5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brume font-display text-sm font-semibold text-encre" aria-hidden="true">
                          {/^\p{L}/u.test(nom) ? nom.charAt(0).toUpperCase() : <UserRound className="h-4 w-4 text-texte-secondaire" strokeWidth={1.75} />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-encre">{nom}</span>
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
                        <ChevronRight className="h-4 w-4 shrink-0 text-gris" aria-hidden="true" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : canalConnecte ? (
              <PageVide
                className="m-4 border-0 py-10 sm:m-5"
                icone={<Users className="h-5 w-5" strokeWidth={1.75} />}
                titre="Rien à traiter"
                aide="Quand l'assistant transfère une conversation à votre équipe, elle apparaît ici."
                action={
                  <BoutonLien href="/dashboard/messages" variante="secondaire" taille="petit">
                    Ouvrir la boîte de réception
                  </BoutonLien>
                }
              />
            ) : (
              <PageVide
                className="m-4 border-0 py-10 sm:m-5"
                icone={<MessageCircle className="h-5 w-5" strokeWidth={1.75} />}
                titre="Aucun canal connecté"
                aide="Connectez WhatsApp, une Page Facebook ou Instagram : les conversations qui demandent une réponse de votre équipe s'afficheront ici."
                action={
                  <BoutonLien href="/dashboard/parametres#whatsapp" taille="petit">
                    Connecter WhatsApp
                  </BoutonLien>
                }
              />
            )}
          </Carte>
        </section>

        <section aria-labelledby="titre-a-venir" className="min-w-0">
          <Carte padding={false} className="h-full">
            <EnTeteBloc
              titre={<span id="titre-a-venir">À venir</span>}
              lien={echeances.length > 0 ? { href: publicationActive ? "/dashboard/publication" : "/dashboard/agenda", label: publicationActive ? "Calendrier" : "Agenda" } : undefined}
            />
            {echeances.length > 0 ? (
              <ul className="divide-y divide-bordure">
                {echeances.map((e) => (
                  <li key={e.cle}>
                    <Link href={e.href} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brume sm:px-5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-bleu-pale text-bleu-texte" aria-hidden="true">
                        {e.type === "rdv" ? <Calendar className="h-4 w-4" strokeWidth={1.75} /> : <SquarePen className="h-4 w-4" strokeWidth={1.75} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-encre">{e.titre}</span>
                        <span className="mt-0.5 block truncate text-sm text-texte-secondaire">
                          {e.type === "rdv" ? "Rendez-vous" : "Publication"}
                          {e.detail ? ` · ${e.detail}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-xs text-texte-secondaire first-letter:uppercase">{jourEtHeure(e.quand, fuseau)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <PageVide
                className="m-4 border-0 py-10 sm:m-5"
                icone={<Calendar className="h-5 w-5" strokeWidth={1.75} />}
                titre="Rien de prévu pour l'instant"
                aide={
                  publicationActive
                    ? "Vos prochains rendez-vous et vos publications programmées s'afficheront ici."
                    : "Vos prochains rendez-vous, pris par l'assistant ou ajoutés dans l'agenda, s'afficheront ici."
                }
                action={
                  <>
                    {publicationActive && (
                      <BoutonLien href="/dashboard/publication/nouvelle" taille="petit">
                        Créer une publication
                      </BoutonLien>
                    )}
                    <BoutonLien href="/dashboard/agenda" variante="secondaire" taille="petit">
                      Ouvrir l&apos;agenda
                    </BoutonLien>
                  </>
                }
              />
            )}
          </Carte>
        </section>
      </div>

    </div>
  );
}
