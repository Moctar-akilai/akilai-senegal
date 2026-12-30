// ============================================================================
// Émetteur des factures et règles de TVA (migration 078) — sans dépendance
// serveur. Aucune valeur fiscale dans le code : taux et mentions sont réglés
// dans le backoffice après validation du comptable.
// ============================================================================

export type TypeClient = "particulier" | "professionnel";

export type RegleTva = {
  id?: string;
  pays: string; // code ISO, « UE » ou « * »
  type_client: TypeClient | "*";
  libelle: string;
  taux: number;
  autoliquidation: boolean;
  exige_numero_tva: boolean;
  mention: string;
  actif: boolean;
};

export type Emetteur = {
  raison_sociale: string;
  forme_juridique: string;
  adresse: string;
  pays: string;
  identifiants: { libelle: string; valeur: string }[];
  email: string;
  telephone: string;
  conditions_paiement: string;
  mentions_pied: string;
};

// États membres de l'Union européenne (codes ISO 3166-1).
export const PAYS_UE = ["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK"];

// Règle la plus précise pour un client : pays + type, pays + tous, UE + type,
// UE + tous, tous + type, tous + tous. Règle qui exige un numéro de TVA
// ignorée sans numéro. null = aucune règle : la facture ne peut pas être émise.
export function regleTvaApplicable(regles: RegleTva[], pays: string | null, type: TypeClient | null, numeroTva: string | null): RegleTva | null {
  const p = (pays ?? "").toUpperCase();
  const actives = regles.filter((r) => r.actif && (!r.exige_numero_tva || !!numeroTva?.trim()));
  const zones = [p, PAYS_UE.includes(p) ? "UE" : null, "*"].filter((z): z is string => !!z);
  for (const zone of zones) {
    for (const t of [type, "*"] as const) {
      if (!t) continue;
      const r = actives.find((x) => x.pays === zone && x.type_client === t);
      if (r) return r;
    }
  }
  return null;
}

const nombre = (v: unknown) => (typeof v === "number" ? v : Number(String(v ?? "").replace(/\s/g, "").replace(",", ".")));

export function validerRegleTva(v: Record<string, unknown>): { ok: RegleTva } | { erreur: string } {
  const pays = String(v.pays ?? "").trim().toUpperCase();
  if (!/^([A-Z]{2}|UE|\*)$/.test(pays)) return { erreur: "Pays invalide (code à 2 lettres, UE ou *)." };
  const type_client = v.type_client === "particulier" || v.type_client === "professionnel" || v.type_client === "*" ? v.type_client : null;
  if (!type_client) return { erreur: "Type de client invalide." };
  const libelle = String(v.libelle ?? "").trim();
  if (!libelle || libelle.length > 60) return { erreur: "Libellé requis (60 caractères au plus)." };
  const taux = nombre(v.taux);
  if (!Number.isFinite(taux) || taux < 0 || taux > 100) return { erreur: "Taux invalide (0 à 100)." };
  const mention = String(v.mention ?? "").trim();
  if (mention.length > 500) return { erreur: "Mention trop longue (500 caractères)." };
  const autoliquidation = v.autoliquidation === true;
  if (autoliquidation && taux !== 0) return { erreur: "Une règle d'autoliquidation a un taux de 0." };
  if (autoliquidation && !mention) return { erreur: "Indiquez la mention d'autoliquidation à imprimer sur la facture." };
  return {
    ok: { pays, type_client, libelle, taux: Math.round(taux * 100) / 100, autoliquidation, exige_numero_tva: v.exige_numero_tva === true, mention, actif: v.actif !== false },
  };
}

export function validerEmetteur(v: Record<string, unknown>): { ok: Emetteur } | { erreur: string } {
  const t = (k: string, max: number) => String(v[k] ?? "").trim().slice(0, max + 1);
  const e: Emetteur = {
    raison_sociale: t("raison_sociale", 120),
    forme_juridique: t("forme_juridique", 60),
    adresse: t("adresse", 300),
    pays: t("pays", 2).toUpperCase(),
    identifiants: [],
    email: t("email", 120),
    telephone: t("telephone", 40),
    conditions_paiement: t("conditions_paiement", 500),
    mentions_pied: t("mentions_pied", 1000),
  };
  const limites: [keyof Emetteur, number][] = [["raison_sociale", 120], ["forme_juridique", 60], ["adresse", 300], ["email", 120], ["telephone", 40], ["conditions_paiement", 500], ["mentions_pied", 1000]];
  for (const [k, max] of limites) if ((e[k] as string).length > max) return { erreur: "Un champ est trop long." };
  if (!e.raison_sociale) return { erreur: "Raison sociale requise." };
  if (!/^[A-Z]{2}$/.test(e.pays)) return { erreur: "Pays invalide (code à 2 lettres)." };
  if (e.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.email)) return { erreur: "Adresse e-mail invalide." };
  const ids = Array.isArray(v.identifiants) ? v.identifiants : [];
  if (ids.length > 10) return { erreur: "10 identifiants au plus." };
  for (const i of ids as Record<string, unknown>[]) {
    const libelle = String(i?.libelle ?? "").trim();
    const valeur = String(i?.valeur ?? "").trim();
    if (!libelle && !valeur) continue;
    if (!libelle || libelle.length > 40 || valeur.length > 80) return { erreur: "Identifiant invalide (libellé 40, valeur 80 caractères)." };
    e.identifiants.push({ libelle, valeur });
  }
  return { ok: e };
}
