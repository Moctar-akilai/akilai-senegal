import { normaliser } from "@/lib/commerce/catalogue-commun";
import { BaseMemoire } from "./base-memoire";

// Boutique de test du module Commerce : base en mémoire où les fonctions et
// déclencheurs SQL du stock (migrations 083 et 085) sont reproduits. Les
// vraies fonctions, sous accès simultanés, sont vérifiées sur PostgreSQL par
// tests/sql/essai.sh.

export const G = "10000000-0000-4000-8000-000000000001";
export const B = "20000000-0000-4000-8000-000000000001";
export const NUMERO = "30000000-0000-4000-8000-000000000001";
export const CONTACT = "40000000-0000-4000-8000-000000000001";
export const CONV = "50000000-0000-4000-8000-000000000001";
export const ROBE = "60000000-0000-4000-8000-000000000001";
export const SAC = "60000000-0000-4000-8000-000000000002";
export const BASKET = "60000000-0000-4000-8000-000000000003";
const RAYON_MODE = "70000000-0000-4000-8000-000000000001";
const RAYON_ACC = "70000000-0000-4000-8000-000000000002";

type Ligne = Record<string, unknown>;
type Reservation = { gestionnaire_id: string; reference: string; variante_id: string; quantite: number; statut: string };

export class BaseBoutique extends BaseMemoire {
  constructor(uniques: ConstructorParameters<typeof BaseMemoire>[0] = {}) {
    let numero = 0;
    const lire = (f: (b: BaseBoutique, a: Record<string, unknown>) => unknown) => (a: Record<string, unknown>, b: BaseMemoire) => {
      (b as BaseBoutique).declencheurs();
      return { data: f(b as BaseBoutique, a) };
    };
    super(uniques, {
      restaurant_numero_commande: () => ({ data: ++numero }),
      commerce_reserver: lire((b, a) => b.reserver(a.p_reference as string, a.p_articles as { variante_id: string; quantite: number }[])),
      commerce_remplacer_reservation: lire((b, a) => b.remplacer(a.p_reference as string, a.p_articles as { variante_id: string; quantite: number }[])),
      commerce_cloturer_reservation: lire((b, a) => b.cloturer(a.p_reference as string, a.p_statut as string)),
      commerce_rayons_disponibles: lire((b) => {
        const vendables = b.vendables();
        const rayons: Ligne[] = [...b.table("commerce_rayons"), { id: null, nom: null }];
        return rayons.map((r) => ({ rayon_id: r.id, nom: r.nom, nombre: vendables.filter((p) => (p.rayon_id ?? null) === r.id).length })).filter((r) => r.nombre);
      }),
      commerce_produits_disponibles: lire((b, a) => {
        const l = b.vendables().filter((p) => (!a.p_rayon || p.rayon_id === a.p_rayon) && (a.p_mots as string[]).every((m) => normaliser(`${p.nom} ${p.description ?? ""} ${(p.axes as { valeurs: string[] }[]).flatMap((x) => x.valeurs).join(" ")}`).includes(m)));
        return l.slice(a.p_decalage as number, (a.p_decalage as number) + (a.p_limite as number)).map((p) => ({ produit_id: p.id, total: l.length }));
      }),
    });
  }

  inserer(nom: string, ligne: Ligne) {
    if (nom === "restaurant_commandes") {
      const metier = this.table("restaurant_etablissements").find((e) => e.id === ligne.etablissement_id)?.metier ?? "restaurant";
      if (metier === "commerce" && !this.reservations.some((r) => r.reference === ligne.id && r.statut === "active")) throw new Error("Commande de boutique sans réservation de stock.");
      return super.inserer(nom, { paiement_statut: "a_payer", ...ligne, metier });
    }
    return super.inserer(nom, ligne);
  }

  get reservations() {
    return this.table("commerce_reservations") as unknown as Reservation[];
  }
  variante(id: string) {
    return this.table("commerce_variantes").find((v) => v.id === id) as unknown as { stock: number; reserve: number; actif: boolean; produit_id: string };
  }
  private vendables() {
    return this.table("commerce_produits").filter((p) => p.statut === "en_vente" && this.table("commerce_variantes").some((v) => v.produit_id === p.id && v.actif && (!p.suivi_stock || Number(v.stock) > Number(v.reserve))));
  }
  private reserver(reference: string, articles: { variante_id: string; quantite: number }[]) {
    const manquants = articles.flatMap((a) => {
      const v = this.variante(a.variante_id);
      const libre = v?.actif ? v.stock - v.reserve : 0;
      return libre < a.quantite ? [{ variante_id: a.variante_id, disponible: libre }] : [];
    });
    if (manquants.length) return { ok: false, manquants };
    for (const a of articles) {
      this.variante(a.variante_id).reserve += a.quantite;
      super.inserer("commerce_reservations", { gestionnaire_id: G, reference, ...a, statut: "active" });
    }
    return { ok: true, manquants: [] };
  }
  private remplacer(reference: string, articles: { variante_id: string; quantite: number }[]) {
    const avant = this.reservations.filter((r) => r.reference === reference && r.statut === "active").map((r) => ({ variante_id: r.variante_id, quantite: r.quantite }));
    if (!this.cloturer(reference, "liberee")) return { ok: false, ferme: true, manquants: [] };
    const r = this.reserver(reference, articles);
    if (!r.ok) this.reserver(reference, avant);
    return r;
  }
  private cloturer(reference: string, statut: string) {
    const l = this.reservations.filter((r) => r.reference === reference && r.statut === "active");
    for (const r of l) {
      r.statut = statut;
      const v = this.variante(r.variante_id);
      v.reserve -= r.quantite;
      if (statut === "confirmee") v.stock -= r.quantite;
    }
    return l.length;
  }
  // Déclencheur sur le statut des commandes.
  declencheurs() {
    for (const c of this.table("restaurant_commandes")) {
      if (c.statut === "refusee" || c.statut === "annulee") this.cloturer(c.id as string, "liberee");
      if (c.statut === "en_livraison" || c.statut === "terminee") this.cloturer(c.id as string, "confirmee");
    }
  }
  stock(id: string) {
    this.declencheurs();
    const v = this.variante(id);
    return `${v.stock}/${v.reserve}`;
  }
}

