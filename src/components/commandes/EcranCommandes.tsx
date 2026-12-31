"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  BellOff,
  Bike,
  Check,
  Copy,
  ExternalLink,
  MapPin,
  MessageCircle,
  Phone,
  ShoppingBag,
  Store,
  Utensils,
} from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherErreur, Bouton, Champ, classesBouton, ListeDeroulante, Modale, notifier, PageVide, Pastille } from "@/components/ui";
import { formaterPrix } from "@/lib/restaurant/menu-commun";
import { estArticleBoutique, libelleArticle } from "@/lib/commerce/commande-commun";
import { DEFINITIONS_PAIEMENT, nomFournisseur } from "@/lib/restaurant/paiements/paiements-commun";
import {
  adresseComplete,
  lienMaps,
  COLONNES_CUISINE,
  libellePaiement,
  libelleStatutCommande,
  TYPES_MOTIF_REFUS,
  type TypeMotifRefus,
  numeroCourt,
  texteCourse,
  TRANSITIONS,
  type Commande,
  type Expedition,
  type StatutCommande,
} from "@/lib/restaurant/commandes-commun";
import { FICHES_METIER } from "@/lib/commandes/fiche-metier";
import type { MetierCommande } from "@/lib/commandes/metiers-commun";
import { BlocLivraison, BlocLivraisonCaisse } from "@/app/dashboard/restaurant/commandes/BlocLivraison";
import { LivreurManuel } from "./LivreurManuel";
import { useCommandesDirect } from "./useCommandesDirect";
import { LIBELLES_STATUT_CAISSE } from "@/lib/restaurant/hubrise/hubrise-commun";

type EtabVue = {
  id: string;
  nom: string;
  adresse: string | null;
  expedition: Expedition;
  prestataire: string | null;
  livreurs: number;
  preparation: number;
  // Trajet de livraison ajouté au temps de préparation (Réglages → Livraison).
  delaiLivraison: number;
  // Délai avant le refus automatique d'une commande nouvelle (minutes).
  delaiAcceptation: number;
  acceptationAuto: boolean;
  actives: boolean;
  // Boutique : délais écrits dans les réglages, annoncés au client.
  delais?: { livraison: string | null; retrait: string | null };
};

