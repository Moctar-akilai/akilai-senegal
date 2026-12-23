import { constants, createCipheriv, createDecipheriv, generateKeyPairSync, privateDecrypt } from "node:crypto";

// ============================================================================
// Chiffrement du point de terminaison des WhatsApp Flows (doc Meta
// « Implementing endpoints for Flows ») :
// - requête : { encrypted_flow_data, encrypted_aes_key, initial_vector } en
//   base64 ; la clé AES-128 est chiffrée en RSA-OAEP (SHA-256, MGF1 SHA-256)
//   avec la clé publique du numéro ; les données en AES-128-GCM, les 16
//   derniers octets étant l'étiquette d'authentification ;
// - réponse : même clé AES, vecteur d'initialisation dont chaque octet est
//   inversé (XOR 0xFF), corps en base64 envoyé en text/plain ;
// - déchiffrement impossible : HTTP 421 (le client WhatsApp relit la clé).
// La clé privée (RSA 2048) est gardée chiffrée en base (chiffrement.ts).
// ============================================================================

export function genererClesFlow(): { publique: string; privee: string } {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { publique: publicKey, privee: privateKey };
}

export class ErreurDechiffrementFlow extends Error {
  constructor() {
    super("Déchiffrement de la requête du Flow impossible.");
    this.name = "ErreurDechiffrementFlow";
  }
}

export type RequeteFlowChiffree = { encrypted_flow_data?: unknown; encrypted_aes_key?: unknown; initial_vector?: unknown };

export function dechiffrerRequeteFlow(corps: RequeteFlowChiffree, clePrivee: string): { donnees: Record<string, unknown>; cle: Buffer; iv: Buffer } {
  try {
    if (typeof corps.encrypted_flow_data !== "string" || typeof corps.encrypted_aes_key !== "string" || typeof corps.initial_vector !== "string") throw new Error("champs");
    const cle = privateDecrypt({ key: clePrivee, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(corps.encrypted_aes_key, "base64"));
    const iv = Buffer.from(corps.initial_vector, "base64");
    const brut = Buffer.from(corps.encrypted_flow_data, "base64");
    const etiquette = brut.subarray(brut.length - 16);
    const chiffre = brut.subarray(0, brut.length - 16);
    const d = createDecipheriv("aes-128-gcm", cle, iv);
    d.setAuthTag(etiquette);
    const clair = Buffer.concat([d.update(chiffre), d.final()]).toString("utf8");
    const donnees = JSON.parse(clair);
    if (!donnees || typeof donnees !== "object") throw new Error("json");
    return { donnees, cle, iv };
  } catch {
    throw new ErreurDechiffrementFlow();
  }
}

export function chiffrerReponseFlow(reponse: unknown, cle: Buffer, iv: Buffer): string {
  const ivInverse = Buffer.from(iv.map((o) => o ^ 0xff));
  const c = createCipheriv("aes-128-gcm", cle, ivInverse);
  return Buffer.concat([c.update(JSON.stringify(reponse), "utf8"), c.final(), c.getAuthTag()]).toString("base64");
}
