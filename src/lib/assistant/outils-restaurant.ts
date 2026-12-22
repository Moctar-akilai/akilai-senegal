import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localVersUtc, utcVersLocal } from "@/lib/fuseau";
import { modulesActifs } from "@/lib/publication/modules";
import { lireMenu } from "@/lib/restaurant/menu";
import { construireMenuDisponible, couper, etatCommande, formaterPrix, texteMenuCompact, type MenuCompact } from "@/lib/restaurant/menu-commun";
import {
  adresseEtablissement,
  chargerContexteCreneaux,
  creerCommande,
  ErreurLienPaiement,
  etablissementsCommande,
  evaluerCreneaux,
  listerTables,
  verifierCreneau,
  type ContexteCreneaux,
  type EtablissementCommande,
  type EvaluationCreneaux,
} from "@/lib/restaurant/commandes";
import {
  EXPIRATION_PANIER_MS,
  empreintePanier,
  fraisAuTarifPrestataire,
  parPrestataire,
  fraisLivraison,
  idCourt,
  LIMITES_COMMANDE,
  libelleCreneau,
  libelleMode,
  libellePaiement,
  ligneArticle,
  normaliser,
  numeroCourt,
  paiementsPossibles,
  panierVide,
  propositionVente,
  resultatVente,
  sousTotal,
  tableDepuisMessage,
  texteRecapitulatif,
  zonePour,
  type ArticlePanier,
  type Langue,
  type ModeCommande,
  type ModePaiement,
  type OptionChoisie,
  type Panier,
  type ZoneLivraison,
} from "@/lib/restaurant/commandes-commun";
import type { Interactif } from "@/lib/restaurant/interactifs";
import { nomFournisseur, texteLienPaiement } from "@/lib/restaurant/paiements/paiements-commun";
import { normaliserTelephone } from "@/lib/crm/import";
import { devisPourPanier, ErreurCourse } from "@/lib/restaurant/livraison/courses";
import { ErreurLivraison, NOMS_PRESTATAIRES, NOMS_COURTS, estPrestataire } from "@/lib/restaurant/livraison/livraison-commun";
import { adresseLivraisonUber } from "@/lib/restaurant/uber/uber-commun";

// ============================================================================
// Outils de l'assistant pour le module Restaurant (R1-b, migration 045) :
// consulter_menu, gerer_panier, proposer_vente_additionnelle,
// valider_commande. Proposés seulement si le module est actif pour le compte
// et qu'un établissement prend les commandes par l'assistant (réglage +
// au moins un mode). Les assistants des autres comptes ne changent pas.
// Le panier est gardé par conversation (restaurant_paniers, 2 h).
// Le récapitulatif est écrit par le serveur (complet) et la commande n'est
// enregistrée qu'après la confirmation explicite du client, reçue APRÈS ce
// récapitulatif et sans changement du panier.
// ============================================================================

export const NOMS_OUTILS_RESTAURANT = new Set(["consulter_menu", "gerer_panier", "proposer_vente_additionnelle", "valider_commande"]);

export type ContexteRestaurant = {
  gestionnaireId: string;
  conversationId: string;
  canal: string;
  contactId: string;
  contact: { nom: string | null; telephone: string | null };
  dernierEntrantLe: string | null;
  etablissement: EtablissementCommande;
  creneaux: ContexteCreneaux;
  evaluation: EvaluationCreneaux;
  // Menu à l'instant de service : maintenant si l'on prend les commandes,
  // sinon au prochain créneau disponible.
  menu: MenuCompact;
  instantMenu: Date;
  panier: Panier;
  tables: string[];
  tableDetectee: string | null;
  origine: { latitude: number; longitude: number } | null;
  adresseRestaurant: string | null;
  positionClient: { latitude: number; longitude: number; adresse: string | null } | null;
  interactifs: boolean;
};

export type PiecesRestaurant = {
  interactif: Interactif | null;
  recap: string | null;
  commande: { numero: string; total: string } | null;
  langue: Langue;
  venteCeTour: boolean;
  validee: boolean;
  // Lien de paiement en ligne (R1-c) : paragraphe fixe ajouté par le serveur.
  lienPaiement: string | null;
};

export function piecesRestaurantVides(): PiecesRestaurant {
  return { interactif: null, recap: null, commande: null, langue: "fr", venteCeTour: false, validee: false, lienPaiement: null };
}

type MessageHisto = { direction: string; contenu: string | null; metadonnees?: Record<string, unknown> | null; created_at?: string | null };

// --- Chargement ---------------------------------------------------------------------

export async function chargerContexteRestaurant(
  supabase: SupabaseClient,
  entree: {
    gestionnaireId: string;
    conversation: { id: string; canal: string; contact_id: string; channel_account_id: string | null; dernier_entrant_le: string | null };
    contact: { nom: string | null; telephone: string | null };
    historique: MessageHisto[];
    maintenant: Date;
  }
): Promise<ContexteRestaurant | null> {
  if (!["whatsapp", "messenger", "instagram"].includes(entree.conversation.canal)) return null;
  if (!(await modulesActifs(supabase, entree.gestionnaireId)).includes("restaurant")) return null;
  const actifs = (await etablissementsCommande(supabase, entree.gestionnaireId)).filter((e) => e.reglages.commandes_actives && e.reglages.modes.length > 0);
  if (actifs.length === 0) return null;
  const { maintenant } = entree;

  // Panier en cours (expiré après 2 h d'inactivité).
  const { data: ligne } = await supabase
    .from("restaurant_paniers")
    .select("*")
    .eq("conversation_id", entree.conversation.id)
    .eq("gestionnaire_id", entree.gestionnaireId)
    .eq("statut", "actif")
    .maybeSingle();
  let existant = ligne as (Panier & { id: string; derniere_activite_le: string }) | null;
  if (existant && maintenant.getTime() - new Date(existant.derniere_activite_le).getTime() >= EXPIRATION_PANIER_MS) {
    await supabase.from("restaurant_paniers").update({ statut: "expire" }).eq("id", existant.id);
    existant = null;
  }
  const etablissement =
    actifs.find((e) => e.id === existant?.etablissement_id) ??
    actifs.find((e) => e.reglages.channel_account_id && e.reglages.channel_account_id === entree.conversation.channel_account_id) ??
    actifs[0];
  const panier: Panier = existant && existant.etablissement_id === etablissement.id ? { ...panierVide(etablissement.id), ...existant } : panierVide(etablissement.id);

  const [creneaux, donnees, tables, adresse] = await Promise.all([
    chargerContexteCreneaux(supabase, entree.gestionnaireId, etablissement.id, maintenant),
    lireMenu(supabase, entree.gestionnaireId, etablissement),
    listerTables(supabase, entree.gestionnaireId, etablissement.id),
    adresseEtablissement(supabase, entree.gestionnaireId, etablissement),
  ]);
  const evaluation = evaluerCreneaux(etablissement, creneaux, maintenant, null);
  const instantMenu = evaluation.ouvert ? maintenant : evaluation.premier ?? maintenant;
  const menu = construireMenuDisponible(donnees, etatCommande(etablissement, creneaux.horaires, creneaux.fermetures, instantMenu, creneaux.fuseau));

  // QR code de table : le dernier message du client nomme une table connue.
  const dernier = [...entree.historique].reverse().find((m) => m.direction === "entrant");
  const tableDetectee = etablissement.reglages.modes.includes("sur_place") ? tableDepuisMessage(dernier?.contenu, tables.map((t) => t.nom)) : null;
  if (tableDetectee) {
    panier.mode = "sur_place";
    panier.table_nom = tableDetectee;
    panier.creneau = null;
    panier.adresse = null;
    if (panier.paiement === "livraison") panier.paiement = null;
  }

  // Dernière position partagée par le client (WhatsApp), 2 h au plus.
  let positionClient: ContexteRestaurant["positionClient"] = null;
  for (const m of [...entree.historique].reverse()) {
    const loc = m.direction === "entrant" ? (m.metadonnees?.localisation_client as { latitude?: number; longitude?: number; adresse?: string } | undefined) : undefined;
    if (loc && typeof loc.latitude === "number" && typeof loc.longitude === "number" && maintenant.getTime() - Date.parse(m.created_at ?? "") < EXPIRATION_PANIER_MS) {
      positionClient = { latitude: loc.latitude, longitude: loc.longitude, adresse: loc.adresse ?? null };
      break;
    }
  }

  const ctx: ContexteRestaurant = {
    gestionnaireId: entree.gestionnaireId,
    conversationId: entree.conversation.id,
    canal: entree.conversation.canal,
    contactId: entree.conversation.contact_id,
    contact: entree.contact,
    dernierEntrantLe: entree.conversation.dernier_entrant_le,
    etablissement,
    creneaux,
    evaluation,
    menu,
    instantMenu,
    panier,
    tables: tables.map((t) => t.nom),
    tableDetectee,
    origine: adresse?.latitude != null && adresse.longitude != null ? { latitude: adresse.latitude, longitude: adresse.longitude } : null,
    adresseRestaurant: adresse ? `${adresse.nom}, ${adresse.adresse}` : null,
    positionClient,
    interactifs: entree.conversation.canal === "whatsapp",
  };
  if (tableDetectee) await sauverPanier(supabase, ctx, maintenant);
  return ctx;
}

