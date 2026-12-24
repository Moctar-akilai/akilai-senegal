import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { controlePhotoProfil, statutNomAffichage, statutVerification, validerProfilWhatsapp, CATEGORIES_PROFIL } from "@/lib/whatsapp/profil-commun";
import { lireProfilWhatsapp, modifierProfilWhatsapp, preparerPhotoProfil } from "@/lib/whatsapp/profil";
import { BaseMemoire } from "./base-memoire";

const G = "11111111-1111-4111-8111-111111111111";
const C = "22222222-2222-4222-8222-222222222222";
const base = () => ({ about: "Ouvert 7j/7", address: "", description: "", email: "", websites: [] as string[], vertical: "RESTAURANT" });

describe("profil WhatsApp Business : contraintes de Meta", () => {
  it("accepte un profil valide et nettoie les sites vides", () => {
    const r = validerProfilWhatsapp({ ...base(), websites: ["https://resto.fr", ""], email: "contact@resto.fr" });
    expect(r.ok && r.profil.websites).toEqual(["https://resto.fr"]);
  });

  it("refuse les dépassements et les formats invalides", () => {
    expect(validerProfilWhatsapp({ ...base(), about: "" }).ok).toBe(false);
    expect(validerProfilWhatsapp({ ...base(), about: "a".repeat(140) }).ok).toBe(false);
    expect(validerProfilWhatsapp({ ...base(), about: "a".repeat(139) }).ok).toBe(true);
    expect(validerProfilWhatsapp({ ...base(), address: "a".repeat(257) }).ok).toBe(false);
    expect(validerProfilWhatsapp({ ...base(), description: "a".repeat(513) }).ok).toBe(false);
    expect(validerProfilWhatsapp({ ...base(), email: "pas-un-mail" }).ok).toBe(false);
    expect(validerProfilWhatsapp({ ...base(), websites: ["https://a.fr", "https://b.fr", "https://c.fr"] }).ok).toBe(false);
    expect(validerProfilWhatsapp({ ...base(), websites: ["resto.fr"] }).ok).toBe(false);
    expect(validerProfilWhatsapp({ ...base(), websites: [`https://a.fr/${"x".repeat(260)}`] }).ok).toBe(false);
    expect(validerProfilWhatsapp({ ...base(), vertical: "INDUSTRY" }).ok).toBe(false);
    expect(CATEGORIES_PROFIL).toHaveLength(21);
  });

  it("photo : JPEG/PNG, 5 Mo, 192 px au moins", () => {
    expect(controlePhotoProfil({ type: "image/webp", taille: 1000 })).toMatch(/JPEG ou PNG/);
    expect(controlePhotoProfil({ type: "image/png", taille: 6 * 1024 * 1024 })).toMatch(/5 Mo/);
    expect(controlePhotoProfil({ type: "image/jpeg", taille: 1000, largeur: 150, hauteur: 600 })).toMatch(/192/);
    expect(controlePhotoProfil({ type: "image/jpeg", taille: 1000, largeur: 800, hauteur: 600 })).toBeNull();
  });

  it("libellés du nom d'affichage et de la vérification", () => {
    expect(statutNomAffichage("APPROVED")).toEqual({ libelle: "Approuvé", ton: "succes" });
    expect(statutNomAffichage("PENDING_REVIEW").ton).toBe("attention");
    expect(statutVerification("verified").ton).toBe("succes");
    expect(statutVerification("not_verified").libelle).toBe("Entreprise non vérifiée");
  });

  it("le serveur revérifie et envoie un carré JPEG", async () => {
    const png = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#c00" } }).png().toBuffer();
    const sortie = await preparerPhotoProfil(`data:image/png;base64,${png.toString("base64")}`);
    const m = await sharp(sortie).metadata();
    expect([m.format, m.width, m.height]).toEqual(["jpeg", 600, 600]);
    const petit = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#c00" } }).jpeg().toBuffer();
    await expect(preparerPhotoProfil(petit.toString("base64"))).rejects.toThrow(/192/);
  });
});

function fausseMeta() {
  const appels: { url: string; methode: string; corps?: unknown; entetes: Record<string, string> }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const entetes = (init?.headers ?? {}) as Record<string, string>;
    const methode = init?.method ?? "GET";
    const corps = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    appels.push({ url, methode, corps, entetes });
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (url.includes("/uploads")) return json({ id: "upload:abc" });
    if (url.includes("upload:abc")) return json({ h: "2:handle" });
    if (url.includes("whatsapp_business_profile") && methode === "POST") return json({ success: true });
    if (url.includes("whatsapp_business_profile"))
      return json({ data: [{ about: "Bonjour", address: "1 rue", description: "", email: "", websites: ["https://resto.fr"], vertical: "RESTAURANT", profile_picture_url: "https://pps.whatsapp.net/x.jpg" }] });
    if (url.includes("/PNID?")) return json({ verified_name: "Resto Démo", name_status: "APPROVED" });
    if (url.includes("/WABA?")) return json({ business_verification_status: "not_verified" });
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
  return { f, appels };
}

function baseNumero(mode = "coexistence") {
  const b = new BaseMemoire();
  b.inserer("channel_accounts", { id: C, gestionnaire_id: G, canal: "whatsapp", numero_interne: false, statut: "en_ligne", numero_e164: "+33600000000", phone_number_id: "PNID", waba_id: "WABA", mode });
  return b;
}

describe("profil WhatsApp Business : lecture et modification chez Meta", () => {
  it("lit le profil, le nom d'affichage, la vérification et la coexistence", async () => {
    const { f } = fausseMeta();
    const v = await lireProfilWhatsapp(baseNumero().client(), G, C, { jeton: "x", fetch: f });
    expect(v.profil.about).toBe("Bonjour");
    expect(v.coexistence).toBe(true);
    expect(v.nomAffichage).toBe("Resto Démo");
    expect(v.statutNom).toBe("APPROVED");
    expect(v.verification).toBe("not_verified");
    expect(v.photoUrl).toBe("https://pps.whatsapp.net/x.jpg");
  });

  it("refuse un numéro d'un autre compte et ne contacte pas Meta si la saisie est invalide", async () => {
    const { f, appels } = fausseMeta();
    await expect(lireProfilWhatsapp(baseNumero().client(), "33333333-3333-4333-8333-333333333333", C, { jeton: "x", fetch: f })).rejects.toThrow(/introuvable/);
    await expect(modifierProfilWhatsapp(baseNumero().client(), G, C, { ...base(), about: "" }, { jeton: "x", fetch: f })).rejects.toThrow(/obligatoire/);
    expect(appels).toHaveLength(0);
  });

  it("téléverse la photo puis envoie le profil avec le handle", async () => {
    const { f, appels } = fausseMeta();
    const jpg = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#0a0" } }).jpeg().toBuffer();
    const r = await modifierProfilWhatsapp(baseNumero().client(), G, C, { ...base(), photo: jpg.toString("base64") }, { jeton: "x", appId: "APP", fetch: f });
    expect(r.photo).toBe(true);
    expect(appels[0].url).toContain("/APP/uploads");
    expect(appels[1].entetes.Authorization).toBe("OAuth x");
    expect(appels[1].entetes.file_offset).toBe("0");
    const post = appels.find((a) => a.methode === "POST" && a.url.includes("whatsapp_business_profile"));
    expect(post?.corps).toMatchObject({ messaging_product: "whatsapp", about: "Ouvert 7j/7", vertical: "RESTAURANT", profile_picture_handle: "2:handle" });
  });
});
