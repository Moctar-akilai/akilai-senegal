// ============================================================================
// Coût réel par commande (facturation, étape 1, migration 077) — sans
// dépendance serveur. La consommation (messages, jetons OpenAI, modèles
// WhatsApp) est figée sur la commande ; les tarifs unitaires, réglés dans le
// backoffice, sont appliqués ici : changer un tarif recalcule tout.
// ============================================================================

export type JetonsConsommes = { entree: number; sortie: number; appels?: number };

export type Consommation = {
  entrants: number;
  sortants: number;
  sortants_ia?: number;
  jetons: Record<string, JetonsConsommes>;
  // Modèles WhatsApp de la fenêtre, par devise (prix réel Twilio, sinon estimé).
  modeles: Record<string, { montant: number; nombre: number }>;
  fenetre?: { debut: string; fin: string };
  calcule_le?: string;
};

export type TarifsCoutsReels = {
  twilio_entrant_usd: number;
  twilio_sortant_usd: number;
  openai_usd_par_million: Record<string, { entree: number; sortie: number }>;
  taux_usd_eur: number;
  reference_commande_eur: number;
  reference_commande_xof: number;
};

// Parité fixe du franc CFA (UEMOA) avec l'euro.
export const XOF_PAR_EUR = 655.957;

export type DetailCout = {
  twilio_usd: number;
  openai_usd: number;
  modeles_usd: number;
  total_usd: number;
  total_eur: number;
  // Modèle OpenAI sans tarif réglé (coût compté à 0) : signalé à l'écran.
  modeles_sans_tarif: string[];
};

const nombre = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : 0);

// Lecture tolérante d'une consommation stockée en jsonb.
export function lireConsommation(v: unknown): Consommation | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const jetons: Record<string, JetonsConsommes> = {};
  if (o.jetons && typeof o.jetons === "object") {
    for (const [m, j] of Object.entries(o.jetons as Record<string, Record<string, unknown>>)) {
      jetons[m] = { entree: nombre(j?.entree), sortie: nombre(j?.sortie), appels: nombre(j?.appels) };
    }
  }
  const modeles: Consommation["modeles"] = {};
  if (o.modeles && typeof o.modeles === "object") {
    for (const [d, x] of Object.entries(o.modeles as Record<string, Record<string, unknown>>)) {
      modeles[d.toUpperCase()] = { montant: nombre(x?.montant), nombre: nombre(x?.nombre) };
    }
  }
  return {
    entrants: nombre(o.entrants),
    sortants: nombre(o.sortants),
    sortants_ia: nombre(o.sortants_ia),
    jetons,
    modeles,
    fenetre: o.fenetre as Consommation["fenetre"],
    calcule_le: typeof o.calcule_le === "string" ? o.calcule_le : undefined,
  };
}

