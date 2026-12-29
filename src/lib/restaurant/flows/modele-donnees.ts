// Données d'une réponse du point de terminaison, complétées d'après le data
// model déclaré de l'écran cible (commun au menu à listes et au menu classique).
//
// WhatsApp exige que la réponse fournisse exactement les champs déclarés,
// du bon type (sinon « payload-schema-error » et « Une erreur s'est
// produite »). « error_message » est une clé réservée : WhatsApp l'affiche en
// bandeau d'erreur et la retire des données avant de remplir l'écran. Elle
// n'est donc jamais déclarée dans un data model (journal du 29/12 à 03:06:44 :
// « Required [key=data.error_message] … should be present in 3P data » sur
// PRODUIT_A, alors que la réponse contenait error_message: "").

export const CLES_RESERVEES_FLOW = ["error_message"] as const;

type Definition = { type: string; items?: { type?: string } };

function valeurNeutre(def: Definition): unknown {
  if (def.type === "boolean") return false;
  if (def.type === "number") return 0;
  if (def.type === "array") return [];
  return "";
}

function valeurConforme(def: Definition, v: unknown): unknown {
  if (v === undefined || v === null) return valeurNeutre(def);
  switch (def.type) {
    case "string":
      return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";
    case "boolean":
      return typeof v === "boolean" ? v : false;
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? v : Number.isFinite(Number(v)) && v !== "" ? Number(v) : 0;
    case "array": {
      if (!Array.isArray(v)) return [];
      return def.items?.type === "string" ? v.filter((x): x is string => typeof x === "string") : v;
    }
    default:
      return v;
  }
}

// Exactement les champs déclarés (valeur absente ou de mauvais type → valeur
// neutre du type), aucun champ en trop ; « error_message » gardé seulement
// s'il porte un texte (bandeau d'erreur).
export function completerSelonModele(declares: Record<string, Definition>, data: Record<string, unknown>): Record<string, unknown> {
  const sortie: Record<string, unknown> = {};
  for (const [nom, def] of Object.entries(declares)) {
    if ((CLES_RESERVEES_FLOW as readonly string[]).includes(nom)) continue;
    sortie[nom] = valeurConforme(def, data[nom]);
  }
  if (typeof data.error_message === "string" && data.error_message.trim()) sortie.error_message = data.error_message;
  return sortie;
}
