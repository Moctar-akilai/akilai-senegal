// Puce de filtre (calendrier, médiathèque, éditeur) : sobre, Encre si active.
export const classeFiltre = (actif: boolean) =>
  `inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
    actif ? "border-encre bg-encre text-white" : "border-bordure bg-carte text-encre hover:bg-brume"
  }`;
