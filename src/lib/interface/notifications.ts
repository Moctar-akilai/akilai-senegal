// ============================================================================
// Retour visuel des actions : notifications éphémères (toasts) et suppressions
// annulables. Magasin partagé par toute l'application (dashboard et
// backoffice), sans dépendance à React : `notifier.succes("Horaires
// enregistrés")` s'appelle depuis n'importe quel composant ou fonction ;
// `ZoneNotifications` (src/components/ui/Notifications.tsx) l'affiche.
//
// Durées : succès 4 s, information 5 s, erreur 8 s (avec bouton de
// fermeture), suppression annulable 6 s. Une notification survolée ou qui a
// le focus ne disparaît pas (le délai reprend ensuite).
//
// Suppression annulable (`supprimerAvecAnnulation`) : l'élément est retiré de
// l'écran tout de suite, l'action serveur n'est envoyée qu'à la fin des 6 s ;
// « Annuler » le remet et rien n'est envoyé. Si la page est fermée ou
// rechargée avant la fin du délai, les suppressions en attente partent tout
// de suite (`fetch` keepalive), pour ne jamais perdre une suppression voulue.
// ============================================================================

export type TypeNotification = "succes" | "erreur" | "info";

export type Notification = {
  id: number;
  type: TypeNotification;
  message: string;
  // Bouton d'action (« Annuler ») : la notification se ferme après le clic.
  action?: { libelle: string; executer: () => void };
  duree: number;
  // Compte à rebours visible (suppression annulable).
  compteARebours?: boolean;
};

export const DUREES: Record<TypeNotification | "annulation", number> = {
  succes: 4000,
  info: 5000,
  erreur: 8000,
  annulation: 6000,
};

// Au-delà, la plus ancienne est retirée (la pile ne couvre jamais l'écran).
export const MAX_NOTIFICATIONS = 3;

type Ecouteur = () => void;

let notifications: Notification[] = [];
let prochainId = 1;
const ecouteurs = new Set<Ecouteur>();

function publier() {
  for (const e of ecouteurs) e();
}

export function abonner(e: Ecouteur): () => void {
  ecouteurs.add(e);
  return () => ecouteurs.delete(e);
}

export function lireNotifications(): Notification[] {
  return notifications;
}

const VIDE: Notification[] = [];
export function lireNotificationsServeur(): Notification[] {
  return VIDE;
}

export function afficher(n: Omit<Notification, "id" | "duree"> & { duree?: number }): number {
  const id = prochainId++;
  // Message long : le temps de le lire (60 ms par caractère, 12 s au plus).
  const duree = n.duree ?? Math.min(12000, Math.max(DUREES[n.type], n.message.length * 60));
  // Même message déjà affiché (double clic, actions répétées) : on le remplace.
  const sansDoublon = notifications.filter((x) => !(x.message === n.message && x.type === n.type && !x.action));
  notifications = [...sansDoublon, { ...n, id, duree }].slice(-MAX_NOTIFICATIONS);
  publier();
  return id;
}

export function fermer(id: number) {
  const avant = notifications.length;
  notifications = notifications.filter((n) => n.id !== id);
  if (notifications.length !== avant) publier();
}

// Message d'erreur montré à l'utilisateur : celui du serveur (déjà en
// français, sans jargon), sinon un texte générique utile.
export function messageErreur(erreur: unknown, defaut = "L'action n'a pas abouti. Réessayez dans un instant."): string {
  if (typeof erreur === "string" && erreur.trim()) return erreur.trim();
  if (erreur && typeof erreur === "object" && "error" in erreur && typeof (erreur as { error: unknown }).error === "string") {
    return (erreur as { error: string }).error;
  }
  return defaut;
}

// Nombre de succès annoncés depuis le chargement : `useEtatAction` s'en sert
// pour savoir si l'action qui vient de finir a réussi.
let compteurSucces = 0;
export function lireCompteurSucces() {
  return compteurSucces;
}

// Texte d'un succès : court, sans point final (« Horaires enregistrés »).
export const texteSucces = (m: string) => m.trim().replace(/\.$/, "");

export const notifier = {
  succes: (message: string) => {
    compteurSucces++;
    return afficher({ type: "succes", message: texteSucces(message) });
  },
  erreur: (message: string) => afficher({ type: "erreur", message }),
  info: (message: string) => afficher({ type: "info", message }),
  // Résultat d'une écriture `{ ok, error }` : succès ou erreur selon le cas.
  resultat: (r: { ok: boolean; error?: string }, succes: string) => (r.ok ? notifier.succes(succes) : notifier.erreur(messageErreur(r.error))),
};

// Remplacent les anciens petits textes de confirmation des pages : mêmes
// appels (`setErreur(r.error)`, `setMessage({ ok, texte })`), affichés en
// notification. `null` (remise à zéro avant une action) ne fait rien.
export function afficherErreur(m: string | null | undefined) {
  if (m) notifier.erreur(m);
}
export function afficherSucces(m: string | null | undefined) {
  if (m) notifier.succes(m);
}
export function afficherMessage(m: { ok?: boolean; type?: string; texte: string } | null | undefined) {
  if (!m?.texte) return;
  const erreur = m.ok === false || m.type === "erreur";
  if (erreur) notifier.erreur(m.texte);
  else if (m.type === "info") notifier.info(m.texte);
  else notifier.succes(m.texte);
}

