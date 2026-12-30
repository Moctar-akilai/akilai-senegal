// Allergie ou contrainte alimentaire signalée après une commande (migration
// 059) : remarque ajoutée à chaque commande en cours du contact, alerte
// gardée sur la commande (en évidence sur la carte), notification du
// tableau de bord et WhatsApp de l'équipe (mêmes numéros que les nouvelles
// commandes). Caisse : une commande pas encore transmise à HubRise part
// avec la remarque ; une commande déjà transmise ne peut pas être modifiée
// par AkilAI : l'alerte l'indique pour que l'équipe prévienne la caisse.
import type { SupabaseClient } from "@supabase/supabase-js";
import { notifierEquipeAllergie, urlApplication } from "@/lib/assistant/notification-equipe";
import { normaliserMemoire } from "@/lib/contacts/memoire-commun";
import { numeroCourt } from "./commandes-commun";
import {
  allergenesDepuisTexte,
  FENETRE_ALERTE_ALLERGIE_MS,
  platsConcernes,
  STATUTS_ALERTE_ALLERGIE,
  texteAllergieEquipe,
  type AlerteAllergie,
  type ArticleAlerte,
  type ContrainteAlimentaire,
} from "./allergie-commande-commun";

export type CommandeAlertee = { id: string; numero: string; etablissementId: string; plats: string[]; caisse: AlerteAllergie["caisse"] };

type LigneCommande = {
  id: string;
  numero: number;
  etablissement_id: string;
  statut: string;
  articles: ArticleAlerte[];
  remarque: string | null;
  alertes_allergie: AlerteAllergie[] | null;
  hubrise_statut: string | null;
  created_at: string;
};

export async function signalerAllergieCommandes(
  supabase: SupabaseClient,
  entree: { gestionnaireId: string; contactId: string; contraintes: ContrainteAlimentaire[]; maintenant: Date },
  deps: { notifierEquipe?: typeof notifierEquipeAllergie } = {}
): Promise<CommandeAlertee[]> {
  const { gestionnaireId, contactId, contraintes, maintenant } = entree;
  if (!contraintes.length) return [];
  const { data } = await supabase
    .from("restaurant_commandes")
    .select("id, numero, etablissement_id, statut, articles, remarque, alertes_allergie, hubrise_statut, created_at")
    .eq("gestionnaire_id", gestionnaireId)
    .eq("contact_id", contactId)
    .eq("metier", "restaurant")
    .in("statut", STATUTS_ALERTE_ALLERGIE)
    .gte("created_at", new Date(maintenant.getTime() - FENETRE_ALERTE_ALLERGIE_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(3);
  const commandes = (data ?? []) as LigneCommande[];
  if (!commandes.length) return [];

  const allergenes = [...new Set(contraintes.flatMap((c) => allergenesDepuisTexte(c.texte)))];
  const ids = [...new Set(commandes.flatMap((c) => (c.articles ?? []).flatMap((a) => [a.ref_id, ...(a.choix ?? []).map((x) => x.produit_id)])))].filter(Boolean);
  const allergenesParProduit: Record<string, string[]> = {};
  if (allergenes.length && ids.length) {
    const { data: produits } = await supabase.from("restaurant_produits").select("id, allergenes").eq("gestionnaire_id", gestionnaireId).in("id", ids);
    for (const p of (produits ?? []) as { id: string; allergenes: string[] | null }[]) allergenesParProduit[p.id] = p.allergenes ?? [];
  }
  const resultat: CommandeAlertee[] = [];
  const noms = new Map<string, string>();
  for (const c of commandes) {
    const plats = platsConcernes(c.articles ?? [], allergenesParProduit, allergenes);
    const caisse: AlerteAllergie["caisse"] = c.hubrise_statut === "envoyee" ? "deja_transmise" : c.hubrise_statut ? "incluse" : null;
    const alerte: AlerteAllergie = { texte: contraintes.map((x) => x.texte).join(", "), le: maintenant.toISOString(), plats, caisse };
    const remarque = remarqueAvecContraintes(c.remarque, contraintes);
    const { error } = await supabase
      .from("restaurant_commandes")
      .update({ remarque, alertes_allergie: [...(c.alertes_allergie ?? []), alerte].slice(-20), allergie_signalee_le: maintenant.toISOString(), updated_at: maintenant.toISOString() })
      .eq("id", c.id)
      .eq("gestionnaire_id", gestionnaireId);
    if (error) {
      console.error("[restaurant] Alerte allergie non enregistrée", { commande: c.id, code: error.code });
      continue;
    }
    resultat.push({ id: c.id, numero: numeroCourt(c.numero), etablissementId: c.etablissement_id, plats, caisse });

    if (!noms.has(c.etablissement_id)) {
      const { data: e } = await supabase.from("restaurant_etablissements").select("nom").eq("id", c.etablissement_id).maybeSingle();
      noms.set(c.etablissement_id, (e as { nom: string } | null)?.nom ?? "Le restaurant");
    }
    const restaurant = noms.get(c.etablissement_id) as string;
    const valeur = texteAllergieEquipe(contraintes, plats);
    const lien = `/dashboard/restaurant/commandes?e=${c.etablissement_id}`;
    const { error: erreurNotif } = await supabase.from("notifications").insert({
      gestionnaire_id: gestionnaireId,
      type: "allergie_commande",
      titre: `ALLERGIE signalée après la commande ${numeroCourt(c.numero)}`,
      message: `${restaurant} : ${valeur}.${caisse === "deja_transmise" ? " Déjà transmise à la caisse : prévenez-la." : ""}`.slice(0, 500),
      lien,
    });
    if (erreurNotif) console.error("[restaurant] Notification d'allergie non créée", { commande: c.id, code: erreurNotif.code });
    await (deps.notifierEquipe ?? notifierEquipeAllergie)(supabase, {
      gestionnaireId,
      numero: numeroCourt(c.numero),
      restaurant,
      allergie: valeur,
      lien: `${urlApplication()}${lien}`,
    });
  }
  console.info("[restaurant] Allergie signalée sur des commandes en cours", { commandes: resultat.map((r) => r.id) });
  return resultat;
}

// Remarque de la commande complétée (« ALLERGIE : arachides · sans gluten »),
// sans répéter ce qui y figure déjà ; 300 caractères au plus.
export function remarqueAvecContraintes(remarque: string | null, contraintes: ContrainteAlimentaire[]): string | null {
  const base = (remarque ?? "").trim();
  const n = normaliserMemoire(base);
  const manquantes = contraintes.filter((c) => !n.includes(normaliserMemoire(c.texte)));
  if (!manquantes.length) return base || null;
  const allergies = manquantes.filter((c) => c.type === "allergie").map((c) => c.texte);
  const autres = manquantes.filter((c) => c.type !== "allergie").map((c) => c.texte);
  const ajout = [allergies.length ? `ALLERGIE : ${allergies.join(", ")}` : "", ...autres].filter(Boolean).join(" · ");
  return (base ? `${base} · ${ajout}` : ajout).slice(0, 300);
}