export async function sauverPanier(supabase: SupabaseClient, ctx: ContexteRestaurant, maintenant: Date, statut: "actif" | "valide" = "actif") {
  const p = ctx.panier;
  const ligne = {
    gestionnaire_id: ctx.gestionnaireId,
    etablissement_id: ctx.etablissement.id,
    conversation_id: ctx.conversationId,
    contact_id: ctx.contactId,
    statut,
    articles: p.articles,
    mode: p.mode,
    table_nom: p.table_nom,
    creneau: p.creneau,
    adresse: p.adresse,
    paiement: p.paiement,
    nom_client: p.nom_client,
    remarque: p.remarque,
    vente_additionnelle: p.vente_additionnelle,
    vente_detail: p.vente_detail ?? null,
    recap_empreinte: p.recap_empreinte,
    recap_le: p.recap_le,
    livraison_devis: p.livraison_devis ?? null,
    telephone_client: p.telephone_client ?? null,
    derniere_activite_le: maintenant.toISOString(),
    rappel_envoye_le: null,
    updated_at: maintenant.toISOString(),
  };
  if (p.id) {
    await supabase.from("restaurant_paniers").update(ligne).eq("id", p.id).eq("gestionnaire_id", ctx.gestionnaireId);
  } else {
    const { data } = await supabase.from("restaurant_paniers").insert(ligne).select("id").single();
    if (data) p.id = (data as { id: string }).id;
  }
}

// --- Analyse du panier -------------------------------------------------------------

export type AnalysePanier = {
  sousTotal: number;
  frais: number;
  zone: ZoneLivraison | null;
  creneau: Date | null;
  manquant: string[];
  paiements: ModePaiement[];
  devis: Panier["livraison_devis"] | null;
};

export function analyserPanier(ctx: ContexteRestaurant, maintenant: Date): AnalysePanier {
  const p = ctx.panier;
  const r = ctx.etablissement.reglages;
  const devise = ctx.etablissement.devise;
  const st = sousTotal(p.articles);
  const manquant: string[] = [];
  if (p.articles.length === 0) manquant.push("au moins un article");
  if (!p.mode) manquant.push(`le mode (${r.modes.map(libelleMode).join(", ")})`);
  let zone: ZoneLivraison | null = null;
  let creneau: Date | null = null;
  const tarifUber = fraisAuTarifPrestataire(r.livraison);
  const devis = tarifUber ? devisValable(p) : null;
  if (p.mode === "sur_place" && !ctx.evaluation.ouvert) manquant.push("commande sur place impossible pour l'instant (restaurant fermé ou en pause)");
  if (p.mode === "livraison") {
    if (!p.adresse?.texte) manquant.push("l'adresse de livraison");
    else if (tarifUber) {
      // Tarif du prestataire : la livraison est vérifiée par le devis du
      // récapitulatif.
    } else {
      const res = zonePour(p.adresse, r.livraison.zones, ctx.origine);
      if ("zone" in res) zone = res.zone;
      else manquant.push(res.erreur === "position_requise" ? "la position du client (lui demander de partager sa localisation WhatsApp) ou un quartier couvert" : "une adresse dans une zone de livraison couverte");
    }
    if (parPrestataire(r.livraison) && ctx.canal !== "whatsapp" && !p.telephone_client) manquant.push(`le numéro de téléphone du client (le livreur ${nomLivreur(r.livraison.expedition)} en a besoin)`);
    if (r.livraison.minimum > 0 && st < r.livraison.minimum) manquant.push(`le minimum de commande en livraison (${formaterPrix(r.livraison.minimum, devise)}, il manque ${formaterPrix(r.livraison.minimum - st, devise)})`);
  }
  if (p.mode === "a_emporter" || p.mode === "livraison") {
    if (!p.creneau || p.creneau === "asap") {
      const ev = evaluerCreneaux(ctx.etablissement, ctx.creneaux, maintenant, p.mode);
      if (!ctx.evaluation.ouvert) manquant.push(`un créneau (le plus tôt : ${ev.premier ? libelleCreneau(ev.premier, maintenant, ctx.creneaux.fuseau) : "aucun dans les 7 jours"})`);
      else creneau = ev.premier;
      if (ctx.evaluation.ouvert && !ev.premier) manquant.push("un créneau (aucun disponible)");
    } else creneau = new Date(p.creneau);
  }
  const paiements = paiementsPossibles(p.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison));
  if (p.mode && !p.paiement) manquant.push(`le paiement (${paiements.map(libellePaiement).join(", ")})`);
  else if (p.paiement && !paiements.includes(p.paiement)) manquant.push(`un paiement accepté pour ce mode (${paiements.map(libellePaiement).join(", ")})`);
  const frais = p.mode !== "livraison" ? 0 : tarifUber ? (devis?.frais_client ?? 0) : fraisLivraison(zone, st, r.livraison);
  return { sousTotal: st, frais, zone, creneau, manquant, paiements, devis };
}

// Nom court du prestataire de l'expédition (« Uber », « Stuart »).
const nomLivreur = (expedition: string) => (estPrestataire(expedition) ? NOMS_COURTS[expedition] : "Uber");