const ICONES_MODE = {
  sur_place: Utensils,
  a_emporter: ShoppingBag,
  livraison: Bike,
} as const;
function heure(iso: string, fuseau: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: fuseau,
  }).format(new Date(iso));
}
function depuis(iso: string, maintenant: number) {
  const m = Math.max(
    0,
    Math.round((maintenant - new Date(iso).getTime()) / 60_000),
  );
  return m < 1
    ? "à l'instant"
    : m < 60
      ? `il y a ${m} min`
      : m >= 2 * 1440
      ? `il y a ${Math.floor(m / 1440)} jours`
      : `il y a ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

const jourEtHeure = (iso: string, fuseau: string) =>
  new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: fuseau }).format(new Date(iso));

// Référence d'un article de boutique.
const reference = (a: Commande["articles"][number]) => (estArticleBoutique(a) ? a.sku : null);

// Bip court à deux tons (Web Audio : aucun fichier à charger).
function bip(ctx: AudioContext) {
  const t = ctx.currentTime;
  [880, 660].forEach((f, i) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = f;
    o.type = "sine";
    g.gain.setValueAtTime(0.0001, t + i * 0.22);
    g.gain.exponentialRampToValueAtTime(0.35, t + i * 0.22 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.22 + 0.2);
    o.connect(g).connect(ctx.destination);
    o.start(t + i * 0.22);
    o.stop(t + i * 0.22 + 0.21);
  });
}

// Écran des commandes, commun aux modules : le Restaurant est la référence,
// `metier` choisit la fiche (mots, délais, actions) des autres modules.
export function EcranCommandes({
  metier = "restaurant",
  gestionnaireId,
  commandes,
  fuseau,
  etablissement,
  etablissements,
}: {
  metier?: MetierCommande;
  gestionnaireId: string;
  commandes: Commande[];
  fuseau: string;
  etablissement: EtabVue;
  etablissements: { id: string; nom: string }[];
}) {
  const router = useRouter();
  const fiche = FICHES_METIER[metier];
  const mode = useCommandesDirect(gestionnaireId);
  const [maintenant, setMaintenant] = useState(() => Date.now());
  const [colonne, setColonne] = useState("nouvelles");
  const [son, setSon] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const [acceptation, setAcceptation] = useState<{
    commande: Commande;
    minutes: string;
    // Boutique : délai annoncé, en texte libre.
    delai: string;
  } | null>(null);
  const [refus, setRefus] = useState<{
    commande: Commande;
    type: TypeMotifRefus;
    produit: string;
    autre: string;
  } | null>(null);
  const [occupe, setOccupe] = useState<string | null>(null);
  const setErreur = afficherErreur;

  const nouvelles = commandes.filter((c) => c.statut === "nouvelle");
  // Refus automatique proche (migration 076) : à partir de la moitié du
  // délai d'acceptation, son plus insistant et minutes restantes affichées.
  const restantesAcceptation = (c: Commande) => {
    const debut = Date.parse(c.recue_le ?? c.created_at);
    return Math.ceil((debut + etablissement.delaiAcceptation * 60_000 - maintenant) / 60_000);
  };
  const urgentes = nouvelles
    .filter((c) => !c.hubrise_statut || ["rejetee", "echec"].includes(c.hubrise_statut))
    .filter((c) => restantesAcceptation(c) <= etablissement.delaiAcceptation / 2)
    .sort((a, b) => restantesAcceptation(a) - restantesAcceptation(b));
  const urgence = urgentes.length > 0;
  const aRembourser = commandes.filter(
    (c) => c.paiement_statut === "a_rembourser" && (c.statut === "refusee" || c.statut === "annulee"),
  );
  const parColonne = useMemo(
    () =>
      Object.fromEntries(
        COLONNES_CUISINE.map((col) => [
          col.id,
          commandes
            .filter((c) => col.statuts.includes(c.statut))
            .sort((a, b) =>
              col.id === "terminees"
                ? b.created_at.localeCompare(a.created_at)
                : a.created_at.localeCompare(b.created_at),
            ),
        ]),
      ),
    [commandes],
  );

  // Actions d'une carte (colonnes et commandes à rembourser).
  const actionsCarte = (c: Commande) => ({
    onAccepter: () =>
                          setAcceptation({
                            commande: c,
                            // Temps de préparation seulement : le trajet de
                            // livraison est ajouté par le serveur (avant :
                            // préparation + 15 ici, puis + trajet = compté deux fois).
                            minutes: String(etablissement.preparation),
                            delai: (c.mode === "livraison" ? etablissement.delais?.livraison : etablissement.delais?.retrait) ?? "",
                          }),
    onRefuser: () =>
                          setRefus({
                            commande: c,
                            type: "affluence",
                            produit: c.articles[0] ? nomArticle(c.articles[0]) : "",
                            autre: "",
                          }),
    onStatut: (statut: StatutCommande) =>
                          action("statut", {
                            id: c.id,
                            statut,
                          }),
    onPayee: () =>
                          action("payee", { id: c.id }),
    onCourse: () =>
                          action("courseCommandee", {
                            id: c.id,
                          }),
    onLivreurs: () =>
                          action("envoyerLivreurs", {
                            id: c.id,
                          }),
    onRembourse: () => action("remboursee", { id: c.id }),
    onRenvoyerCaisse: () => action("renvoyerCaisse", { id: c.id }),
    onCreerCourse: () => action("creerCourse", { id: c.id }),
    onAnnulerCourse: () => action("annulerCourse", { id: c.id }),
    onLivreur: (v: { nom: string; telephone: string }) => action("livreur", { id: c.id, ...v }),
    onReclamation: () => action("reclamation", { id: c.id, reclamation: !c.reclamation_le }),
  });

  useEffect(() => {
    const t = setInterval(() => setMaintenant(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);

  // Le navigateur exige un geste (bouton « Activer le son ») avant de jouer
  // un son : à refaire à chaque ouverture de l'écran.
  function basculerSon() {
    const actif = !son;
    setSon(actif);
    if (actif) {
      audio.current ??= new AudioContext();
      audio.current.resume();
      bip(audio.current);
    }
  }

  // Alerte répétée (toutes les 5 s au Restaurant) tant qu'une commande n'est pas acceptée.
  useEffect(() => {
    const titre = document.title.replace(/^\(\d+\) /, "");
    document.title =
      nouvelles.length > 0 ? `(${nouvelles.length}) ${titre}` : titre;
    if (nouvelles.length === 0 || !son) return;
    const jouer = () => {
      try {
        audio.current ??= new AudioContext();
        if (audio.current.state === "suspended") audio.current.resume();
        bip(audio.current);
      } catch {
        // son indisponible : l'alerte visuelle reste
      }
    };
    jouer();
    // Refus automatique proche : bip plus rapproché.
    const t = setInterval(jouer, urgence ? fiche.son.urgent : fiche.son.normal);
    return () => clearInterval(t);
  }, [nouvelles.length, son, urgence, fiche]);

  // Notification après chaque action réussie (la carte change aussi d'état).
  const SUCCES_ACTIONS: Record<string, string> = {
    accepter: "Commande acceptée : le client est prévenu",
    refuser: "Commande refusée : le client est prévenu",
    statut: "Commande mise à jour",
    payee: "Commande marquée comme payée",
    courseCommandee: "Course notée comme commandée",
    envoyerLivreurs: "Course envoyée aux livreurs",
    remboursee: "Remboursement noté",
    renvoyerCaisse: "Commande renvoyée à la caisse",
    creerCourse: "Course demandée",
    annulerCourse: "Course annulée",
    livreur: "Livreur enregistré",
  };

  async function action(nom: string, payload: Record<string, unknown>) {
    setOccupe(String(payload.id));
    setErreur(null);
    const r = await ecrireDashboard(`${metier}.commande.${nom}`, payload);
    setOccupe(null);
    if (!r.ok) {
      setErreur(r.error);
      router.refresh();
      return false;
    }
    const succes = nom === "reclamation" ? (payload.reclamation ? "Réclamation notée" : "Réclamation retirée") : SUCCES_ACTIONS[nom];
    if (succes) notifier.succes(succes);
    router.refresh();
    return true;
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="font-display text-2xl font-semibold text-encre">
            Commandes
          </h1>
          {etablissements.length > 1 && (
            <ListeDeroulante
              label={fiche.lieu}
              className="[&_label]:sr-only"
              value={etablissement.id}
              onChange={(e) =>
                router.push(
                  `${fiche.chemin}/commandes?e=${e.target.value}`,
                )
              }
            >
              {etablissements.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nom}
                </option>
              ))}
            </ListeDeroulante>
          )}
          <span className="flex items-center gap-1.5 text-xs text-texte-secondaire">
            <span
              className={`h-2 w-2 rounded-full ${mode === "direct" ? "bg-succes" : "bg-gris"}`}
              aria-hidden="true"
            />
            {mode === "direct" ? "En direct" : "Actualisation toutes les 15 s"}
          </span>
        </div>
        <Bouton
          variante={son ? "secondaire" : "principal"}
          icone={
            son ? (
              <Bell className="h-4 w-4" aria-hidden="true" />
            ) : (
              <BellOff className="h-4 w-4" aria-hidden="true" />
            )
          }
          onClick={basculerSon}
        >
          {son ? "Son activé" : "Activer le son"}
        </Bouton>
      </div>

      {nouvelles.length > 0 && (
        <div
          role="alert"
          className="mb-4 flex items-center gap-2 rounded-lg border-2 border-attention bg-attention-pastel px-4 py-3 text-sm font-medium text-attention-pastel-texte motion-safe:animate-pulse"
        >
          <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
          {nouvelles.length === 1
            ? "1 nouvelle commande à accepter"
            : `${nouvelles.length} nouvelles commandes à accepter`}
        </div>
      )}
      {urgence && (
        <div role="alert" className="mb-4 flex items-center gap-2 rounded-lg border-2 border-erreur bg-erreur-pastel px-4 py-3 text-sm font-semibold text-erreur-pastel-texte">
          <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
          {urgentes
            .slice(0, 3)
            .map((c) => {
              const r = restantesAcceptation(c);
              return `Commande ${numeroCourt(c.numero)} : ${r > 0 ? `refus automatique dans ${fiche.duree(r)}` : "refus automatique imminent"}${c.paiement_statut === "payee" ? " (client remboursé)" : ""}`;
            })
            .join(" · ")}
          {" "}— acceptez-la maintenant.
        </div>
      )}

      {commandes.length === 0 ? (
        <PageVide
          icone={<ShoppingBag className="h-6 w-6" aria-hidden="true" />}
          titre="Aucune commande en cours"
          aide={
            etablissement.actives
              ? fiche.videActif
              : fiche.videInactif
          }
          action={
            !etablissement.actives ? (
              <Link
                className="text-sm font-medium text-bleu-texte hover:underline"
                href={`${fiche.chemin}/reglages?vue=commandes${metier === "commerce" && etablissements.length > 1 ? `&e=${etablissement.id}` : ""}`}
              >
                Activer la prise de commande
              </Link>
            ) : undefined
          }
        />
      ) : (
        <>
          {aRembourser.length > 0 && (
            <section aria-label="À rembourser" className="mb-4">
              <h2 className="mb-2 text-sm font-semibold text-encre">
                À rembourser ({aRembourser.length})
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0">
                {aRembourser.map((c) => (
                  <CarteCommande
                    key={c.id}
                    c={c}
                    fuseau={fuseau}
                    maintenant={maintenant}
                    etablissement={etablissement}
                    occupe={occupe === c.id}
                    {...actionsCarte(c)}
                  />
                ))}
              </div>
            </section>
          )}
          {/* Téléphone : une colonne à la fois. */}
          <div
            className="mb-3 flex gap-1 overflow-x-auto md:hidden"
            role="tablist"
            aria-label="Colonnes"
          >
            {COLONNES_CUISINE.map((col) => (
              <button
                key={col.id}
                role="tab"
                aria-selected={colonne === col.id}
                onClick={() => setColonne(col.id)}
                className={`min-h-11 shrink-0 rounded-lg px-3 text-sm font-medium ${colonne === col.id ? "bg-encre text-white" : "bg-carte text-texte-secondaire border border-bordure"}`}
              >
                {col.titre} ({parColonne[col.id].length})
              </button>
            ))}
          </div>
          <div className="@container">
            <div className="grid gap-4 md:grid-cols-2 @4xl:grid-cols-4 [&>*]:min-w-0">
              {COLONNES_CUISINE.map((col) => (
                <section
                  key={col.id}
                  aria-label={col.titre}
                  className={`${colonne === col.id ? "block" : "hidden"} md:block`}
                >
                  <h2 className="mb-2 hidden items-center gap-2 text-sm font-semibold text-encre md:flex">
                    {col.titre}
                    <span className="rounded-full bg-carte px-2 text-xs font-medium text-texte-secondaire border border-bordure">
                      {parColonne[col.id].length}
                    </span>
                  </h2>
                  <div className="space-y-3">
                    {parColonne[col.id].map((c) => (
                      <CarteCommande
                        key={c.id}
                        c={c}
                        fuseau={fuseau}
                        maintenant={maintenant}
                        etablissement={etablissement}
                        occupe={occupe === c.id}
                        {...actionsCarte(c)}
                      />
                    ))}
                    {parColonne[col.id].length === 0 && (
                      <p className="rounded-lg border border-dashed border-bordure p-4 text-center text-xs text-texte-secondaire">
                        Rien pour l&apos;instant
                      </p>
                    )}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </>
      )}

      <Modale
        ouvert={!!acceptation}
        titre={
          acceptation
            ? `Accepter la commande ${numeroCourt(acceptation.commande.numero)}`
            : ""
        }
        description={fiche.acceptation === "delai" ? "Le client reçoit un message avec le délai annoncé." : "Le client reçoit un message avec l'heure prévue."}
        onFermer={() => setAcceptation(null)}
        largeur="sm"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setAcceptation(null)}>
              Annuler
            </Bouton>
            <Bouton
              disabled={!!occupe}
              onClick={async () => {
                if (
                  acceptation &&
                  (await action("accepter", {
                    id: acceptation.commande.id,
                    ...(fiche.acceptation === "delai" ? { delai: acceptation.delai } : { minutes: Number(acceptation.minutes) }),
                  }))
                )
                  setAcceptation(null);
              }}
            >
              Accepter
            </Bouton>
          </>
        }
      >
        {acceptation && fiche.acceptation === "delai" && (
          <Champ
            label={acceptation.commande.mode === "livraison" ? "Délai de livraison (facultatif)" : "Retrait possible (facultatif)"}
            placeholder={acceptation.commande.mode === "livraison" ? "demain dans la journée" : "à partir de demain 10 h"}
            maxLength={80}
            aide="Annoncé au client tel que vous l'écrivez."
            value={acceptation.delai}
            onChange={(e) => setAcceptation({ ...acceptation, delai: e.target.value })}
          />
        )}
        {acceptation && fiche.acceptation === "preparation" && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {[10, 15, 20, 30, 45, 60].map((m) => (
                <Bouton
                  key={m}
                  taille="petit"
                  variante={
                    acceptation.minutes === String(m)
                      ? "principal"
                      : "secondaire"
                  }
                  onClick={() =>
                    setAcceptation({ ...acceptation, minutes: String(m) })
                  }
                >
                  {m} min
                </Bouton>
              ))}
            </div>
            <Champ
              label="Temps de préparation (minutes)"
              type="number"
              inputMode="numeric"
              min={0}
              max={600}
              value={acceptation.minutes}
              onChange={(e) =>
                setAcceptation({ ...acceptation, minutes: e.target.value })
              }
            />
            {(() => {
              const min = Number(acceptation.minutes);
              if (!Number.isInteger(min) || min < 0 || min > 600) return null;
              const livraison = acceptation.commande.mode === "livraison";
              const total = min + (livraison ? etablissement.delaiLivraison : 0);
              const annonce = heure(new Date(maintenant + total * 60_000).toISOString(), fuseau);
              return (
                <p className="text-sm text-texte-secondaire">
                  {livraison
                    ? <>Heure annoncée au client : <span className="font-semibold text-encre">arrivée vers {annonce}</span> ({min} min de préparation + {etablissement.delaiLivraison} min de livraison).</>
                    : <>Heure annoncée au client : <span className="font-semibold text-encre">prête vers {annonce}</span>.</>}
                </p>
              );
            })()}
          </div>
        )}
      </Modale>

      <Modale
        ouvert={!!refus}
        titre={
          refus
            ? `Refuser la commande ${numeroCourt(refus.commande.numero)}`
            : ""
        }
        description={fiche.refus.description}
        onFermer={() => setRefus(null)}
        largeur="sm"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setRefus(null)}>
              Annuler
            </Bouton>
            <Bouton
              variante="danger"
              disabled={
                !!occupe || (refus?.type === "rupture" && !refus.produit)
              }
              onClick={async () => {
                if (
                  refus &&
                  (await action("refuser", {
                    id: refus.commande.id,
                    type: refus.type,
                    produit: refus.type === "rupture" ? refus.produit : undefined,
                    motif: refus.type === "libre" ? refus.autre : undefined,
                  }))
                )
                  setRefus(null);
              }}
            >
              Refuser
            </Bouton>
          </>
        }
      >
        {refus && (
          <div className="space-y-2">
            {TYPES_MOTIF_REFUS.map((m) => (
              <label
                key={m.code}
                className="flex cursor-pointer items-center gap-3 rounded-lg border border-bordure p-3 text-sm text-encre"
              >
                <input
                  type="radio"
                  name="motif"
                  className="accent-encre"
                  checked={refus.type === m.code}
                  onChange={() => setRefus({ ...refus, type: m.code })}
                />
                {fiche.refus.motifs[m.code] ?? m.libelle}
              </label>
            ))}
            {refus.type === "rupture" && (
              <ListeDeroulante
                label={fiche.refus.produit}
                value={refus.produit}
                onChange={(e) => setRefus({ ...refus, produit: e.target.value })}
              >
                {[...new Set(refus.commande.articles.map(nomArticle))].map((nom) => (
                  <option key={nom} value={nom}>
                    {nom}
                  </option>
                ))}
              </ListeDeroulante>
            )}
            {refus.type === "libre" && (
              <Champ
                label="Note interne (facultative)"
                maxLength={300}
                value={refus.autre}
                onChange={(e) => setRefus({ ...refus, autre: e.target.value })}
              />
            )}
          </div>
        )}
      </Modale>
    </div>
  );
}

// Nom de l'article dans un refus : une boutique précise la taille ou la couleur.
const nomArticle = (a: Commande["articles"][number]) => (estArticleBoutique(a) ? libelleArticle(a) : a.nom);

function CarteCommande({
  c,
  fuseau,
  maintenant,
  etablissement,
  occupe,
  onAccepter,
  onRefuser,
  onStatut,
  onPayee,
  onCourse,
  onLivreurs,
  onRembourse,
  onRenvoyerCaisse,
  onCreerCourse,
  onAnnulerCourse,
  onLivreur,
  onReclamation,
}: {
  c: Commande;
  fuseau: string;
  maintenant: number;
  etablissement: EtabVue;
  occupe: boolean;
  onAccepter: () => void;
  onRefuser: () => void;
  onStatut: (s: StatutCommande) => void;
  onPayee: () => void;
  onCourse: () => void;
  onLivreurs: () => void;
  onRembourse: () => void;
  onRenvoyerCaisse: () => void;
  onCreerCourse: () => void;
  onAnnulerCourse: () => void;
  onLivreur: (v: { nom: string; telephone: string }) => void;
  onReclamation: () => void;
}) {
  const [copie, setCopie] = useState(false);
  const fiche = FICHES_METIER[c.metier === "commerce" ? "commerce" : "restaurant"];
  const boutique = fiche.code === "commerce";
  const Icone = boutique && c.mode === "a_emporter" ? Store : ICONES_MODE[c.mode];
  const maps = boutique && c.mode === "livraison" ? (c.adresse?.lien_maps ?? lienMaps(c.adresse)) : null;
  const suivant = TRANSITIONS[c.statut];
  const prochaine: { statut: StatutCommande; libelle: string } | null =
    c.statut === "acceptee"
      ? { statut: "en_preparation", libelle: "En préparation" }
      : c.statut === "en_preparation"
        ? { statut: "prete", libelle: "Prête" }
        : c.statut === "prete"
          ? c.mode === "livraison"
            ? { statut: "en_livraison", libelle: "En livraison" }
            : { statut: "terminee", libelle: "Terminée" }
          : c.statut === "en_livraison"
            ? { statut: "terminee", libelle: "Terminée" }
            : null;
  const suiviEnEchec = Object.entries(c.suivi_client ?? {}).find(
    ([, s]) => s.moyen === "aucun" && s.erreur,
  );
  const nouvelle = c.statut === "nouvelle";
  const delaiReglages = c.mode === "livraison" ? etablissement.delais?.livraison : etablissement.delais?.retrait;
  const lieu = boutique
    ? c.delai_annonce || delaiReglages || "Délai à convenir"
    : c.mode === "sur_place"
      ? c.table_nom
        ? /^\d+$/.test(c.table_nom)
          ? `Table ${c.table_nom}`
          : c.table_nom
        : "Sur place"
      : c.creneau
        ? `${c.mode === "livraison" ? "Livraison" : "Retrait"} à ${heure(c.creneau, fuseau)}`
        : "Dès que possible";

  return (
    <article
      className={`rounded-lg border bg-carte p-3 shadow-[var(--shadow-carte)] ${(c.alertes_allergie ?? []).length ? "border-2 border-erreur" : nouvelle ? "border-2 border-attention" : "border-bordure"}`}
      aria-label={`Commande ${numeroCourt(c.numero)}`}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-xl font-bold tabular-nums text-encre">
            {numeroCourt(c.numero)}
          </p>
          <p className="text-xs text-texte-secondaire">
            {(boutique ? jourEtHeure : heure)(c.created_at, fuseau)} · {depuis(c.created_at, maintenant)}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 whitespace-nowrap">
          <Pastille ton={c.mode === "livraison" ? "info" : "neutre"}>
            <Icone className="h-3 w-3" aria-hidden="true" />
            {fiche.modes[c.mode]}
          </Pastille>
          {!nouvelle && c.statut !== "terminee" && (
            <span className="text-xs text-texte-secondaire">
              {libelleStatutCommande(c.statut)}
            </span>
          )}
        </div>
      </header>

      {(c.alertes_allergie ?? []).length > 0 && (
        <div role="alert" className="mt-2 rounded-md bg-erreur-pastel px-2 py-1.5 text-erreur-pastel-texte">
          <p className="flex items-center gap-1 text-sm font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            ALLERGIE signalée après la commande
          </p>
          {(c.alertes_allergie ?? []).map((a) => (
            <div key={a.le} className="mt-0.5 text-xs">
              <p className="font-semibold">
                {a.texte} · {heure(a.le, fuseau)}
              </p>
              {a.plats.length > 0 && <p>Contient l&apos;allergène d&apos;après sa fiche : {a.plats.join(", ")}</p>}
              {a.caisse === "deja_transmise" && <p>Déjà transmise à la caisse : prévenez-la.</p>}
            </div>
          ))}
          <p className="mt-0.5 text-xs">Aucune garantie d&apos;absence de traces : vérifiez la préparation.</p>
        </div>
      )}
      {c.reclamation_resume && (
        <div className="mt-2 rounded-md bg-attention-pastel px-2 py-1.5 text-xs text-attention-pastel-texte">
          <p className="text-sm font-semibold">Réclamation</p>
          <p>{c.reclamation_resume}</p>
          {!c.reclamation_geste ? (
            <p className="mt-0.5">Transférée à votre équipe : répondez dans la boîte de réception.</p>
          ) : c.reclamation_geste.startsWith("À valider") ? (
            <p className="mt-0.5 font-semibold">
              Geste à valider : {c.reclamation_geste.replace(/^À valider : /, "")} · <a href="#reclamations" className="underline">voir le dossier</a>
            </p>
          ) : c.reclamation_geste.startsWith("Geste refusé") ? (
            <p className="mt-0.5 font-semibold">{c.reclamation_geste}</p>
          ) : (
            <p className="mt-0.5 font-semibold">Geste accordé : {c.reclamation_geste}</p>
          )}
        </div>
      )}
      <p className="mt-2 text-sm font-semibold text-encre">{lieu}</p>
      {c.pret_estime_le && !boutique && !["terminee", "en_livraison"].includes(c.statut) && (
        <p className="text-xs text-texte-secondaire">
          Prête vers {heure(c.pret_estime_le, fuseau)}
          {c.heure_confirmee_caisse && (
            <>
              {" "}· {c.mode === "livraison" ? "livraison" : c.mode === "sur_place" ? "service" : "retrait"} confirmé{c.mode === "livraison" ? "e" : ""} par la caisse à {heure(c.heure_confirmee_caisse, fuseau)}
            </>
          )}
        </p>
      )}
      {c.nom_client && (
        <p className="truncate text-xs text-texte-secondaire">{c.nom_client}</p>
      )}
      {c.mode === "livraison" && c.adresse && (
        <p className="mt-1 flex items-start gap-1 text-xs text-encre">
          <MapPin className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            {adresseComplete(c.adresse)}
            {c.adresse.zone ? ` (${c.adresse.zone})` : ""}
          </span>
        </p>
      )}
      {boutique && (maps || c.telephone_client || c.conversation_id) && (
        <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-bleu-texte">
          {maps && (
            <a href={maps} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1">
              <MapPin className="h-3 w-3" aria-hidden="true" /> Itinéraire
            </a>
          )}
          {c.telephone_client && (
            <a href={`tel:${c.telephone_client}`} className="inline-flex min-h-8 items-center gap-1">
              <Phone className="h-3 w-3" aria-hidden="true" /> {c.telephone_client}
            </a>
          )}
          {c.conversation_id && (
            <Link href={`/dashboard/messages?c=${c.conversation_id}`} className="inline-flex min-h-8 items-center gap-1">
              <MessageCircle className="h-3 w-3" aria-hidden="true" /> Conversation
            </Link>
          )}
        </p>
      )}

      <ul className="mt-3 space-y-1.5 border-t border-bordure pt-2">
        {c.articles.map((a) => (
          <li key={a.id} className="text-sm">
            <span className="font-semibold tabular-nums text-encre">
              {a.quantite} ×
            </span>{" "}
            <span className="text-encre">{a.nom}</span>
            {(a.options.length > 0 || a.choix.length > 0 || reference(a)) && (
              <p className="pl-5 text-xs text-texte-secondaire">
                {[
                  ...a.choix.map((x) => x.nom),
                  ...a.options.map((o) => o.nom),
                  ...(reference(a) ? [`réf. ${reference(a)}`] : []),
                ].join(" · ")}
              </p>
            )}
            {a.remarque && (
              <p className="ml-5 mt-0.5 rounded bg-attention-pastel px-1.5 py-0.5 text-xs font-medium text-attention-pastel-texte">
                {a.remarque}
              </p>
            )}
          </li>
        ))}
      </ul>
      {c.remarque && (
        <p className="mt-2 rounded bg-attention-pastel px-2 py-1 text-xs font-medium text-attention-pastel-texte">
          Remarque : {c.remarque}
        </p>
      )}

      {((c.frais_service ?? 0) > 0 || (c.remises ?? []).some((r) => r.montant > 0)) && (
        <ul className="mt-2 space-y-0.5 text-xs text-texte-secondaire">
          {(c.frais_service ?? 0) > 0 && <li>Frais de service : {formaterPrix(c.frais_service ?? 0, c.devise)}</li>}
          {(c.remises ?? []).filter((r) => r.montant > 0).map((r) => (
            <li key={r.libelle}>Remise ({r.libelle}) : -{formaterPrix(r.montant, c.devise)}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-bordure pt-2 text-sm">
        <span className="font-semibold tabular-nums text-encre">
          {formaterPrix(c.total, c.devise)}
        </span>
        <Pastille
          ton={
            c.paiement_statut === "payee"
              ? "succes"
              : c.paiement_statut === "a_rembourser"
                ? "attention"
                : "neutre"
          }
        >
          {c.paiement_statut === "payee"
            ? c.paiement_mode === "en_ligne"
              ? "Payée en ligne"
              : "Payée"
            : c.paiement_statut === "a_rembourser"
              ? "À rembourser"
              : c.paiement_statut === "remboursee"
                ? "Remboursée"
                : c.paiement_mode === "en_ligne"
                  ? "Lien de paiement envoyé"
                  : boutique && c.paiement_mode === "sur_place" ? "En boutique" : libellePaiement(c.paiement_mode)}
        </Pastille>
      </div>
      {c.paiement_fournisseur && c.paiement_statut !== "a_payer" && (
        <p className="mt-1 text-xs text-texte-secondaire">
          {[
            c.paiement_moyen ?? nomFournisseur(c.paiement_fournisseur),
            c.paiement_reference ? `réf. ${c.paiement_reference}` : null,
            c.paiement_mode_test ? "mode test" : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {c.paiement_statut === "a_rembourser" && (
        <div className="mt-2 space-y-2 rounded-lg border border-attention bg-attention-pastel p-2 text-xs text-attention-pastel-texte">
          <p>
            Payée en ligne puis {c.statut === "annulee" ? "annulée" : "refusée"}
            {c.remboursement?.erreur ? ` (remboursement automatique impossible : ${c.remboursement.erreur.replace(/[.\s]+$/, "")})` : ""} : remboursez le client depuis votre compte{" "}
            {nomFournisseur(c.paiement_fournisseur)}, puis confirmez ici. Le client sait que le remboursement est en cours.
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={c.paiement_lien_tableau ?? (c.paiement_fournisseur ? DEFINITIONS_PAIEMENT[c.paiement_fournisseur].tableau : "#")}
              target="_blank"
              rel="noopener noreferrer"
              className={classesBouton("secondaire", "petit")}
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Ouvrir {nomFournisseur(c.paiement_fournisseur)}
            </a>
            <Bouton taille="petit" disabled={occupe} onClick={onRembourse}>
              Remboursée
            </Bouton>
          </div>
        </div>
      )}

      {c.mode === "livraison" && (c.livraison_prestataire === "caisse" || (etablissement.expedition === "caisse" && !c.livraison_statut)) ? (
        <>
          <BlocLivraisonCaisse c={c} fuseau={fuseau} etablissement={etablissement} />
          {["acceptee", "en_preparation", "prete", "en_livraison"].includes(c.statut) && (
            <div className="text-xs">
              <LivreurManuel nom={c.livreur_nom ?? null} telephone={c.livreur_telephone ?? null} occupe={occupe} onEnregistrer={onLivreur} />
            </div>
          )}
        </>
      ) : c.mode === "livraison" && (c.livraison_statut || etablissement.expedition === "uber_direct" || etablissement.expedition === "stuart") ? (
        <BlocLivraison
          c={c}
          fuseau={fuseau}
          etablissement={etablissement}
          occupe={occupe}
          onCreer={onCreerCourse}
          onAnnuler={onAnnulerCourse}
          onCourseManuelle={onCourse}
        />
      ) : c.mode === "livraison" &&
        ["acceptee", "en_preparation", "prete", "en_livraison"].includes(
          c.statut,
        ) && (
          <div className="mt-3 rounded-lg bg-brume p-2 text-xs">
            {etablissement.expedition === "prestataire" ? (
              <div className="space-y-2">
                <p className="font-medium text-encre">
                  Course{" "}
                  {etablissement.prestataire
                    ? `(${etablissement.prestataire})`
                    : "à commander"}
                </p>
                <details>
                  <summary className="cursor-pointer text-bleu-texte">
                    Voir les infos de la course
                  </summary>
                  <pre className="mt-1 whitespace-pre-wrap break-all font-sans text-texte-secondaire">
                    {texteCourse(c, etablissement)}
                  </pre>
                </details>
                <div className="flex flex-wrap gap-2">
                  <Bouton
                    taille="petit"
                    variante="secondaire"
                    icone={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                    onClick={async () => {
                      await navigator.clipboard.writeText(
                        texteCourse(c, etablissement),
                      );
                      setCopie(true);
                      setTimeout(() => setCopie(false), 2000);
                    }}
                  >
                    {copie ? "Copié" : "Copier"}
                  </Bouton>
                  {c.course_commandee_le ? (
                    <Pastille ton="succes">
                      Course commandée à {heure(c.course_commandee_le, fuseau)}
                    </Pastille>
                  ) : (
                    <Bouton taille="petit" disabled={occupe} onClick={onCourse}>
                      Course commandée
                    </Bouton>
                  )}
                </div>
              </div>
            ) : c.livreurs_prevenus_le ? (
              <p className="text-encre">
                Course envoyée aux livreurs à{" "}
                {heure(c.livreurs_prevenus_le, fuseau)}
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-texte-secondaire">
                  {etablissement.livreurs > 0
                    ? "La course part aux livreurs quand la commande est prête."
                    : "Aucun livreur avec accord dans les réglages."}
                </span>
                {etablissement.livreurs > 0 && (
                  <Bouton
                    taille="petit"
                    variante="secondaire"
                    disabled={occupe}
                    onClick={onLivreurs}
                  >
                    Envoyer maintenant
                  </Bouton>
                )}
              </div>
            )}
            <LivreurManuel nom={c.livreur_nom ?? null} telephone={c.livreur_telephone ?? null} occupe={occupe} onEnregistrer={onLivreur} />
          </div>
        )}

      {suiviEnEchec && (
        <p className="mt-2 flex items-start gap-1 text-xs text-attention-pastel-texte">
          <MessageCircle
            className="mt-0.5 h-3 w-3 shrink-0"
            aria-hidden="true"
          />
          Client non prévenu : {suiviEnEchec[1].erreur}
        </p>
      )}

      <BlocCaisse c={c} occupe={occupe} onRenvoyer={onRenvoyerCaisse} />
      <ModificationsCaisse c={c} />

      <div className="mt-3 flex flex-wrap gap-2">
        {nouvelle && (
          <>
            <Bouton
              className="flex-1"
              disabled={occupe}
              icone={<Check className="h-4 w-4" aria-hidden="true" />}
              onClick={onAccepter}
            >
              Accepter
            </Bouton>
            <Bouton variante="secondaire" disabled={occupe} onClick={onRefuser}>
              Refuser
            </Bouton>
          </>
        )}
        {prochaine && suivant.includes(prochaine.statut) && (
          <Bouton
            className="flex-1"
            disabled={occupe}
            onClick={() => onStatut(prochaine.statut)}
          >
            {prochaine.libelle}
          </Bouton>
        )}
        {(c.statut === "acceptee" || (boutique && c.statut === "en_preparation")) && (
          <Bouton variante="discret" disabled={occupe} onClick={onRefuser}>
            Refuser
          </Bouton>
        )}
        {c.paiement_statut === "a_payer" && !nouvelle && !["refusee", "annulee"].includes(c.statut) && (
          <Bouton
            variante="secondaire"
            disabled={occupe}
            icone={<Store className="h-4 w-4" aria-hidden="true" />}
            onClick={onPayee}
          >
            Payée
          </Bouton>
        )}
        {/* R4 : une réclamation empêche la demande d'avis Google. */}
        {!nouvelle && !["refusee", "annulee"].includes(c.statut) && (
          <Bouton variante="discret" taille="petit" disabled={occupe} onClick={onReclamation} title={c.reclamation_le ? "Retirer la réclamation" : boutique ? "Le client se plaint : la commande est repérée sur cet écran." : "Le client se plaint : aucune demande d'avis ne lui sera envoyée pour cette commande."}>
            {c.reclamation_le ? "Réclamation signalée · retirer" : "Réclamation"}
          </Bouton>
        )}
      </div>
    </article>
  );
}

// Modifications faites dans la caisse (HubRise, migration 073) : articles
// ajoutés ou retirés, nouveau total, note du restaurant. La commande prise
// par l'assistant reste affichée telle qu'elle a été validée par le client.
function ModificationsCaisse({ c }: { c: Commande }) {
  const m = c.caisse_modifications;
  if (!m) return null;
  return (
    <div className="mt-2 space-y-1 rounded-lg border border-attention bg-attention-pastel p-2 text-xs text-attention-pastel-texte">
      <p className="font-medium">Modifiée dans la caisse</p>
      {m.articles.length > 0 && <p>Articles : {m.articles.map((a) => `${a.quantite} × ${a.nom}`).join(", ")}</p>}
      {m.retires.length > 0 && <p>Retirés : {m.retires.join(", ")}</p>}
      {m.total != null && Math.abs(m.total - c.total) >= 0.01 && <p>Nouveau total : {formaterPrix(m.total, c.devise)} (au lieu de {formaterPrix(c.total, c.devise)})</p>}
      {m.note_restaurant && <p>Note du restaurant : {m.note_restaurant}</p>}
    </div>
  );
}

// État de la commande côté caisse (HubRise) : envoyée, en cours d'envoi, ou à
// traiter ici quand la caisse ne l'a pas reçue ou l'a rejetée.
function BlocCaisse({ c, occupe, onRenvoyer }: { c: Commande; occupe: boolean; onRenvoyer: () => void }) {
  if (!c.hubrise_statut) return null;
  if (c.hubrise_statut === "envoyee") {
    return (
      <div className="mt-2 space-y-1 text-xs">
        <p className="flex items-center gap-1 text-texte-secondaire">
          <Store className="h-3 w-3 shrink-0" aria-hidden="true" />
          {LIBELLES_STATUT_CAISSE[c.hubrise_statut_caisse ?? "new"] ?? "Envoyée à la caisse"}
        </p>
        {c.hubrise_order_id && <p className="truncate font-mono text-texte-secondaire">HubRise : {c.hubrise_order_id}</p>}
        {c.hubrise_relais_erreur && (
          <p className="text-attention-pastel-texte">Gérée dans la caisse : le dernier changement fait ici n&apos;a pas pu y être reporté ({c.hubrise_relais_erreur}).</p>
        )}
      </div>
    );
  }
  if (c.hubrise_statut === "a_envoyer" || c.hubrise_statut === "erreur") {
    return (
      <p className="mt-2 flex items-start gap-1 text-xs text-texte-secondaire">
        <Store className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
        {c.hubrise_statut === "erreur" ? `Envoi à la caisse : nouvel essai en cours (${c.hubrise_tentatives} essai${c.hubrise_tentatives > 1 ? "s" : ""}).` : "Envoi à la caisse en cours…"}
      </p>
    );
  }
  const rejetee = c.hubrise_statut === "rejetee";
  const aTraiter = ["nouvelle", "acceptee", "en_preparation"].includes(c.statut);
  return (
    <div role={aTraiter ? "alert" : undefined} className={`mt-2 space-y-2 rounded-lg border p-2 text-xs ${aTraiter ? "border-erreur bg-erreur-pastel text-erreur-pastel-texte" : "border-bordure text-texte-secondaire"}`}>
      <p className="font-medium">
        {rejetee ? "Refusée dans la caisse" : "Non transmise à la caisse (erreur technique)"}
        {c.hubrise_erreur ? ` : ${c.hubrise_erreur.replace(/[.\s]+$/, "")}` : ""}.{aTraiter ? " Confirmez-la manuellement depuis cet écran." : ""}
      </p>
      {aTraiter && c.statut === "nouvelle" && <p>Le client n&apos;a rien reçu à ce sujet : il est prévenu dès que vous acceptez ou refusez la commande.</p>}
      {!rejetee && ["nouvelle", "acceptee", "en_preparation"].includes(c.statut) && (
        <Bouton taille="petit" variante="secondaire" disabled={occupe} onClick={onRenvoyer}>
          Renvoyer à la caisse
        </Bouton>
      )}
    </div>
  );
}
