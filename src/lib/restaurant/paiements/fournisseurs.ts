import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { libelleMoyen, montantStripe, type Fournisseur } from "./paiements-commun";

// ============================================================================
// Module Restaurant, R1-c : appels aux fournisseurs de paiement avec les clés
// du restaurant (fetch, sans SDK). Les clés ne sont jamais journalisées ni
// placées dans une URL : en-têtes seulement. Toute réponse est revérifiée
// (montant, devise) avant de marquer une commande payée.
// ============================================================================

export type Cles = Record<string, string>;
export type Fetch = typeof fetch;

export class ErreurFournisseur extends Error {
  constructor(message: string, public code: "cle_invalide" | "autorisation" | "indisponible" | "refus" = "refus", public status = 400) {
    super(message);
    this.name = "ErreurFournisseur";
  }
}

export type EntreeLien = {
  commandeId: string;
  reference: string; // ex. « Commande #048 »
  restaurant: string;
  montant: number;
  devise: "XOF" | "EUR";
  expireLe: Date;
  maintenant: Date;
  urlRetour: string;
  urlNotification: string;
  client: { nom: string | null; telephone: string | null; email: string | null };
  test: boolean;
  // Stripe : carte seule par défaut (Apple Pay et Google Pay en font partie
  // dans Checkout) ; true = moyens activés dans le tableau de bord Stripe
  // (Bancontact, EPS, Amazon Pay…), réglé par établissement.
  stripeTousMoyens?: boolean;
};

// Moyens proposés par Stripe Checkout : « card » seul couvre la carte
// bancaire, Apple Pay et Google Pay (portefeuilles de la carte, affichés
// quand l'appareil et le domaine le permettent).
export function moyensStripe(e: Pick<EntreeLien, "stripeTousMoyens">): Record<string, string> {
  return e.stripeTousMoyens ? {} : { "payment_method_types[0]": "card" };
}
export type LienCree = { referenceExterne: string; url: string; lienTableau: string | null };
export type EtatPaiement = {
  statut: "payee" | "en_attente" | "echouee" | "expiree";
  moyen: string | null;
  reference: string | null;
  lienTableau: string | null;
};
export type Attendu = { montant: number; devise: "XOF" | "EUR"; test: boolean };

const TIMEOUT = 12_000;