// ---------------------------------------------------------------------------
// Suppressions annulables
// ---------------------------------------------------------------------------

export type ResultatAction = { ok: boolean; error?: string };

export type DemandeSuppression = {
  // Texte de la notification : « Réponse rapide supprimée ».
  message: string;
  // Retire l'élément de l'écran (appelé tout de suite).
  masquer?: () => void;
  // Le remet (Annuler, ou échec de l'action serveur).
  restaurer?: () => void;
  // Action serveur, appelée à la fin du délai.
  executer: () => Promise<ResultatAction>;
  // Même action en `fetch` keepalive si la page se ferme avant la fin du délai.
  envoiDeSecours?: { url: string; corps: Record<string, unknown> };
  // Après une suppression réussie (rafraîchir la page, naviguer…).
  apres?: () => void;
  duree?: number;
};

type EnAttente = { demande: DemandeSuppression; minuterie: ReturnType<typeof setTimeout>; notification: number };

const enAttente = new Map<number, EnAttente>();
let prochaineSuppression = 1;

async function executerSuppression(id: number) {
  const e = enAttente.get(id);
  if (!e) return;
  enAttente.delete(id);
  fermer(e.notification);
  let r: ResultatAction;
  try {
    r = await e.demande.executer();
  } catch {
    r = { ok: false };
  }
  if (r.ok) {
    e.demande.apres?.();
  } else {
    e.demande.restaurer?.();
    notifier.erreur(messageErreur(r.error, "La suppression n'a pas abouti : l'élément a été remis."));
  }
}

export function supprimerAvecAnnulation(demande: DemandeSuppression): number {
  const id = prochaineSuppression++;
  const duree = demande.duree ?? DUREES.annulation;
  demande.masquer?.();
  const notification = afficher({
    type: "info",
    message: demande.message,
    duree,
    compteARebours: true,
    action: {
      libelle: "Annuler",
      executer: () => annulerSuppression(id),
    },
  });
  const minuterie = setTimeout(() => void executerSuppression(id), duree);
  enAttente.set(id, { demande, minuterie, notification });
  return id;
}

export function annulerSuppression(id: number): boolean {
  const e = enAttente.get(id);
  if (!e) return false;
  clearTimeout(e.minuterie);
  enAttente.delete(id);
  fermer(e.notification);
  e.demande.restaurer?.();
  notifier.info("Suppression annulée");
  return true;
}

export function suppressionsEnAttente(): number {
  return enAttente.size;
}

// Page fermée ou rechargée : les suppressions en attente partent tout de suite.
export function envoyerSuppressionsEnAttente(envoyer: (url: string, corps: string) => void = envoiKeepalive) {
  for (const [id, e] of enAttente) {
    clearTimeout(e.minuterie);
    enAttente.delete(id);
    fermer(e.notification);
    if (e.demande.envoiDeSecours) envoyer(e.demande.envoiDeSecours.url, JSON.stringify(e.demande.envoiDeSecours.corps));
    else void e.demande.executer().catch(() => undefined);
  }
}

function envoiKeepalive(url: string, corps: string) {
  try {
    void fetch(url, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: corps }).catch(() => undefined);
  } catch {
    // La page se ferme : rien d'autre à faire.
  }
}

// Raccourcis pour les deux routes d'écriture.
export function secoursDashboard(action: string, payload: Record<string, unknown>) {
  return { url: "/api/dashboard/write", corps: { action, ...payload } };
}
export function secoursAdmin(action: string, payload: Record<string, unknown>) {
  return { url: "/api/admin/write", corps: { action, ...payload } };
}

// Tests uniquement.
export function reinitialiserNotifications() {
  for (const e of enAttente.values()) clearTimeout(e.minuterie);
  enAttente.clear();
  notifications = [];
  publier();
}

// ---------------------------------------------------------------------------
// Éléments masqués pendant une suppression annulable : une liste rendue par
// le serveur (plats, formules…) les cache jusqu'à la fin du délai, même
// après une navigation (fiche → liste). `useElementsMasques` (Notifications.tsx).
// ---------------------------------------------------------------------------

let masques: ReadonlySet<string> = new Set();
const ecouteursMasques = new Set<Ecouteur>();

export function abonnerMasques(e: Ecouteur): () => void {
  ecouteursMasques.add(e);
  return () => ecouteursMasques.delete(e);
}
export function lireMasques(): ReadonlySet<string> {
  return masques;
}
const AUCUN_MASQUE: ReadonlySet<string> = new Set();
export function lireMasquesServeur(): ReadonlySet<string> {
  return AUCUN_MASQUE;
}
export function masquerElement(id: string) {
  if (masques.has(id)) return;
  masques = new Set([...masques, id]);
  for (const e of ecouteursMasques) e();
}
export function demasquerElement(id: string) {
  if (!masques.has(id)) return;
  const s = new Set(masques);
  s.delete(id);
  masques = s;
  for (const e of ecouteursMasques) e();
}