// Devis du prestataire gardé au panier, valable pour l'adresse actuelle.
function devisValable(p: Panier) {
  if (!p.livraison_devis || !p.adresse?.texte) return null;
  return p.livraison_devis.adresse === adresseLivraisonUber(p.adresse) ? p.livraison_devis : null;
}

function etatPanier(ctx: ContexteRestaurant, maintenant: Date) {
  const a = analyserPanier(ctx, maintenant);
  const p = ctx.panier;
  const devise = ctx.etablissement.devise;
  return {
    lignes: p.articles.map((x, i) => `ligne ${i + 1} : ${ligneArticle(x, devise)}`),
    sous_total: formaterPrix(a.sousTotal, devise),
    ...(p.mode === "livraison"
      ? fraisAuTarifPrestataire(ctx.etablissement.reglages.livraison)
        ? { frais_livraison: a.devis ? (a.frais > 0 ? formaterPrix(a.frais, devise) : "offerte") : `tarif ${nomLivreur(ctx.etablissement.reglages.livraison.expedition)}, calculé au récapitulatif selon l'adresse` }
        : { frais_livraison: a.zone ? (a.frais > 0 ? formaterPrix(a.frais, devise) : "offerte") : "selon la zone", zone: a.zone?.nom ?? null }
      : {}),
    total: formaterPrix(a.sousTotal + a.frais, devise),
    mode: p.mode ? libelleMode(p.mode) : null,
    table: p.table_nom,
    creneau: a.creneau ? libelleCreneau(a.creneau, maintenant, ctx.creneaux.fuseau) : p.creneau === "asap" ? "dès que possible" : null,
    adresse: p.adresse?.texte ?? null,
    paiement: p.paiement ? libellePaiement(p.paiement) : null,
    a_completer: a.manquant,
    vente_additionnelle_faite: p.vente_additionnelle !== null,
  };
}

// --- Définitions des outils ------------------------------------------------------

const LANGUE = { type: "string", enum: ["fr", "en"], description: "Langue du client pour les libellés (fr par défaut, en pour l'anglais)." };