// Tarif OpenAI d'un modèle : nom exact, sinon le plus long préfixe connu
// (« gpt-4o-mini-2024-07-18 » → « gpt-4o-mini »).
export function tarifOpenAI(tarifs: TarifsCoutsReels, modele: string): { entree: number; sortie: number } | null {
  const t = tarifs.openai_usd_par_million;
  if (t[modele]) return t[modele];
  const prefixe = Object.keys(t)
    .filter((k) => modele.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return prefixe ? t[prefixe] : null;
}

// Montant d'une devise ramené en USD (USD, EUR, XOF ; autre devise ignorée).
function enUsd(montant: number, devise: string, tarifs: TarifsCoutsReels): number {
  const d = devise.toUpperCase();
  if (d === "USD") return montant;
  if (d === "EUR") return montant / tarifs.taux_usd_eur;
  if (d === "XOF") return montant / XOF_PAR_EUR / tarifs.taux_usd_eur;
  return 0;
}

export function coutConsommation(c: Consommation, tarifs: TarifsCoutsReels): DetailCout {
  const twilio = c.entrants * tarifs.twilio_entrant_usd + c.sortants * tarifs.twilio_sortant_usd;
  let openai = 0;
  const sansTarif: string[] = [];
  for (const [modele, j] of Object.entries(c.jetons)) {
    const t = tarifOpenAI(tarifs, modele);
    if (!t) {
      if (j.entree + j.sortie > 0) sansTarif.push(modele);
      continue;
    }
    openai += (j.entree * t.entree + j.sortie * t.sortie) / 1_000_000;
  }
  const modeles = Object.entries(c.modeles).reduce((s, [d, x]) => s + enUsd(Math.abs(x.montant), d, tarifs), 0);
  const total = twilio + openai + modeles;
  return { twilio_usd: twilio, openai_usd: openai, modeles_usd: modeles, total_usd: total, total_eur: total * tarifs.taux_usd_eur, modeles_sans_tarif: sansTarif };
}

export const eurVersDevise = (eur: number, devise: string) => (devise.toUpperCase() === "XOF" ? eur * XOF_PAR_EUR : eur);

export type LigneCoutCommande = { etablissementId: string; devise: string; conso: Consommation };

export type SyntheseCouts = {
  etablissementId: string;
  devise: string;
  commandes: number;
  entrants: number;
  sortants: number;
  jetonsEntree: number;
  jetonsSortie: number;
  twilioEur: number;
  openaiEur: number;
  modelesEur: number;
  totalEur: number;
  // Moyennes par commande, dans la devise de l'établissement.
  moyenne: number;
  moyenneMessages: number;
  reference: number;
  // Part du prix de comparaison mangée par le coût (0,25 = 25 %).
  partReference: number | null;
  modelesSansTarif: string[];
};

// Synthèse par établissement (et ligne « total » en euros si demandé).
export function synthetiser(lignes: LigneCoutCommande[], tarifs: TarifsCoutsReels): SyntheseCouts[] {
  const parEtab = new Map<string, SyntheseCouts>();
  for (const l of lignes) {
    const d = coutConsommation(l.conso, tarifs);
    const s =
      parEtab.get(l.etablissementId) ??
      parEtab
        .set(l.etablissementId, {
          etablissementId: l.etablissementId,
          devise: l.devise.toUpperCase(),
          commandes: 0,
          entrants: 0,
          sortants: 0,
          jetonsEntree: 0,
          jetonsSortie: 0,
          twilioEur: 0,
          openaiEur: 0,
          modelesEur: 0,
          totalEur: 0,
          moyenne: 0,
          moyenneMessages: 0,
          reference: 0,
          partReference: null,
          modelesSansTarif: [],
        })
        .get(l.etablissementId)!;
    s.commandes += 1;
    s.entrants += l.conso.entrants;
    s.sortants += l.conso.sortants;
    for (const j of Object.values(l.conso.jetons)) {
      s.jetonsEntree += j.entree;
      s.jetonsSortie += j.sortie;
    }
    s.twilioEur += d.twilio_usd * tarifs.taux_usd_eur;
    s.openaiEur += d.openai_usd * tarifs.taux_usd_eur;
    s.modelesEur += d.modeles_usd * tarifs.taux_usd_eur;
    s.totalEur += d.total_eur;
    for (const m of d.modeles_sans_tarif) if (!s.modelesSansTarif.includes(m)) s.modelesSansTarif.push(m);
  }
  for (const s of parEtab.values()) {
    s.moyenne = s.commandes ? eurVersDevise(s.totalEur / s.commandes, s.devise) : 0;
    s.moyenneMessages = s.commandes ? (s.entrants + s.sortants) / s.commandes : 0;
    s.reference = s.devise === "XOF" ? tarifs.reference_commande_xof : tarifs.reference_commande_eur;
    s.partReference = s.reference > 0 ? s.moyenne / s.reference : null;
  }
  return [...parEtab.values()].sort((a, b) => b.commandes - a.commandes);
}

// Validation des tarifs envoyés par le formulaire du backoffice.
export function validerTarifs(v: Record<string, unknown>): { ok: TarifsCoutsReels } | { erreur: string } {
  const n = (k: string, min: number, max: number) => {
    const x = typeof v[k] === "number" ? (v[k] as number) : typeof v[k] === "string" && (v[k] as string).trim() ? Number(String(v[k]).replace(",", ".")) : NaN;
    return Number.isFinite(x) && x >= min && x <= max ? x : null;
  };
  const entrant = n("twilio_entrant_usd", 0, 1);
  const sortant = n("twilio_sortant_usd", 0, 1);
  const taux = n("taux_usd_eur", 0.1, 10);
  const refEur = n("reference_commande_eur", 0, 1000);
  const refXof = n("reference_commande_xof", 0, 1_000_000);
  if (entrant === null || sortant === null) return { erreur: "Frais Twilio invalides (entre 0 et 1 USD par message)." };
  if (taux === null) return { erreur: "Taux USD → EUR invalide." };
  if (refEur === null || refXof === null) return { erreur: "Prix de comparaison invalide." };
  const brut = v.openai_usd_par_million;
  if (!brut || typeof brut !== "object" || Array.isArray(brut)) return { erreur: "Tarifs OpenAI invalides." };
  const openai: TarifsCoutsReels["openai_usd_par_million"] = {};
  for (const [modele, t] of Object.entries(brut as Record<string, Record<string, unknown>>)) {
    const nom = modele.trim();
    if (!/^[a-z0-9][a-z0-9.\-:]{1,60}$/i.test(nom)) return { erreur: `Nom de modèle invalide : ${modele}.` };
    const e = Number(String(t?.entree ?? "").replace(",", "."));
    const s = Number(String(t?.sortie ?? "").replace(",", "."));
    if (!Number.isFinite(e) || !Number.isFinite(s) || e < 0 || s < 0 || e > 1000 || s > 1000) return { erreur: `Prix invalides pour ${nom}.` };
    openai[nom] = { entree: e, sortie: s };
  }
  if (Object.keys(openai).length > 20) return { erreur: "20 modèles au plus." };
  return { ok: { twilio_entrant_usd: entrant, twilio_sortant_usd: sortant, openai_usd_par_million: openai, taux_usd_eur: taux, reference_commande_eur: refEur, reference_commande_xof: refXof } };
}
