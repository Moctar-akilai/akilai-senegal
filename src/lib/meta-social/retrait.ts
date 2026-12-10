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

// Charge du message d'origine une fois effacée par un retrait : plus aucun
// contenu, et marquée pour ne jamais être enregistrée si elle est traitée
// après coup.
export function chargeEffacee(objetMeta: string, compte: string, messaging: Objet, mid: string): Objet {
  return { objet: objetMeta, compte, efface_par_retrait: true, messaging: chargeRetrait(messaging, mid) };
}