async function lireJson(r: Response): Promise<Record<string, unknown>> {
  try {
    const v = await r.json();
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

// --- Stripe ----------------------------------------------------------------------

const STRIPE = "https://api.stripe.com/v1";

function formulaire(valeurs: Record<string, string | number>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(valeurs)) p.append(k, String(v));
  return p;
}

async function stripe(f: Fetch, cle: string, methode: "GET" | "POST" | "DELETE", chemin: string, corps?: URLSearchParams, idempotence?: string) {
  let r: Response;
  try {
    r = await f(`${STRIPE}${chemin}`, {
      method: methode,
      headers: { Authorization: `Bearer ${cle}`, ...(corps ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(idempotence ? { "Idempotency-Key": idempotence } : {}) },
      body: corps,
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch {
    throw new ErreurFournisseur("Stripe ne répond pas pour l'instant. Réessayez dans un moment.", "indisponible", 502);
  }
  const json = await lireJson(r);
  if (r.status === 401) throw new ErreurFournisseur("Stripe refuse cette clé : vérifiez-la ou créez-en une nouvelle.", "cle_invalide");
  if (r.status === 403) throw new ErreurFournisseur("Cette clé n'a pas l'autorisation nécessaire.", "autorisation");
  if (r.status >= 500) throw new ErreurFournisseur("Stripe ne répond pas pour l'instant. Réessayez dans un moment.", "indisponible", 502);
  if (!r.ok) throw new ErreurFournisseur(`Stripe a refusé la demande${str(obj(json.error).code) ? ` (${str(obj(json.error).code)})` : ""}.`, "refus");
  return json;
}

export async function verifierCleStripe(cles: Cles, f: Fetch = fetch): Promise<{ compteNom: string | null }> {
  try {
    await stripe(f, cles.cle, "GET", "/checkout/sessions?limit=1");
  } catch (e) {
    if (e instanceof ErreurFournisseur && e.code === "autorisation") {
      throw new ErreurFournisseur("Cette clé n'a pas l'autorisation « Checkout Sessions : Écriture ». Modifiez la clé restreinte dans Stripe (Développeurs → Clés API) puis réessayez.", "autorisation");
    }
    throw e;
  }
  return { compteNom: null };
}

// Crée l'adresse de notification sur le compte Stripe du restaurant.
// null si la clé n'a pas l'autorisation Webhook Endpoints (repli : vérification régulière).
export async function creerWebhookStripe(cles: Cles, url: string, f: Fetch = fetch): Promise<{ id: string; secret: string } | null> {
  const corps = formulaire({ url, description: "AkilAI : paiement des commandes" });
  for (const ev of ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"]) corps.append("enabled_events[]", ev);
  try {
    const r = await stripe(f, cles.cle, "POST", "/webhook_endpoints", corps);
    const id = str(r.id);
    const secret = str(r.secret);
    return id && secret ? { id, secret } : null;
  } catch (e) {
    if (e instanceof ErreurFournisseur && (e.code === "autorisation" || e.code === "refus")) return null;
    throw e;
  }
}

export async function supprimerWebhookStripe(cles: Cles, id: string, f: Fetch = fetch) {
  await stripe(f, cles.cle, "DELETE", `/webhook_endpoints/${encodeURIComponent(id)}`).catch(() => undefined);
}

export async function creerLienStripe(cles: Cles, e: EntreeLien, f: Fetch = fetch): Promise<LienCree> {
  // Stripe impose une expiration d'au moins 30 minutes : AkilAI expire
  // lui-même la session à son propre délai si celui-ci est plus court.
  const expiration = Math.max(e.expireLe.getTime(), e.maintenant.getTime() + 31 * 60_000);
  const corps = formulaire({
    mode: "payment",
    "line_items[0][quantity]": 1,
    "line_items[0][price_data][currency]": e.devise.toLowerCase(),
    "line_items[0][price_data][unit_amount]": montantStripe(e.montant, e.devise),
    "line_items[0][price_data][product_data][name]": `${e.reference} — ${e.restaurant}`.slice(0, 120),
    success_url: e.urlRetour,
    cancel_url: e.urlRetour,
    expires_at: Math.floor(expiration / 1000),
    client_reference_id: e.commandeId,
    "metadata[commande_id]": e.commandeId,
    "payment_intent_data[metadata][commande_id]": e.commandeId,
    "payment_intent_data[description]": `${e.reference} — ${e.restaurant}`.slice(0, 200),
    ...moyensStripe(e),
  });
  if (e.client.email) corps.append("customer_email", e.client.email);
  const r = await stripe(f, cles.cle, "POST", "/checkout/sessions", corps);
  const id = str(r.id);
  const url = str(r.url);
  if (!id || !url) throw new ErreurFournisseur("Stripe n'a pas renvoyé de lien de paiement.", "indisponible", 502);
  return { referenceExterne: id, url, lienTableau: null };
}

// Page de paiement AkilAI (migration 075) : session Checkout intégrée à la
// page (ui_mode = embedded), affichée par Stripe.js avec la clé publiable du
// restaurant. Carte, Apple Pay, Google Pay et double authentification sont
// gérés par Stripe. Retour en fin de paiement seulement si le moyen l'exige
// (redirect_on_completion = if_required) ; la commande n'est marquée payée
// que par le webhook ou la vérification du serveur.
export type SessionIntegree = { referenceExterne: string; clientSecret: string };

export async function creerSessionIntegreeStripe(cles: Cles, e: EntreeLien & { urlPage: string }, f: Fetch = fetch): Promise<SessionIntegree> {
  const expiration = Math.max(e.expireLe.getTime(), e.maintenant.getTime() + 31 * 60_000);
  const corps = formulaire({
    mode: "payment",
    ui_mode: "embedded",
    redirect_on_completion: "if_required",
    return_url: `${e.urlPage}?fin=1`,
    "line_items[0][quantity]": 1,
    "line_items[0][price_data][currency]": e.devise.toLowerCase(),
    "line_items[0][price_data][unit_amount]": montantStripe(e.montant, e.devise),
    "line_items[0][price_data][product_data][name]": `${e.reference} — ${e.restaurant}`.slice(0, 120),
    expires_at: Math.floor(expiration / 1000),
    client_reference_id: e.commandeId,
    "metadata[commande_id]": e.commandeId,
    "payment_intent_data[metadata][commande_id]": e.commandeId,
    "payment_intent_data[description]": `${e.reference} — ${e.restaurant}`.slice(0, 200),
    ...moyensStripe(e),
  });
  if (e.client.email) corps.append("customer_email", e.client.email);
  const r = await stripe(f, cles.cle, "POST", "/checkout/sessions", corps);
  const id = str(r.id);
  const secret = str(r.client_secret);
  if (!id || !secret) throw new ErreurFournisseur("Stripe n'a pas renvoyé de session de paiement.", "indisponible", 502);
  return { referenceExterne: id, clientSecret: secret };
}

// Apple Pay et Google Pay dans une page intégrée : le domaine de la page doit
// être enregistré sur le compte Stripe du restaurant (Payment Method
// Domains). Facultatif : sans l'autorisation, la carte reste proposée.
export async function enregistrerDomaineStripe(cles: Cles, domaine: string, f: Fetch = fetch): Promise<"ok" | "autorisation" | "erreur"> {
  try {
    await stripe(f, cles.cle, "POST", "/payment_method_domains", formulaire({ domain_name: domaine }));
    return "ok";
  } catch (e) {
    if (e instanceof ErreurFournisseur && e.code === "autorisation") return "autorisation";
    // Domaine déjà enregistré : Stripe répond 400 (resource_already_exists).
    if (e instanceof ErreurFournisseur && /already|exist/i.test(e.message)) return "ok";
    return "erreur";
  }
}

function moyenStripe(session: Record<string, unknown>): string | null {
  const pi = obj(session.payment_intent);
  const pm = obj(pi.payment_method);
  const wallet = str(obj(obj(pm.card).wallet).type);
  if (wallet) return libelleMoyen(wallet);
  if (str(pm.type)) return libelleMoyen(str(pm.type));
  const types = Array.isArray(session.payment_method_types) ? (session.payment_method_types as string[]) : [];
  return types.length === 1 ? libelleMoyen(types[0]) : null;
}

export async function verifierPaiementStripe(cles: Cles, sessionId: string, attendu: Attendu, f: Fetch = fetch): Promise<EtatPaiement> {
  const chemin = `/checkout/sessions/${encodeURIComponent(sessionId)}`;
  let s: Record<string, unknown>;
  try {
    s = await stripe(f, cles.cle, "GET", `${chemin}?expand[]=payment_intent.payment_method`);
  } catch (e) {
    // Sans l'autorisation PaymentIntents : lecture simple de la session.
    if (e instanceof ErreurFournisseur && e.code === "autorisation") s = await stripe(f, cles.cle, "GET", chemin);
    else throw e;
  }
  const piId = typeof s.payment_intent === "string" ? s.payment_intent : str(obj(s.payment_intent).id);
  const lienTableau = `https://dashboard.stripe.com/${attendu.test ? "test/" : ""}payments${piId ? `/${piId}` : ""}`;
  const base = { moyen: moyenStripe(s), reference: piId ?? sessionId, lienTableau };
  if (s.status === "complete" && s.payment_status === "paid") {
    const montantOk = Number(s.amount_total) >= montantStripe(attendu.montant, attendu.devise) && String(s.currency).toUpperCase() === attendu.devise;
    if (!montantOk) {
      console.error("[restaurant] Paiement Stripe : montant ou devise inattendus", { session: sessionId });
      return { ...base, statut: "echouee" };
    }
    return { ...base, statut: "payee" };
  }
  if (s.status === "expired") return { ...base, statut: "expiree" };
  return { ...base, statut: "en_attente" };
}

export async function annulerLienStripe(cles: Cles, sessionId: string, f: Fetch = fetch) {
  await stripe(f, cles.cle, "POST", `/checkout/sessions/${encodeURIComponent(sessionId)}/expire`).catch(() => undefined);
}

// En-tête Stripe-Signature : « t=…,v1=… », HMAC-SHA256 de « t.corps ».
export function verifierSignatureStripe(corps: string, entete: string | null, secret: string, maintenant = new Date(), toleranceS = 300): boolean {
  if (!entete || !secret) return false;
  const parties = entete.split(",").map((p) => p.trim().split("="));
  const t = parties.find(([k]) => k === "t")?.[1];
  const signatures = parties.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || !/^\d+$/.test(t) || signatures.length === 0) return false;
  if (Math.abs(maintenant.getTime() / 1000 - Number(t)) > toleranceS) return false;
  const attendu = createHmac("sha256", secret).update(`${t}.${corps}`, "utf8").digest("hex");
  return signatures.some((s) => egal(s, attendu));
}

function egal(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// --- Flutterwave -------------------------------------------------------------------

const FLW = "https://api.flutterwave.com/v3";

async function flutterwave(f: Fetch, cle: string, methode: "GET" | "POST", chemin: string, corps?: unknown) {
  let r: Response;
  try {
    r = await f(`${FLW}${chemin}`, {
      method: methode,
      headers: { Authorization: `Bearer ${cle}`, ...(corps ? { "Content-Type": "application/json" } : {}) },
      body: corps ? JSON.stringify(corps) : undefined,
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch {
    throw new ErreurFournisseur("Flutterwave ne répond pas pour l'instant. Réessayez dans un moment.", "indisponible", 502);
  }
  const json = await lireJson(r);
  if (r.status === 401 || r.status === 403) throw new ErreurFournisseur("Flutterwave refuse cette clé secrète : vérifiez-la (Settings → API Keys).", "cle_invalide");
  if (r.status >= 500) throw new ErreurFournisseur("Flutterwave ne répond pas pour l'instant. Réessayez dans un moment.", "indisponible", 502);
  return { ok: r.ok && json.status === "success", status: r.status, json };
}

export async function verifierCleFlutterwave(cles: Cles, f: Fetch = fetch): Promise<{ compteNom: string | null }> {
  const r = await flutterwave(f, cles.cle, "GET", "/balances");
  if (!r.ok) throw new ErreurFournisseur("Flutterwave n'a pas accepté cette clé secrète.", "cle_invalide");
  return { compteNom: null };
}

export async function creerLienFlutterwave(cles: Cles, e: EntreeLien, f: Fetch = fetch): Promise<LienCree> {
  const txRef = `akilai-${e.commandeId}`;
  // Flutterwave exige une adresse e-mail : celle du contact si elle est
  // connue, sinon une adresse technique sans boîte de réception.
  const email = e.client.email ?? `commande-${e.commandeId.slice(0, 8)}@clients.akilai.sn`;
  const r = await flutterwave(f, cles.cle, "POST", "/payments", {
    tx_ref: txRef,
    amount: e.montant,
    currency: e.devise,
    redirect_url: e.urlRetour,
    session_duration: Math.min(1440, Math.max(10, Math.round((e.expireLe.getTime() - e.maintenant.getTime()) / 60_000))),
    customer: { email, ...(e.client.telephone ? { phonenumber: e.client.telephone } : {}), ...(e.client.nom ? { name: e.client.nom } : {}) },
    customizations: { title: e.restaurant.slice(0, 60), description: e.reference },
    meta: { commande_id: e.commandeId },
  });
  const url = str(obj(r.json.data).link);
  if (!r.ok || !url) throw new ErreurFournisseur("Flutterwave n'a pas créé le lien de paiement.", "refus", 502);
  return { referenceExterne: txRef, url, lienTableau: null };
}

export async function verifierPaiementFlutterwave(cles: Cles, txRef: string, attendu: Attendu, f: Fetch = fetch): Promise<EtatPaiement> {
  const r = await flutterwave(f, cles.cle, "GET", `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`);
  const d = obj(r.json.data);
  const id = d.id != null ? String(d.id) : null;
  const base = {
    moyen: libelleMoyen(str(d.payment_type)),
    reference: str(d.flw_ref) ?? id,
    lienTableau: id ? `https://app.flutterwave.com/dashboard/transactions/list/${encodeURIComponent(id)}` : "https://app.flutterwave.com/dashboard/transactions/list",
  };
  if (!r.ok) return { ...base, statut: "en_attente" };
  if (d.status === "successful") {
    const montantOk = Number(d.charged_amount ?? d.amount) >= attendu.montant && String(d.currency).toUpperCase() === attendu.devise;
    if (!montantOk) {
      console.error("[restaurant] Paiement Flutterwave : montant ou devise inattendus", { reference: txRef });
      return { ...base, statut: "echouee" };
    }
    return { ...base, statut: "payee" };
  }
  if (d.status === "failed") return { ...base, statut: "echouee" };
  return { ...base, statut: "en_attente" };
}

export function verifierHashFlutterwave(entete: string | null, hash: string) {
  return !!entete && !!hash && egal(entete, hash);
}

// --- PayDunya ------------------------------------------------------------------------

const urlPaydunya = (test: boolean) => (test ? "https://app.paydunya.com/sandbox-api/v1" : "https://app.paydunya.com/api/v1");

async function paydunya(f: Fetch, cles: Cles, test: boolean, methode: "GET" | "POST", chemin: string, corps?: unknown) {
  let r: Response;
  try {
    r = await f(`${urlPaydunya(test)}${chemin}`, {
      method: methode,
      headers: {
        "Content-Type": "application/json",
        "PAYDUNYA-MASTER-KEY": cles.master,
        "PAYDUNYA-PRIVATE-KEY": cles.prive,
        "PAYDUNYA-TOKEN": cles.jeton,
      },
      body: corps ? JSON.stringify(corps) : undefined,
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch {
    throw new ErreurFournisseur("PayDunya ne répond pas pour l'instant. Réessayez dans un moment.", "indisponible", 502);
  }
  if (r.status >= 500) throw new ErreurFournisseur("PayDunya ne répond pas pour l'instant. Réessayez dans un moment.", "indisponible", 502);
  return { status: r.status, json: await lireJson(r) };
}

const CLE_REFUSEE = /key|cl[ée]|token|autoris|authent|application|invalid.*(master|private)|unauthori[sz]ed/i;

// PayDunya n'a pas d'appel « qui suis-je » : AkilAI demande la confirmation
// d'une facture qui n'existe pas. Des clés refusées donnent une erreur
// d'authentification ; des clés acceptées, « facture introuvable ».
export async function verifierClesPaydunya(cles: Cles, test: boolean, f: Fetch = fetch): Promise<{ compteNom: string | null }> {
  const r = await paydunya(f, cles, test, "GET", "/checkout-invoice/confirm/akilai_verification");
  const texte = `${str(r.json.response_text) ?? ""} ${str(r.json.description) ?? ""}`;
  if (r.status === 401 || r.status === 403 || (r.json.response_code !== "00" && CLE_REFUSEE.test(texte))) {
    throw new ErreurFournisseur("PayDunya refuse ces clés : vérifiez la Master Key, la clé privée et le token (même application, même mode).", "cle_invalide");
  }
  return { compteNom: null };
}

export async function creerLienPaydunya(cles: Cles, e: EntreeLien, f: Fetch = fetch): Promise<LienCree> {
  if (e.devise !== "XOF") throw new ErreurFournisseur("PayDunya n'accepte que le franc CFA (XOF).", "refus");
  const r = await paydunya(f, cles, e.test, "POST", "/checkout-invoice/create", {
    invoice: { total_amount: Math.round(e.montant), description: `${e.reference} — ${e.restaurant}`.slice(0, 200) },
    store: { name: e.restaurant.slice(0, 60) },
    actions: { cancel_url: e.urlRetour, return_url: e.urlRetour, callback_url: e.urlNotification },
    custom_data: { commande_id: e.commandeId },
  });
  const token = str(r.json.token);
  const url = str(r.json.response_text);
  if (r.json.response_code !== "00" || !token || !url || !/^https:\/\//.test(url)) throw new ErreurFournisseur("PayDunya n'a pas créé le lien de paiement.", "refus", 502);
  return { referenceExterne: token, url, lienTableau: null };
}

export async function verifierPaiementPaydunya(cles: Cles, token: string, attendu: Attendu, f: Fetch = fetch): Promise<EtatPaiement> {
  const r = await paydunya(f, cles, attendu.test, "GET", `/checkout-invoice/confirm/${encodeURIComponent(token)}`);
  const j = r.json;
  const invoice = obj(j.invoice);
  const base = {
    moyen: libelleMoyen(str(j.payment_method) ?? str(obj(j.customer).payment_method) ?? str(invoice.payment_method)),
    reference: str(j.receipt_identifier) ?? str(invoice.token) ?? token,
    lienTableau: "https://paydunya.com/dashboard",
  };
  if (j.response_code !== "00") return { ...base, statut: "en_attente" };
  if (j.status === "completed") {
    const total = Number(invoice.total_amount ?? j.total_amount);
    if (Number.isFinite(total) && total < attendu.montant) {
      console.error("[restaurant] Paiement PayDunya : montant inattendu", { reference: token });
      return { ...base, statut: "echouee" };
    }
    return { ...base, statut: "payee" };
  }
  if (j.status === "cancelled" || j.status === "failed") return { ...base, statut: "echouee" };
  return { ...base, statut: "en_attente" };
}

// IPN PayDunya : data[hash] = SHA-512 de la Master Key.
export function verifierHashPaydunya(hashRecu: string | null, master: string) {
  if (!hashRecu || !master) return false;
  return egal(hashRecu.toLowerCase(), createHash("sha512").update(master, "utf8").digest("hex"));
}

// --- Aiguillage ---------------------------------------------------------------------

export type DependancesFournisseurs = { fetch?: Fetch };

export async function verifierCles(f: Fournisseur, cles: Cles, test: boolean, deps: DependancesFournisseurs = {}) {
  const fe = deps.fetch ?? fetch;
  if (f === "stripe") return verifierCleStripe(cles, fe);
  if (f === "flutterwave") return verifierCleFlutterwave(cles, fe);
  return verifierClesPaydunya(cles, test, fe);
}

export async function creerLien(f: Fournisseur, cles: Cles, e: EntreeLien, deps: DependancesFournisseurs = {}) {
  const fe = deps.fetch ?? fetch;
  if (f === "stripe") return creerLienStripe(cles, e, fe);
  if (f === "flutterwave") return creerLienFlutterwave(cles, e, fe);
  return creerLienPaydunya(cles, e, fe);
}

export async function verifierPaiement(f: Fournisseur, cles: Cles, reference: string, attendu: Attendu, deps: DependancesFournisseurs = {}) {
  const fe = deps.fetch ?? fetch;
  if (f === "stripe") return verifierPaiementStripe(cles, reference, attendu, fe);
  if (f === "flutterwave") return verifierPaiementFlutterwave(cles, reference, attendu, fe);
  return verifierPaiementPaydunya(cles, reference, attendu, fe);
}

// --- Remboursement automatique (commande refusée ou annulée après paiement) ------
// Un seul essai par commande (clé d'idempotence Stripe = id de la commande) ;
// tout échec laisse la commande « À rembourser » avec la raison, le restaurant
// rembourse alors depuis son compte.

export type ResultatRemboursement = { ok: true; reference: string | null } | { ok: false; raison: string };

export async function rembourserStripe(cles: Cles, sessionId: string, idempotence: string, f: Fetch = fetch): Promise<ResultatRemboursement> {
  try {
    const s = await stripe(f, cles.cle, "GET", `/checkout/sessions/${encodeURIComponent(sessionId)}`);
    const pi = typeof s.payment_intent === "string" ? s.payment_intent : str(obj(s.payment_intent).id);
    if (!pi) return { ok: false, raison: "Paiement Stripe introuvable." };
    const r = await stripe(f, cles.cle, "POST", "/refunds", formulaire({ payment_intent: pi, "metadata[origine]": "akilai" }), `akilai-remboursement-${idempotence}`);
    return { ok: true, reference: str(r.id) };
  } catch (e) {
    if (e instanceof ErreurFournisseur && e.code === "autorisation") return { ok: false, raison: "La clé Stripe n'a pas l'autorisation « Refunds : Écriture »." };
    return { ok: false, raison: e instanceof ErreurFournisseur ? e.message : "Stripe n'a pas pu rembourser." };
  }
}

export async function rembourserFlutterwave(cles: Cles, txRef: string, montant: number, f: Fetch = fetch): Promise<ResultatRemboursement> {
  try {
    const v = await flutterwave(f, cles.cle, "GET", `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`);
    const id = obj(v.json.data).id;
    if (!v.ok || id == null) return { ok: false, raison: "Paiement Flutterwave introuvable." };
    const r = await flutterwave(f, cles.cle, "POST", `/transactions/${encodeURIComponent(String(id))}/refund`, { amount: montant });
    if (!r.ok) return { ok: false, raison: "Flutterwave a refusé le remboursement." };
    const d = obj(r.json.data);
    return { ok: true, reference: d.id != null ? String(d.id) : null };
  } catch (e) {
    return { ok: false, raison: e instanceof ErreurFournisseur ? e.message : "Flutterwave n'a pas pu rembourser." };
  }
}

export async function rembourserPaiement(f: Fournisseur, cles: Cles, reference: string, e: { montant: number; idempotence: string }, deps: DependancesFournisseurs = {}): Promise<ResultatRemboursement> {
  const fe = deps.fetch ?? fetch;
  if (f === "stripe") return rembourserStripe(cles, reference, e.idempotence, fe);
  if (f === "flutterwave") return rembourserFlutterwave(cles, reference, e.montant, fe);
  return { ok: false, raison: "PayDunya ne propose pas de remboursement automatique." };
}

export async function annulerLien(f: Fournisseur, cles: Cles, reference: string, deps: DependancesFournisseurs = {}) {
  if (f === "stripe") await annulerLienStripe(cles, reference, deps.fetch ?? fetch);
  // Flutterwave et PayDunya : pas d'annulation d'un lien par l'API ; un
  // paiement arrivé après coup est marqué « À rembourser ».
}
