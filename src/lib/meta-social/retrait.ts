// Messages retirés par leur expéditeur (« unsent ») : charge minimale gardée
// dans webhook_events, identifiants seulement, jamais de contenu.

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet => (v && typeof v === "object" && !Array.isArray(v) ? (v as Objet) : {});

export function chargeRetrait(messaging: Objet, mid: string): Objet {
  return {
    sender: objet(messaging.sender),
    recipient: objet(messaging.recipient),
    timestamp: messaging.timestamp ?? null,
    message: { mid, is_deleted: true },
  };
}