export function definitionsOutilsRestaurant(ctx: ContexteRestaurant): ChatCompletionTool[] {
  const r = ctx.etablissement.reglages;
  return [
    {
      type: "function",
      function: {
        name: "consulter_menu",
        description:
          "Menu disponible du restaurant (plats en vente maintenant, prix, options, allergènes, formules, références P1/F1). Sans paramètre : les catégories. Avec categorie : les plats de la catégorie. Avec ref : le détail d'un plat ou d'une formule. Sur WhatsApp, une liste ou des boutons sont envoyés au client avec ton message.",
        parameters: {
          type: "object",
          properties: {
            categorie: { type: "string", description: "Nom de la catégorie (tel qu'affiché)." },
            ref: { type: "string", description: "Référence d'un plat (P3) ou d'une formule (F1)." },
            recherche: { type: "string", description: "Mot à chercher dans les noms et descriptions." },
            langue: LANGUE,
          },
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "gerer_panier",
        description:
          "Panier de la commande en cours : ajouter, modifier, retirer, vider, voir, preciser (mode, table, créneau, adresse, paiement, nom), recapitulatif (récapitulatif complet envoyé au client pour confirmation, après la vente additionnelle).",
        parameters: {
          type: "object",
          properties: {
            action: { type: "string", enum: ["ajouter", "modifier", "retirer", "vider", "voir", "preciser", "recapitulatif"] },
            ref: { type: "string", description: "ajouter : référence P… ou F…" },
            quantite: { type: "integer", minimum: 1, maximum: LIMITES_COMMANDE.quantite },
            options: { type: "array", items: { type: "string" }, description: "Noms exacts des options choisies (ex. « Poulet », « Sauce piquante »)." },
            choix: { type: "array", items: { type: "string" }, description: "Formule : références des plats choisis, étape par étape." },
            remarque: { type: "string", description: "Remarque sur l'article (sans oignon, bien cuit…)." },
            ligne: { type: "integer", minimum: 1, description: "modifier / retirer : numéro de ligne du panier." },
            mode: { type: "string", enum: r.modes },
            table: { type: "string" },
            creneau: { type: "string", description: "« asap » (dès que possible), « HH:MM » ou « AAAA-MM-JJ HH:MM », dans le fuseau du restaurant." },
            adresse: { type: "string", description: "Adresse de livraison complète." },
            quartier: { type: "string" },
            code_postal: { type: "string" },
            paiement: { type: "string", enum: r.paiement_connecte ? ["sur_place", "livraison", "lien", "en_ligne"] : ["sur_place", "livraison", "lien"] },
            nom_client: { type: "string" },
            ...(parPrestataire(r.livraison) && ctx.canal !== "whatsapp" ? { telephone: { type: "string", description: "Numéro de téléphone du client au format international (demandé pour le livreur)." } } : {}),
            remarque_commande: { type: "string", description: "Remarque générale sur la commande." },
            langue: LANGUE,
          },
          required: ["action"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "proposer_vente_additionnelle",
        description: "Une seule proposition par commande, juste avant le récapitulatif : renvoie quoi proposer (accompagnement suggéré, formule moins chère, livraison offerte, boisson ou dessert) ou rien.",
        parameters: { type: "object", properties: {}, additionalProperties: false },
      },
    },
    {
      type: "function",
      function: {
        name: "valider_commande",
        description:
          "Enregistre et transmet la commande au restaurant. Seulement après le récapitulatif (gerer_panier action recapitulatif) ET une confirmation explicite du client dans son message suivant (« oui », « je confirme », bouton Valider).",
        parameters: {
          type: "object",
          properties: { confirmation_client: { type: "boolean", description: "true seulement si le client vient de confirmer explicitement le récapitulatif." } },
          required: ["confirmation_client"],
          additionalProperties: false,
        },
      },
    },
  ];
}

export function consignesRestaurant(ctx: ContexteRestaurant, maintenant: Date, transfertActif: boolean): string[] {
  const e = ctx.etablissement;
  const r = e.reglages;
  const devise = e.devise;
  const f = ctx.creneaux.fuseau;
  const lignes: string[] = [];
  const etat = ctx.evaluation.ouvert
    ? "les commandes sont ouvertes"
    : `les commandes sont fermées pour l'instant (${ctx.evaluation.raison ?? "fermé"}${ctx.evaluation.pauseJusqua ? ` jusqu'à ${libelleCreneau(ctx.evaluation.pauseJusqua, maintenant, f)}` : ""}) ; prochain créneau disponible : ${ctx.evaluation.premier ? libelleCreneau(ctx.evaluation.premier, maintenant, f) : "aucun dans les 7 jours"}`;
  lignes.push(
    `- Prise de commande pour le restaurant « ${e.nom} » : ${etat}. Modes acceptés : ${r.modes.map(libelleMode).join(", ")}. Tu prends et transmets la commande ; tu n'encaisses rien.`,
    "- Commence par consulter_menu pour connaître les plats, leurs prix et leurs références : n'invente jamais un plat, un prix, une option ou une disponibilité. Ajoute avec gerer_panier (références P…/F…, options obligatoires demandées au client, remarques). Un plat absent du menu ou indiqué « plus disponible » ne peut pas être commandé.",
    "- Fermé, en pause ou créneau plein : dis-le simplement et propose le prochain créneau disponible (indiqué ci-dessus ou par les outils).",
    "- Allergènes : réponds UNIQUEMENT à partir des allergènes indiqués pour le plat. Si l'information manque, si le client signale une allergie grave ou en cas de doute, ne garantis rien" + (transfertActif ? " et passe la main à l'équipe avec l'outil de transfert." : " et dis que l'équipe confirmera."),
    "- Avant le récapitulatif : appelle proposer_vente_additionnelle UNE fois, fais la proposition en une phrase et attends la réponse du client (une seule proposition par commande). Si l'outil ne renvoie rien, passe directement au récapitulatif.",
    "- Quand le panier est complet (mode, créneau ou table, adresse en livraison, paiement), appelle gerer_panier action recapitulatif : le récapitulatif complet est envoyé tel quel au client, n'en écris pas un autre. Attends sa confirmation explicite dans son message suivant, puis appelle valider_commande avec confirmation_client: true. N'annonce jamais qu'une commande est enregistrée sans le succès de valider_commande ; donne alors son numéro.",
    `- Créneaux : à emporter, prêt au plus tôt ${r.preparation_minutes} min après la commande (créneaux de ${r.intervalle_retrait_minutes} min)${r.modes.includes("livraison") ? ` ; livraison en ${r.preparation_minutes + r.livraison.delai_minutes} min environ` : ""}.`
  );
  if (r.modes.includes("livraison") && fraisAuTarifPrestataire(r.livraison)) {
    lignes.push(
      `- Livraison par ${estPrestataire(r.livraison.expedition) ? NOMS_PRESTATAIRES[r.livraison.expedition] : "Uber Direct"} : les frais sont calculés par ${nomLivreur(r.livraison.expedition)} au récapitulatif, selon l'adresse (n'annonce aucun montant avant)${r.livraison.minimum > 0 ? ` ; minimum ${formaterPrix(r.livraison.minimum, devise)}` : ""}${r.livraison.seuil_gratuit != null ? ` ; offerte dès ${formaterPrix(r.livraison.seuil_gratuit, devise)}` : ""}. Demande l'adresse complète (numéro, rue, ville et code postal)${ctx.canal === "whatsapp" ? " ; le client peut aussi partager sa localisation WhatsApp" : " et un numéro de téléphone pour le livreur"}. Si la livraison n'est pas possible, propose le retrait. Le livreur n'encaisse rien.`
    );
  } else if (r.modes.includes("livraison")) {
    const z = r.livraison.zones.map((x) => `${x.nom} (${x.type === "rayon" ? `${x.rayon_km} km autour du restaurant` : x.valeurs.slice(0, 15).join(", ")} : ${x.frais > 0 ? formaterPrix(x.frais, devise) : "gratuit"})`).join(" ; ");
    lignes.push(
      `- Livraison : zones ${z || "non renseignées"}${r.livraison.minimum > 0 ? ` ; minimum ${formaterPrix(r.livraison.minimum, devise)}` : ""}${r.livraison.seuil_gratuit != null ? ` ; offerte dès ${formaterPrix(r.livraison.seuil_gratuit, devise)}` : ""}. Demande l'adresse complète et le quartier${r.livraison.zones.some((x) => x.type === "rayon") ? " ; pour vérifier la distance, demande au client de partager sa localisation WhatsApp" : ""}.`
    );
  }
  const paiements = [r.paiement.sur_place && "sur place", r.paiement.a_la_livraison && "à la livraison", r.paiement.lien_actif && r.paiement.lien_texte && `par ${r.paiement.lien_texte}`].filter(Boolean).join(", ");
  if (r.paiement_connecte) {
    const parMode = r.modes
      .map((m) => (r.paiement.en_ligne[m] === "obligatoire" ? `${libelleMode(m)} : paiement en ligne obligatoire avant l'envoi en cuisine` : r.paiement.en_ligne[m] === "choix" ? `${libelleMode(m)} : paiement en ligne au choix du client` : null))
      .filter(Boolean)
      .join(" ; ");
    lignes.push(
      `- Paiement accepté : ${[paiements, parMode && `en ligne (${nomFournisseur(r.paiement_connecte)})`].filter(Boolean).join(", ") || "voir ci-dessous"}.${parMode ? ` ${parMode}.` : ""} Le lien de paiement en ligne est créé et ajouté par le serveur APRÈS valider_commande, au montant exact : n'écris jamais de lien toi-même.`
    );
  } else {
    lignes.push(`- Paiement accepté : ${paiements}. Le paiement en ligne n'est pas proposé.`);
  }
  if (ctx.tableDetectee) lignes.push(`- Le client est à la table ${ctx.tableDetectee} (QR code) : commande sur place pour cette table, ne demande ni mode ni adresse.`);
  if (ctx.positionClient) lignes.push("- Le client a partagé sa position WhatsApp : elle sert à vérifier la zone de livraison.");
  if (!ctx.interactifs) lignes.push("- Sur ce canal, pas de boutons : présente les catégories et les plats en liste courte numérotée.");
  else lignes.push("- Sur WhatsApp, les listes et boutons partent avec ton message : écris une phrase courte d'introduction, sans recopier la liste.");
  const st = sousTotal(ctx.panier.articles);
  if (ctx.panier.articles.length > 0) lignes.push(`- Panier en cours : ${ctx.panier.articles.map((a) => `${a.quantite} × ${a.nom}`).join(", ")} (${formaterPrix(st, devise)}).`);
  return lignes;
}

// --- Exécution ----------------------------------------------------------------------

function lireArgs(json: string): Record<string, unknown> {
  try {
    const v = JSON.parse(json || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
const sortie = (v: Record<string, unknown>) => JSON.stringify(v);
const texte = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

type ProduitMenu = MenuCompact["categories"][number]["produits"][number];

function trouverProduit(menu: MenuCompact, ref: string): ProduitMenu | null {
  for (const c of menu.categories) for (const p of c.produits) if (p.ref.toUpperCase() === ref.trim().toUpperCase()) return p;
  return null;
}

const BOUTONS: Record<Langue, Record<string, string>> = {
  fr: { ajouter: "Ajouter", panier: "Voir le panier", valider: "Valider", menu: "Voir le menu", confirmer: "Valider la commande", modifier: "Modifier", plats: "Voir les plats", categories: "Voir le menu" },
  en: { ajouter: "Add", panier: "View cart", valider: "Checkout", menu: "See the menu", confirmer: "Confirm order", modifier: "Change", plats: "See dishes", categories: "See the menu" },
};

function choisirOptions(p: ProduitMenu, demandees: string[]): { options: OptionChoisie[] } | { erreur: string } {
  const choisies: OptionChoisie[] = [];
  const restantes = demandees.map((d) => normaliser(d)).filter(Boolean);
  for (const g of p.options ?? []) {
    const dansGroupe = g.options.filter((o) => restantes.some((d) => d === normaliser(o.nom) || normaliser(o.nom).includes(d) || d.includes(normaliser(o.nom))));
    let retenues = dansGroupe;
    if (g.choix === "unique" && retenues.length > 1) return { erreur: `Une seule option possible pour « ${g.nom} » : ${g.options.map((o) => o.nom).join(", ")}.` };
    if (retenues.length > g.max) return { erreur: `${g.max} choix au plus pour « ${g.nom} ».` };
    if (g.obligatoire && retenues.length < Math.max(1, g.min)) {
      if (g.options.length === 1) retenues = g.options;
      else return { erreur: `Option obligatoire « ${g.nom} » à demander au client : ${g.options.map((o) => (o.prix ? `${o.nom} (+${o.prix})` : o.nom)).join(", ")}.` };
    }
    for (const o of retenues) choisies.push({ groupe: g.nom, nom: o.nom, prix: o.prix });
  }
  return { options: choisies };
}

function construireFormule(menu: MenuCompact, ref: string, choix: string[]): { article: Omit<ArticlePanier, "id" | "quantite" | "remarque"> } | { erreur: string } {
  const f = menu.formules.find((x) => x.ref.toUpperCase() === ref.trim().toUpperCase());
  if (!f) return { erreur: `Formule ${ref} introuvable ou indisponible maintenant.` };
  const refs = choix.map((c) => c.trim().toUpperCase());
  const utilises = new Set<number>();
  const retenus: ArticlePanier["choix"] = [];
  let supplements = 0;
  for (const etape of f.etapes) {
    let pris = 0;
    refs.forEach((r, i) => {
      if (pris >= etape.quantite || utilises.has(i)) return;
      const c = etape.choix.find((x) => x.ref === r);
      if (!c) return;
      const p = trouverProduit(menu, r);
      if (!p) return;
      utilises.add(i);
      pris++;
      supplements += c.supplement;
      retenus.push({ etape: etape.nom, produit_id: p.id, nom: p.nom, supplement: c.supplement });
    });
    if (pris < etape.quantite) {
      const possibles = etape.choix.map((c) => `${c.ref} ${trouverProduit(menu, c.ref)?.nom ?? ""}${c.supplement ? ` (+${c.supplement})` : ""}`.trim()).join(", ");
      return { erreur: `Formule ${f.nom} : il faut ${etape.quantite} choix pour « ${etape.nom} » parmi ${possibles}. Demande au client.` };
    }
  }
  return { article: { type: "formule", ref_id: f.id, nom: f.nom, prix_unitaire: f.prix + supplements, options: [], choix: retenus } };
}

export type ContexteExecutionRestaurant = {
  supabase: SupabaseClient;
  ctx: ContexteRestaurant;
  pieces: PiecesRestaurant;
  maintenant: Date;
  deps?: { creer?: typeof creerCommande; devisLivraison?: typeof devisPourPanier };
};

function resoudreCreneau(ctx: ContexteRestaurant, valeur: string, mode: ModeCommande, maintenant: Date): { creneau: string } | { erreur: string } {
  const f = ctx.creneaux.fuseau;
  const premier = evaluerCreneaux(ctx.etablissement, ctx.creneaux, maintenant, mode).premier;
  const libellePremier = premier ? libelleCreneau(premier, maintenant, f) : null;
  const v = valeur.trim().toLowerCase();
  if (!v || v === "asap") {
    if (!ctx.evaluation.ouvert) return { erreur: `Pas de commande immédiate pour l'instant. Prochain créneau : ${libellePremier ?? "aucun dans les 7 jours"}.` };
    return { creneau: "asap" };
  }
  let date: string;
  let heure: string;
  const complet = /^(\d{4}-\d{2}-\d{2})[ t](\d{2}:\d{2})$/.exec(v);
  const court = /^(\d{1,2})[:h](\d{2})?$/.exec(v);
  if (complet) [date, heure] = [complet[1], complet[2]];
  else if (court) {
    date = utcVersLocal(maintenant, f).date;
    heure = `${court[1].padStart(2, "0")}:${court[2] ?? "00"}`;
  } else return { erreur: "Créneau illisible : « asap », « HH:MM » ou « AAAA-MM-JJ HH:MM »." };
  let instant = localVersUtc(date, heure, f);
  if (!instant) return { erreur: "Créneau illisible." };
  // « 12:30 » déjà passé aujourd'hui : demain.
  if (court && instant.getTime() < maintenant.getTime() - 60_000) instant = new Date(instant.getTime() + 86_400_000);
  const pas = (mode === "a_emporter" ? ctx.etablissement.reglages.intervalle_retrait_minutes : 15) * 60_000;
  instant = new Date(Math.ceil(instant.getTime() / pas) * pas);
  const refus = verifierCreneau(ctx.etablissement, ctx.creneaux, maintenant, mode, instant);
  if (refus === "trop_tot") return { erreur: `Trop tôt : le plus tôt possible est ${libellePremier}.` };
  if (refus === "ferme") return { erreur: `Le restaurant ne prend pas de commande pour ce moment-là. Prochain créneau : ${libellePremier ?? "aucun"}.` };
  if (refus === "plein") return { erreur: `Ce créneau est complet. Prochain créneau disponible : ${libellePremier ?? "aucun"}.` };
  if (refus) return { erreur: refus };
  return { creneau: instant.toISOString() };
}

export async function executerOutilRestaurant(nom: string, argumentsJson: string, x: ContexteExecutionRestaurant): Promise<string> {
  const args = lireArgs(argumentsJson);
  const { ctx, pieces, maintenant, supabase } = x;
  const p = ctx.panier;
  const devise = ctx.etablissement.devise;
  const prix = (v: number) => formaterPrix(v, devise);
  if (args.langue === "en" || args.langue === "fr") pieces.langue = args.langue;
  const b = BOUTONS[pieces.langue];

  switch (nom) {
    case "consulter_menu": {
      const menu = ctx.menu;
      if (menu.categories.length === 0 && menu.formules.length === 0) return sortie({ succes: false, erreur: "Aucun plat proposé à ce moment-là." });
      const avertissement = ctx.evaluation.ouvert ? null : `Commandes fermées maintenant : menu du prochain créneau (${ctx.evaluation.premier ? libelleCreneau(ctx.evaluation.premier, maintenant, ctx.creneaux.fuseau) : "—"}).`;
      const ref = texte(args.ref, 10);
      if (ref) {
        const prod = trouverProduit(menu, ref);
        const form = menu.formules.find((f) => f.ref.toUpperCase() === ref.toUpperCase());
        if (!prod && !form) return sortie({ succes: false, erreur: `${ref} introuvable ou indisponible maintenant.`, plus_disponible: menu.ruptures });
        if (ctx.interactifs) pieces.interactif = { type: "boutons", boutons: [{ id: `AJOUTER:${prod?.ref ?? form!.ref}`, titre: b.ajouter }, { id: "PANIER", titre: b.panier }, { id: "MENU", titre: b.menu }] };
        return sortie({ succes: true, avertissement, detail: prod ?? form });
      }
      const recherche = texte(args.recherche, 40);
      const categorie = texte(args.categorie, 60);
      if (categorie || recherche) {
        const n = normaliser(categorie || recherche);
        const plats = menu.categories.flatMap((c) =>
          c.produits.filter((pr) => (categorie ? normaliser(c.nom).includes(n) || n.includes(normaliser(c.nom)) : normaliser(`${pr.nom} ${pr.description ?? ""}`).includes(n)))
        );
        if (plats.length === 0) return sortie({ succes: false, erreur: "Rien ne correspond.", categories: menu.categories.map((c) => c.nom) });
        if (ctx.interactifs) pieces.interactif = { type: "liste", bouton: b.plats, items: plats.slice(0, 10).map((pr) => ({ id: pr.ref, titre: pr.nom, description: couper([prix(pr.prix), pr.description].filter(Boolean).join(" · "), 72) })) };
        return sortie({ succes: true, avertissement, plats, ...(plats.length > 10 ? { note: "Seuls les 10 premiers sont dans la liste WhatsApp : cite les autres en texte." } : {}) });
      }
      if (ctx.interactifs) {
        if (menu.categories.length > 1) pieces.interactif = { type: "liste", bouton: b.categories, items: menu.categories.slice(0, 10).map((c, i) => ({ id: `CAT:${i + 1}`, titre: c.nom, description: `${c.produits.length} ${pieces.langue === "en" ? "items" : c.produits.length > 1 ? "plats" : "plat"}` })) };
        else if (menu.categories.length === 1) pieces.interactif = { type: "liste", bouton: b.plats, items: menu.categories[0].produits.slice(0, 10).map((pr) => ({ id: pr.ref, titre: pr.nom, description: prix(pr.prix) })) };
      }
      const textMenu = texteMenuCompact(menu);
      return sortie({ succes: true, avertissement, ...(textMenu.length <= 6000 ? { menu: textMenu } : { categories: menu.categories.map((c) => ({ nom: c.nom, plats: c.produits.length })), formules: menu.formules.map((f) => `${f.ref} ${f.nom} ${prix(f.prix)}`) }) });
    }

    case "gerer_panier": {
      const action = args.action;
      const changer = () => {
        p.recap_empreinte = null;
        p.recap_le = null;
      };
      if (action === "voir") {
        if (ctx.interactifs && p.articles.length) pieces.interactif = { type: "boutons", boutons: [{ id: "VALIDER", titre: b.valider }, { id: "MENU", titre: b.menu }] };
        return sortie({ succes: true, panier: etatPanier(ctx, maintenant) });
      }
      if (action === "ajouter") {
        if (p.articles.length >= LIMITES_COMMANDE.articles) return sortie({ succes: false, erreur: "Panier plein (30 lignes)." });
        const ref = texte(args.ref, 10);
        const quantite = Math.min(LIMITES_COMMANDE.quantite, Math.max(1, Number(args.quantite) || 1));
        const remarque = texte(args.remarque, LIMITES_COMMANDE.remarque) || null;
        let article: ArticlePanier;
        if (/^F\d+$/i.test(ref)) {
          const r = construireFormule(ctx.menu, ref, Array.isArray(args.choix) ? args.choix.filter((c): c is string => typeof c === "string") : []);
          if ("erreur" in r) return sortie({ succes: false, erreur: r.erreur });
          article = { id: idCourt(), quantite, remarque, ...r.article };
        } else {
          const prod = trouverProduit(ctx.menu, ref);
          if (!prod) return sortie({ succes: false, erreur: `${ref || "Ce plat"} est introuvable ou n'est pas disponible maintenant. Consulte le menu.`, plus_disponible: ctx.menu.ruptures });
          const o = choisirOptions(prod, Array.isArray(args.options) ? args.options.filter((c): c is string => typeof c === "string") : []);
          if ("erreur" in o) return sortie({ succes: false, erreur: o.erreur });
          article = { id: idCourt(), type: "produit", ref_id: prod.id, nom: prod.nom, quantite, prix_unitaire: prod.prix + o.options.reduce((s, x) => s + x.prix, 0), options: o.options, choix: [], remarque };
        }
        p.articles.push(article);
        changer();
        await sauverPanier(supabase, ctx, maintenant);
        if (ctx.interactifs) pieces.interactif = { type: "boutons", boutons: [{ id: "PANIER", titre: b.panier }, { id: "VALIDER", titre: b.valider }, { id: "MENU", titre: b.menu }] };
        return sortie({ succes: true, ajoute: ligneArticle(article, devise), panier: etatPanier(ctx, maintenant) });
      }
      if (action === "modifier" || action === "retirer") {
        const i = Number(args.ligne) - 1;
        const a = p.articles[i];
        if (!a) return sortie({ succes: false, erreur: "Numéro de ligne inconnu.", panier: etatPanier(ctx, maintenant) });
        if (action === "retirer") p.articles.splice(i, 1);
        else {
          if (args.quantite !== undefined) a.quantite = Math.min(LIMITES_COMMANDE.quantite, Math.max(1, Number(args.quantite) || 1));
          if (args.remarque !== undefined) a.remarque = texte(args.remarque, LIMITES_COMMANDE.remarque) || null;
          if (Array.isArray(args.options) && a.type === "produit") {
            const prod = ctx.menu.categories.flatMap((c) => c.produits).find((x) => x.id === a.ref_id);
            if (!prod) return sortie({ succes: false, erreur: "Ce plat n'est plus disponible : retire la ligne." });
            const o = choisirOptions(prod, args.options.filter((c): c is string => typeof c === "string"));
            if ("erreur" in o) return sortie({ succes: false, erreur: o.erreur });
            a.options = o.options;
            a.prix_unitaire = prod.prix + o.options.reduce((s, x) => s + x.prix, 0);
          }
        }
        changer();
        await sauverPanier(supabase, ctx, maintenant);
        if (ctx.interactifs && p.articles.length) pieces.interactif = { type: "boutons", boutons: [{ id: "PANIER", titre: b.panier }, { id: "VALIDER", titre: b.valider }, { id: "MENU", titre: b.menu }] };
        return sortie({ succes: true, panier: etatPanier(ctx, maintenant) });
      }
      if (action === "vider") {
        p.articles = [];
        p.vente_additionnelle = null;
        changer();
        await sauverPanier(supabase, ctx, maintenant);
        return sortie({ succes: true, panier: etatPanier(ctx, maintenant) });
      }
      if (action === "preciser") {
        const r = ctx.etablissement.reglages;
        const erreurs: string[] = [];
        if (typeof args.mode === "string") {
          if (!r.modes.includes(args.mode as ModeCommande)) erreurs.push(`Mode non proposé. Modes : ${r.modes.map(libelleMode).join(", ")}.`);
          else if (p.mode !== args.mode) {
            p.mode = args.mode as ModeCommande;
            p.creneau = null;
            if (p.mode !== "livraison") p.adresse = null;
            if (p.mode !== "sur_place") p.table_nom = null;
            if (p.paiement && !paiementsPossibles(p.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison)).includes(p.paiement)) p.paiement = null;
          }
        }
        const table = texte(args.table, 30);
        if (table) {
          const connue = ctx.tables.find((t) => normaliser(t) === normaliser(table));
          p.table_nom = connue ?? table;
          if (!p.mode && r.modes.includes("sur_place")) p.mode = "sur_place";
        }
        if (typeof args.creneau === "string") {
          if (!p.mode || p.mode === "sur_place") erreurs.push("Le créneau concerne la vente à emporter ou la livraison : précise d'abord le mode.");
          else {
            const c = resoudreCreneau(ctx, args.creneau, p.mode, maintenant);
            if ("erreur" in c) erreurs.push(c.erreur);
            else p.creneau = c.creneau;
          }
        }
        const adresse = texte(args.adresse, 200);
        const quartier = texte(args.quartier, 60);
        const code = texte(args.code_postal, 10);
        if (adresse || quartier || code) {
          p.adresse = {
            texte: adresse || p.adresse?.texte || ctx.positionClient?.adresse || null,
            quartier: quartier || p.adresse?.quartier || null,
            code_postal: code || p.adresse?.code_postal || null,
            latitude: ctx.positionClient?.latitude ?? p.adresse?.latitude ?? null,
            longitude: ctx.positionClient?.longitude ?? p.adresse?.longitude ?? null,
            zone: null,
          };
        } else if (p.mode === "livraison" && ctx.positionClient && p.adresse && p.adresse.latitude == null) {
          p.adresse = { ...p.adresse, latitude: ctx.positionClient.latitude, longitude: ctx.positionClient.longitude };
        }
        const telephone = texte(args.telephone, 30);
        if (telephone) {
          const t = normaliserTelephone(telephone);
          if (t) p.telephone_client = t;
          else erreurs.push("Numéro de téléphone invalide : demande-le au format international (ex. +33 6 12 34 56 78).");
        }
        if (p.adresse && p.mode === "livraison" && fraisAuTarifPrestataire(r.livraison)) {
          p.adresse.zone = null;
        } else if (p.adresse && p.mode === "livraison") {
          const z = zonePour(p.adresse, r.livraison.zones, ctx.origine);
          p.adresse.zone = "zone" in z ? z.zone.nom : null;
          if (!("zone" in z)) erreurs.push(z.erreur === "position_requise" ? "Pour vérifier la distance, demande au client de partager sa localisation WhatsApp (ou son quartier s'il est dans une zone)." : "Cette adresse est hors de nos zones de livraison : propose la vente à emporter si elle est proposée.");
        }
        if (typeof args.paiement === "string") {
          const possibles = paiementsPossibles(p.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison));
          if (!possibles.includes(args.paiement as ModePaiement)) erreurs.push(`Paiement non accepté pour ce mode. Possibles : ${possibles.map(libellePaiement).join(", ")}.`);
          else p.paiement = args.paiement as ModePaiement;
        }
        const possibles = paiementsPossibles(p.mode, r.paiement, !!r.paiement_connecte, parPrestataire(r.livraison));
        if (p.mode && !p.paiement && possibles.length === 1) p.paiement = possibles[0];
        const nomClient = texte(args.nom_client, 80);
        if (nomClient) p.nom_client = nomClient;
        if (typeof args.remarque_commande === "string") p.remarque = texte(args.remarque_commande, 300) || null;
        changer();
        await sauverPanier(supabase, ctx, maintenant);
        return sortie({ succes: erreurs.length === 0, ...(erreurs.length ? { erreurs } : {}), panier: etatPanier(ctx, maintenant), ...(p.paiement === "lien" ? { paiement: r.paiement.lien_texte } : {}) });
      }
      if (action === "recapitulatif") {
        let a = analyserPanier(ctx, maintenant);
        if (a.manquant.length) return sortie({ succes: false, erreur: "Panier incomplet : demande au client ce qui manque.", a_completer: a.manquant });
        if (p.vente_additionnelle === null) return sortie({ succes: false, erreur: "Appelle d'abord proposer_vente_additionnelle (une fois)." });
        if (pieces.venteCeTour && p.vente_additionnelle !== "aucune") return sortie({ succes: false, erreur: "Fais d'abord la proposition au client et attends sa réponse avant le récapitulatif." });
        // Tarif du prestataire : devis demandé à chaque récapitulatif
        // (adresse du restaurant → adresse du client), au prestataire
        // prioritaire ou aux deux (« le moins cher »). Échec : la livraison
        // n'est pas proposée, l'assistant propose le retrait.
        if (p.mode === "livraison" && fraisAuTarifPrestataire(ctx.etablissement.reglages.livraison) && p.adresse) {
          try {
            p.livraison_devis = await (x.deps?.devisLivraison ?? devisPourPanier)(supabase, {
              gestionnaireId: ctx.gestionnaireId,
              etablissement: ctx.etablissement,
              livraison: ctx.etablissement.reglages.livraison,
              adresse: p.adresse,
              telephone: ctx.canal === "whatsapp" ? ctx.contact.telephone : (p.telephone_client ?? null),
              sousTotal: a.sousTotal,
              pretLe: a.creneau,
              maintenant,
            });
          } catch (erreur) {
            p.livraison_devis = null;
            await sauverPanier(supabase, ctx, maintenant);
            const retrait = ctx.etablissement.reglages.modes.includes("a_emporter");
            const adresseRefusee = erreur instanceof ErreurLivraison && erreur.livraisonImpossible;
            console.error("[restaurant] Devis de livraison impossible", { etablissement: ctx.etablissement.id, code: erreur instanceof ErreurLivraison ? erreur.code : erreur instanceof ErreurCourse ? "configuration" : null });
            return sortie({
              succes: false,
              erreur:
                (adresseRefusee ? `La livraison n'est pas possible à cette adresse pour le moment (${(erreur as Error).message.replace(/[.\s]+$/, "")}).` : "Le tarif de livraison n'a pas pu être calculé.") +
                (retrait ? " Dis-le simplement au client et propose-lui de venir chercher sa commande (vente à emporter), ou une autre adresse." : " Dis-le simplement au client, propose une autre adresse ou de réessayer un peu plus tard."),
            });
          }
          a = analyserPanier(ctx, maintenant);
        }
        const recap = texteRecapitulatif(p, {
          devise,
          frais: a.frais,
          zoneOfferte: a.frais === 0,
          creneau: a.creneau,
          paiementTexte: ctx.etablissement.reglages.paiement.lien_texte,
          maintenant,
          fuseau: ctx.creneaux.fuseau,
          langue: pieces.langue,
        });
        p.recap_empreinte = empreintePanier(p);
        p.recap_le = maintenant.toISOString();
        await sauverPanier(supabase, ctx, maintenant);
        pieces.recap = recap;
        pieces.interactif = ctx.interactifs ? { type: "boutons", boutons: [{ id: "CONFIRMER", titre: b.confirmer }, { id: "MODIFIER", titre: b.modifier }] } : null;
        return sortie({ succes: true, consigne: "Le récapitulatif complet part tel quel avec des boutons : n'écris rien d'autre, attends la confirmation du client." });
      }
      return sortie({ succes: false, erreur: "Action inconnue." });
    }

    case "proposer_vente_additionnelle": {
      if (p.articles.length === 0) return sortie({ succes: false, erreur: "Panier vide." });
      if (p.vente_additionnelle !== null) return sortie({ succes: true, deja_faite: true, consigne: "Une proposition a déjà été faite pour cette commande : n'en fais pas d'autre." });
      const prop = propositionVente(ctx.menu, p, ctx.etablissement.reglages.livraison);
      p.vente_additionnelle = prop.type === "aucune" ? "aucune" : couper(prop.texte, 300);
      p.vente_detail = { type: prop.type, ref_id: "ref" in prop ? (ctx.menu.categories.flatMap((c) => c.produits).find((x) => x.ref === prop.ref)?.id ?? ctx.menu.formules.find((f) => f.ref === prop.ref)?.id ?? null) : null, sous_total_avant: sousTotal(p.articles), articles_avant: p.articles.map((a) => a.id) };
      pieces.venteCeTour = true;
      await sauverPanier(supabase, ctx, maintenant);
      if (prop.type !== "aucune" && "ref" in prop && ctx.interactifs) pieces.interactif = { type: "boutons", boutons: [{ id: `AJOUTER:${prop.ref}`, titre: b.ajouter }, { id: "VALIDER", titre: pieces.langue === "en" ? "No thanks" : "Non merci" }] };
      return sortie({ succes: true, proposition: prop });
    }

    case "valider_commande": {
      if (args.confirmation_client !== true) return sortie({ succes: false, erreur: "Envoie d'abord le récapitulatif et attends la confirmation explicite du client." });
      if (pieces.validee) return sortie({ succes: true, numero: pieces.commande?.numero });
      if (!p.recap_le || !p.recap_empreinte || p.recap_empreinte !== empreintePanier(p)) {
        return sortie({ succes: false, erreur: "Le récapitulatif n'a pas été envoyé ou le panier a changé depuis : appelle gerer_panier action recapitulatif, puis attends la confirmation." });
      }
      if (!ctx.dernierEntrantLe || new Date(ctx.dernierEntrantLe).getTime() <= new Date(p.recap_le).getTime()) {
        return sortie({ succes: false, erreur: "Le client n'a pas encore répondu au récapitulatif : attends sa confirmation." });
      }
      const a = analyserPanier(ctx, maintenant);
      if (a.manquant.length) return sortie({ succes: false, erreur: "Le panier n'est plus complet.", a_completer: a.manquant });
      if (p.mode !== "sur_place" && p.creneau && p.creneau !== "asap") {
        const refus = verifierCreneau(ctx.etablissement, ctx.creneaux, maintenant, p.mode!, new Date(p.creneau));
        if (refus) return sortie({ succes: false, erreur: "Ce créneau n'est plus disponible : propose le suivant et refais le récapitulatif." });
      }
      try {
        const r = ctx.etablissement.reglages;
        const [{ data: contactLigne }, { count: humains }] = await Promise.all([
          supabase.from("contacts").select("email").eq("id", ctx.contactId).eq("gestionnaire_id", ctx.gestionnaireId).maybeSingle(),
          // Statistiques : un message de l'équipe dans la conversation depuis
          // le début du panier = commande traitée avec intervention humaine.
          supabase
            .from("messages")
            .select("id", { count: "exact", head: true })
            .eq("conversation_id", ctx.conversationId)
            .eq("auteur", "humain")
            .gte("created_at", new Date(maintenant.getTime() - EXPIRATION_PANIER_MS - 3600_000).toISOString()),
        ]);
        const email = (contactLigne as { email: string | null } | null)?.email ?? null;
        const commande = await (x.deps?.creer ?? creerCommande)(supabase, {
          gestionnaireId: ctx.gestionnaireId,
          etablissement: ctx.etablissement,
          conversation: { id: ctx.conversationId, canal: ctx.canal as never, contact_id: ctx.contactId },
          contact: ctx.contact,
          articles: p.articles,
          mode: p.mode!,
          table_nom: p.table_nom,
          creneau: a.creneau,
          adresse: p.adresse,
          paiement: p.paiement!,
          nom_client: p.nom_client,
          remarque: p.remarque,
          frais: a.frais,
          telephone: p.telephone_client ?? null,
          devisLivraison: fraisAuTarifPrestataire(r.livraison) ? (a.devis ?? null) : null,
          venteAdditionnelle: resultatVente(p.vente_detail, p.articles, p.mode, r.livraison.seuil_gratuit),
          interventionHumaine: typeof humains === "number" ? humains > 0 : null,
          email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
        });
        await sauverPanier(supabase, ctx, maintenant, "valide");
        pieces.validee = true;
        pieces.commande = { numero: numeroCourt(commande.numero), total: prix(commande.total) };
        pieces.interactif = null;
        const lp = commande.lien_paiement;
        if (lp) pieces.lienPaiement = texteLienPaiement({ url: lp.url, montant: prix(commande.total), minutes: lp.minutes, obligatoire: lp.obligatoire, test: lp.test, langue: pieces.langue });
        return sortie({
          succes: true,
          numero: numeroCourt(commande.numero),
          total: prix(commande.total),
          consigne: lp
            ? `Remercie le client et donne le numéro. Le lien de paiement ${lp.fournisseur} est ajouté automatiquement à la fin de ton message : ne l'écris pas et n'invente aucun lien.` +
              (lp.obligatoire ? " Dis que la commande sera transmise au restaurant dès que le paiement sera confirmé." : " Dis que le restaurant va confirmer la commande (il recevra un message à l'acceptation).")
            : "Remercie le client, donne le numéro et dis que le restaurant va confirmer la commande (il recevra un message à l'acceptation)." + (p.paiement === "lien" ? ` Rappelle le paiement : ${r.paiement.lien_texte}.` : ""),
        });
      } catch (erreur) {
        if (erreur instanceof ErreurLienPaiement) {
          const autres = paiementsPossibles(p.mode, ctx.etablissement.reglages.paiement, false, parPrestataire(ctx.etablissement.reglages.livraison));
          return sortie({
            succes: false,
            erreur:
              autres.length > 0
                ? `Le paiement en ligne est momentanément indisponible et la commande n'est pas enregistrée. Propose au client un autre moyen accepté (${autres.map(libellePaiement).join(", ")}), refais le récapitulatif, puis attends sa confirmation.`
                : "Le paiement en ligne est momentanément indisponible et la commande n'est pas enregistrée. Excuse-toi et passe la main à l'équipe avec l'outil de transfert s'il est disponible, sinon dis que l'équipe va recontacter le client.",
            ...(autres.length > 0 ? { paiements_possibles: autres } : {}),
          });
        }
        return sortie({ succes: false, erreur: "La commande n'a pas pu être enregistrée : dis au client que l'équipe va le recontacter." });
      }
    }
    default:
      return sortie({ succes: false, erreur: "Outil inconnu." });
  }
}

// La réponse annonce-t-elle une commande enregistrée ?
export function annonceCommande(t: string) {
  return /\b(?:votre\s+)?commande\s+(?:n°\s*\S+\s+|#\d+\s+)?(?:est|a été|a bien été)\s+(?:bien\s+)?(?:enregistrée|validée|confirmée|transmise|passée)/i.test(t) || /\border\s+(?:#\d+\s+)?(?:is|has been)\s+(?:placed|confirmed|registered)/i.test(t);
}

// Contenu donné à l'IA pour un message reçu par un bouton ou une liste.
export function contenuAvecChoix(contenu: string | null, metadonnees: Record<string, unknown> | null | undefined) {
  const choix = typeof metadonnees?.interactif_choix === "string" ? metadonnees.interactif_choix : null;
  if (!choix) return contenu;
  return `${contenu ?? ""} [choix WhatsApp : ${choix}]`.trim();
}