export const idVariante = (produit: string, n: number) => `${produit.slice(0, 8)}-0000-4000-8000-${produit.slice(-2)}00000000${String(n).padStart(2, "0")}`;

function produit(b: BaseBoutique, id: string, p: Ligne, variantes: { valeurs: string[]; stock: number; prix?: number; sku: string }[]) {
  b.inserer("commerce_produits", { id, gestionnaire_id: G, etablissement_id: B, rayon_id: null, description: null, marque: null, matiere: null, guide_tailles: null, axes: [], prix_barre: null, promotion: null, photos: [], statut: "en_vente", suivi_stock: true, seuil_stock_bas: 2, position: 0, ...p });
  variantes.forEach((v, i) => b.inserer("commerce_variantes", { id: idVariante(id, i), gestionnaire_id: G, etablissement_id: B, produit_id: id, cle: normaliser(v.valeurs.join("|")), code_barres: null, prix: null, reserve: 0, actif: true, position: i, ...v }));
}

export function boutiqueDemo(o: { devise?: "EUR" | "XOF"; etablissement?: Ligne } = {}): BaseBoutique {
  const b = new BaseBoutique({ restaurant_paniers: [{ colonnes: ["conversation_id"], si: (l) => l.statut === "actif" }] });
  b.origineDates = Date.parse("2026-12-30T10:00:00Z");
  const devise = o.devise ?? "XOF";
  const prix = (n: number) => (devise === "EUR" ? n / 500 : n);
  b.inserer("parametres_compte", { gestionnaire_id: G, modules_actifs: ["commerce"], fuseau_horaire: "Africa/Dakar" });
  b.inserer("restaurant_etablissements", {
    id: B,
    gestionnaire_id: G,
    metier: "commerce",
    nom: "Chez Awa Mode",
    devise,
    adresse_id: null,
    fuseau_horaire: devise === "EUR" ? "Europe/Paris" : "Africa/Dakar",
    horaires_mode: "ouverture",
    horaires_commande: {},
    debut_service_soir: "16:00",
    position: 0,
    commandes_actives: true,
    modes: ["livraison", "a_emporter"],
    delai_acceptation_minutes: 1440,
    acceptation_auto_payees: false,
    channel_account_id: NUMERO,
    livraison: { zones: [devise === "EUR" ? { id: "zone1", nom: "Paris", type: "codes_postaux", rayon_km: null, valeurs: ["75011"], frais: 4.9 } : { id: "zone1", nom: "Dakar centre", type: "quartiers", rayon_km: null, valeurs: ["Plateau", "Médina"], frais: 2000 }], minimum: 0, seuil_gratuit: null, delai_minutes: 30, expedition: "prestataire" },
    paiement: {},
    paiement_connecte: null,
    reglages_commerce: { delai_livraison: "24 à 48 h", delai_retrait: "dès demain" },
    ...o.etablissement,
  });
  b.inserer("channel_accounts", { id: NUMERO, gestionnaire_id: G, canal: "whatsapp", numero_e164: "+221700000001", twilio_sous_compte_sid: null, statut: "en_ligne", numero_interne: false });
  b.inserer("contacts", { id: CONTACT, gestionnaire_id: G, nom: "Fatou Sow", telephone: "+221770000002", memoire: {} });
  b.inserer("conversations", { id: CONV, gestionnaire_id: G, contact_id: CONTACT, canal: "whatsapp", channel_account_id: NUMERO, statut: "ouvert", ia_active: true });
  b.inserer("commerce_rayons", { id: RAYON_MODE, gestionnaire_id: G, etablissement_id: B, nom: "Mode femme", position: 0 });
  b.inserer("commerce_rayons", { id: RAYON_ACC, gestionnaire_id: G, etablissement_id: B, nom: "Accessoires", position: 1 });
  produit(
    b,
    ROBE,
    { rayon_id: RAYON_MODE, nom: "Robe Awa", description: "Robe longue en wax", prix: prix(15000), axes: [{ nom: "Taille", valeurs: ["S", "M", "L"] }, { nom: "Couleur", valeurs: ["Rouge", "Bleu"] }], photos: [{ chemin: `${G}/produits/robe.jpg`, valeur: null }] },
    [
      { valeurs: ["S", "Rouge"], stock: 4, sku: "AWA-S-R" },
      { valeurs: ["M", "Rouge"], stock: 2, sku: "AWA-M-R" },
      { valeurs: ["M", "Bleu"], stock: 1, sku: "AWA-M-B" },
      { valeurs: ["L", "Bleu"], stock: 0, sku: "AWA-L-B" },
    ]
  );
  produit(b, SAC, { rayon_id: RAYON_ACC, nom: "Sac cabas", prix: prix(10000) }, [{ valeurs: [], stock: 3, sku: "SAC" }]);
  produit(b, BASKET, { rayon_id: RAYON_ACC, nom: "Basket Dakar", prix: prix(20000), axes: [{ nom: "Pointure", valeurs: Array.from({ length: 14 }, (_, i) => String(35 + i)) }] }, Array.from({ length: 14 }, (_, i) => ({ valeurs: [String(35 + i)], stock: 1, sku: `BK-${35 + i}` })));
  return b;
}
