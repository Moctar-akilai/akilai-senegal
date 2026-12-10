// ============================================================================
// Identifiants de messages Instagram.
//
// Instagram ne renvoie pas le même identifiant pour un même message :
// - l'API d'envoi (POST /{ig}/messages) répond message_id =
//   « new_ig_dm_item:1:IGMessageID:<compte>:<fil>:<message> » ;
// - l'écho (webhook, message.is_echo) porte mid =
//   « ig_dm_item:1:IGMessageID:<compte>:<fil>:<message> ».
// Les deux sont encodés en base64 « à la Meta » (Z → ZA, + → ZB, / → ZC,
// = → ZD). Et l'écho Instagram ne donne pas toujours app_id. Pour
// reconnaître un écho de nos propres envois, on compare donc la partie
// commune « 1:IGMessageID:… ».
// Messenger renvoie le même mid (« m_… ») à l'envoi et dans l'écho.
// ============================================================================

const ECHAPPEMENTS: Record<string, string> = { A: "Z", B: "+", C: "/", D: "=" };
const INVERSE: Record<string, string> = { Z: "ZA", "+": "ZB", "/": "ZC", "=": "ZD" };

export function decoderIdentifiantMeta(identifiant: string): string | null {
  if (!/^[A-Za-z0-9+/=_-]+$/.test(identifiant)) return null;
  let base64 = "";
  for (let i = 0; i < identifiant.length; i++) {
    const c = identifiant[i];
    if (c === "Z") {
      const suivant = ECHAPPEMENTS[identifiant[i + 1] ?? ""];
      if (!suivant) return null;
      base64 += suivant;
      i++;
    } else {
      base64 += c;
    }
  }
  try {
    const texte = Buffer.from(base64, "base64").toString("utf8");
    return /^[\x20-\x7e]+$/.test(texte) ? texte : null;
  } catch {
    return null;
  }
}

export function encoderIdentifiantMeta(texte: string): string {
  return Buffer.from(texte, "utf8")
    .toString("base64")
    .replace(/[Z+/=]/g, (c) => INVERSE[c]);
}

const MOTIF_INSTAGRAM = /^(new_)?ig_dm_item:(.+:IGMessageID:.+)$/;

// Partie commune d'un identifiant Instagram (envoi ou écho), sinon null.
export function cleMessageInstagram(identifiant: string | null | undefined): string | null {
  if (!identifiant) return null;
  const texte = decoderIdentifiantMeta(identifiant);
  const m = texte ? MOTIF_INSTAGRAM.exec(texte) : null;
  return m ? m[2] : null;
}

// Autres écritures possibles du même message (avec ou sans « new_ »).
export function variantesIdentifiantInstagram(identifiant: string): string[] {
  const texte = decoderIdentifiantMeta(identifiant);
  const m = texte ? MOTIF_INSTAGRAM.exec(texte) : null;
  if (!m) return [];
  return [encoderIdentifiantMeta(m[1] ? `ig_dm_item:${m[2]}` : `new_ig_dm_item:${m[2]}`)];
}
