// Heure figée du serveur Next.js pendant les captures (chargé par NODE_OPTIONS).
const FIGEE = Date.parse(process.env.CAPTURES_MAINTENANT);
const Reelle = Date;
global.Date = class extends Reelle {
  constructor(...a) {
    if (a.length) super(...a);
    else super(FIGEE);
  }
  // Propres à la classe : Next.js recopie seulement ses propriétés directes.
  static parse(t) {
    return Reelle.parse(t);
  }
  static UTC(...a) {
    return Reelle.UTC(...a);
  }
  static now() {
    return FIGEE;
  }
};
