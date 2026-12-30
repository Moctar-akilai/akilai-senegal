import type { SupabaseClient } from "@supabase/supabase-js";
import { envoyerEmailAbonnement } from "@/lib/email/resend";
import { lireEmetteur, lireFormulesSupplementaires, lireOffres, lireReglesTva } from "./offres";
import type { MetierCommande } from "@/lib/commandes/metiers-commun";
import { metierFacture, type DeviseFacturation, type Offre } from "./offres-commun";
import type { Emetteur, RegleTva, TypeClient } from "./fiscalite-commun";
import {
  alerteSuspensionDue,
  debutCommandes,
  prorataPremierMois,
  bornesMois,
  construireFacture,
  decalerPeriode,
  emissionPossible,
  etapeDue,
  formaterMontant,
  libelleMois,
  lignesAvoir,
  periodeCourante,
  rangRestriction,
  restrictionCompte,
  texteRelance,
  type ClientFacture,
  type ContenuFacture,
  type FactureSuivie,
  type FormuleSupplementaire,
  type LigneFacture,
  type Restriction,
} from "./factures-commun";
import { genererPdfFacture } from "./pdf-facture";

// ============================================================================
// Factures d'abonnement (migration 079) : brouillon, émission numérotée,
// avoir, PDF, relances et restriction progressive. Appelé par la tâche
// horaire /api/abonnements/taches et par les actions du backoffice.
// ============================================================================

export type ParametresAbonnements = { generation_auto: boolean; relances_actives: boolean; delai_paiement_jours: number; prorata_premier_mois: boolean };

export async function lireParametresAbonnements(supabase: SupabaseClient): Promise<ParametresAbonnements> {
  const { data } = await supabase.from("parametres_abonnements").select("generation_auto, relances_actives, delai_paiement_jours, prorata_premier_mois").maybeSingle();
  return {
    generation_auto: data?.generation_auto ?? true,
    relances_actives: data?.relances_actives ?? false,
    delai_paiement_jours: data?.delai_paiement_jours ?? 0,
    prorata_premier_mois: data?.prorata_premier_mois ?? true,
  };
}

export type CompteFacture = {
  gestionnaireId: string;
  plan: string;
  // Formules des autres métiers (migration 084), avec leur date d'ajout.
  supplementaires: { code: string; ajouteeLe: string }[];
  devise: DeviseFacturation;
  fuseau: string;
  facturationActive: boolean;
  facturationActiveLe: string | null;
  restriction: Restriction;
  client: ClientFacture;
};

export async function lireCompteFacture(supabase: SupabaseClient, gestionnaireId: string): Promise<CompteFacture | null> {
  const [{ data: pc }, { data: profil }, { data: entreprise }, utilisateur, supplementaires] = await Promise.all([
    supabase
      .from("parametres_compte")
      .select("plan, devise_facturation, fuseau_horaire, facturation_active, facturation_active_le, restriction_abonnement, type_client_facturation, numero_tva, adresse_facturation")
      .eq("gestionnaire_id", gestionnaireId)
      .maybeSingle(),
    supabase.from("profils").select("nom").eq("id", gestionnaireId).maybeSingle(),
    supabase.from("profils_entreprise").select("nom_entreprise, pays").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
    supabase.auth.admin.getUserById(gestionnaireId).catch(() => null),
    lireFormulesSupplementaires(supabase, gestionnaireId),
  ]);
  if (!pc) return null;
  return {
    gestionnaireId,
    plan: pc.plan,
    supplementaires: supplementaires.map((s) => ({ code: s.offre_code, ajouteeLe: s.ajoutee_le })),
    devise: pc.devise_facturation === "EUR" ? "EUR" : "XOF",
    fuseau: pc.fuseau_horaire || "Africa/Dakar",
    facturationActive: !!pc.facturation_active,
    facturationActiveLe: pc.facturation_active ? (pc.facturation_active_le ?? null) : null,
    restriction: (pc.restriction_abonnement as Restriction) ?? "aucune",
    client: {
      nom: (entreprise?.nom_entreprise as string | null)?.trim() || profil?.nom || "—",
      adresse: pc.adresse_facturation ?? null,
      pays: (entreprise?.pays as string | null) ?? null,
      email: utilisateur?.data?.user?.email ?? null,
      type_client: (pc.type_client_facturation as TypeClient | null) ?? null,
      numero_tva: pc.numero_tva ?? null,
    },
  };
}

type Referentiel = { offres: Offre[]; regles: RegleTva[]; emetteur: Emetteur | null; params: ParametresAbonnements };
async function lireReferentiel(supabase: SupabaseClient): Promise<Referentiel> {
  const [offres, regles, emetteur, params] = await Promise.all([lireOffres(supabase), lireReglesTva(supabase), lireEmetteur(supabase), lireParametresAbonnements(supabase)]);
  return { offres, regles, emetteur, params };
}

// Options d'un brouillon de TEST (backoffice) : formule et devise imposées,
// établissements choisis ; jamais émis.
export type OptionsTest = { offreCode: string; devise: DeviseFacturation; etablissements: string[] | null };

// Période des commandes d'une facture : mois écoulé, jamais avant l'activation
// de la facturation du compte (prorata activé).
function periodeCommandes(compte: CompteFacture, ref: Referentiel, periode: string) {
  const { debut, fin } = bornesMois(decalerPeriode(periode, -1), compte.fuseau);
  return { debut: ref.params.prorata_premier_mois ? debutCommandes(debut, compte.facturationActiveLe) : debut, fin };
}

// La plus tardive de deux dates (activation de la facturation, ajout de la formule).
const plusTard = (a: string | null, b: string) => (a && new Date(a) > new Date(b) ? a : b);

type LireCommandes = (metier: MetierCommande, debut: Date, fin: Date) => Promise<{ etablissement: string; nombre: number }[]>;

// Formules des autres métiers pour la facture d'un mois : abonnement (au
// prorata le mois de l'ajout), jours du mois précédent si sa facture était
// déjà partie sans cette formule, et commandes de leur métier depuis l'ajout.
async function formulesSupplementaires(supabase: SupabaseClient, compte: CompteFacture, ref: Referentiel, periode: string, lire: LireCommandes): Promise<FormuleSupplementaire[]> {
  if (!compte.supplementaires.length) return [];
  const { debut, fin } = periodeCommandes(compte, ref, periode);
  const precedente = decalerPeriode(periode, -1);
  const { data } = await supabase
    .from("factures_abonnement")
    .select("offres_codes")
    .eq("gestionnaire_id", compte.gestionnaireId)
    .eq("periode", precedente)
    .eq("type", "facture")
    .in("statut", ["emise", "payee"])
    .maybeSingle();
  const dejaFacturees = data ? ((data.offres_codes as string[] | null) ?? []) : null;
  const resultat: FormuleSupplementaire[] = [];
  for (const s of compte.supplementaires) {
    const offre = ref.offres.find((o) => o.code === s.code);
    if (!offre) continue;
    const depuis = plusTard(compte.facturationActiveLe, s.ajouteeLe);
    const metier = metierFacture(offre);
    const ajouteeAvant = new Date(depuis) < bornesMois(precedente, compte.fuseau).fin;
    const debutFormule = debutCommandes(debut, depuis);
    resultat.push({
      offre,
      prorata: ref.params.prorata_premier_mois ? prorataPremierMois(periode, depuis, compte.fuseau) : null,
      // Mois précédent déjà facturé sans cette formule : jours dus rattrapés
      // (jamais un mois antérieur à l'ajout).
      rattrapage: ref.params.prorata_premier_mois && dejaFacturees && ajouteeAvant && !dejaFacturees.includes(offre.code) ? { periode: precedente, prorata: prorataPremierMois(precedente, depuis, compte.fuseau) } : null,
      commandes: metier && debutFormule < fin ? await lire(metier, debutFormule, fin) : [],
    });
  }
  return resultat;
}

async function nomsEtablissements(supabase: SupabaseClient, gestionnaireId: string): Promise<Map<string, string>> {
  const { data } = await supabase.from("restaurant_etablissements").select("id, nom").eq("gestionnaire_id", gestionnaireId);
  return new Map((data ?? []).map((e) => [e.id as string, e.nom as string]));
}

function regrouper(lignes: { etablissement_id: string | null; nombre: number }[], noms: Map<string, string>) {
  const parEtab = new Map<string, number>();
  for (const l of lignes) {
    const nom = (l.etablissement_id && noms.get(l.etablissement_id)) || "Établissement supprimé";
    parEtab.set(nom, (parEtab.get(nom) ?? 0) + l.nombre);
  }
  return [...parEtab.entries()].map(([etablissement, nombre]) => ({ etablissement, nombre })).sort((a, b) => a.etablissement.localeCompare(b.etablissement));
}

// Commandes facturables (non encore facturées) d'une période, du métier de la
// formule seulement (null : tous les métiers, formule sans part par commande).
export async function compterCommandesFacturables(supabase: SupabaseClient, gestionnaireId: string, debut: Date, fin: Date, metier: MetierCommande | null, etablissements: string[] | null = null) {
  if (debut >= fin) return [];
  const { data, error } = await supabase.rpc("commandes_facturables", { p_gestionnaire: gestionnaireId, p_debut: debut.toISOString(), p_fin: fin.toISOString(), p_metier: metier });
  if (error) throw new Error(`commandes_facturables : ${error.code}`);
  const lignes = (data ?? [])
    .filter((r: { etablissement_id: string | null }) => !etablissements || (r.etablissement_id && etablissements.includes(r.etablissement_id)))
    .map((r: { etablissement_id: string | null }) => ({ etablissement_id: r.etablissement_id, nombre: 1 }));
  return regrouper(lignes, await nomsEtablissements(supabase, gestionnaireId));
}

const metierCompte = (compte: CompteFacture, ref: Referentiel) => metierFacture(ref.offres.find((o) => o.code === compte.plan));

function contenu(compte: CompteFacture, ref: Referentiel, periode: string, commandes: { etablissement: string; nombre: number }[], supplementaires: FormuleSupplementaire[] = [], test?: OptionsTest): ContenuFacture {
  return construireFacture({
    offre: ref.offres.find((o) => o.code === (test?.offreCode ?? compte.plan)) ?? null,
    devise: test?.devise ?? compte.devise,
    prorata: ref.params.prorata_premier_mois ? prorataPremierMois(periode, compte.facturationActiveLe, compte.fuseau) : null,
    test: !!test,
    periode,
    commandes,
    supplementaires,
    regles: ref.regles,
    emetteur: ref.emetteur,
    client: compte.client,
    facturationActive: compte.facturationActive,
  });
}

const champsContenu = (c: ContenuFacture, compte: CompteFacture, ref: Referentiel) => ({
  devise: c.devise,
  offre_code: c.offre_code,
  offres_codes: c.offres_codes,
  lignes: c.lignes,
  total_ht: c.total_ht,
  montant_tva: c.montant_tva,
  total_ttc: c.total_ttc,
  regle_tva: c.regle_tva,
  emetteur: ref.emetteur,
  client: compte.client,
  motifs_brouillon: c.motifs,
  calcule_le: new Date().toISOString(),
});

export type FactureLigne = {
  id: string;
  gestionnaire_id: string;
  type: "facture" | "avoir";
  periode: string;
  statut: string;
  numero: string | null;
  devise: DeviseFacturation;
  lignes: LigneFacture[];
  total_ht: number;
  montant_tva: number;
  total_ttc: number;
  regle_tva: RegleTva | null;
  emetteur: Emetteur | null;
  client: ClientFacture | null;
  motifs_brouillon: string[];
  emise_le: string | null;
  echeance_le: string | null;
  payee_le: string | null;
  pdf_chemin: string | null;
  relances: Record<string, string>;
  alerte_suspension_le: string | null;
  suspension_suspendue_le: string | null;
  facture_origine_id: string | null;
  avoir_id: string | null;
  motif_avoir: string | null;
  test: boolean;
};

const COLONNES =
  "id, gestionnaire_id, type, periode, statut, numero, devise, lignes, total_ht, montant_tva, total_ttc, regle_tva, emetteur, client, motifs_brouillon, emise_le, echeance_le, payee_le, pdf_chemin, relances, alerte_suspension_le, suspension_suspendue_le, facture_origine_id, avoir_id, motif_avoir, test";

function versLigne(f: Record<string, unknown>): FactureLigne {
  return {
    ...(f as unknown as FactureLigne),
    total_ht: Number(f.total_ht),
    montant_tva: Number(f.montant_tva),
    total_ttc: Number(f.total_ttc),
    lignes: (f.lignes as LigneFacture[]) ?? [],
    relances: (f.relances as Record<string, string>) ?? {},
    motifs_brouillon: (f.motifs_brouillon as string[]) ?? [],
  };
}

export async function lireFacture(supabase: SupabaseClient, id: string): Promise<FactureLigne | null> {
  const { data } = await supabase.from("factures_abonnement").select(COLONNES).eq("id", id).maybeSingle();
  return data ? versLigne(data) : null;
}

// Crée ou recalcule le brouillon d'un mois (rien si la facture est émise).
export async function preparerBrouillon(supabase: SupabaseClient, gestionnaireId: string, periode: string, ref?: Referentiel): Promise<FactureLigne | null> {
  const compte = await lireCompteFacture(supabase, gestionnaireId);
  if (!compte) return null;
  const referentiel = ref ?? (await lireReferentiel(supabase));
  const { data: existante } = await supabase
    .from("factures_abonnement")
    .select(COLONNES)
    .eq("gestionnaire_id", gestionnaireId)
    .eq("periode", periode)
    .eq("type", "facture")
    .eq("test", false)
    .neq("statut", "annulee")
    .maybeSingle();
  if (existante && existante.statut !== "brouillon") return versLigne(existante);
  // Commandes rattachées par un essai d'émission interrompu : libérées.
  if (existante) await supabase.from("commandes_facturees").delete().eq("facture_id", existante.id);
  const { debut, fin } = periodeCommandes(compte, referentiel, periode);
  const commandes = await compterCommandesFacturables(supabase, gestionnaireId, debut, fin, metierCompte(compte, referentiel));
  const supplementaires = await formulesSupplementaires(supabase, compte, referentiel, periode, (m, d, f) => compterCommandesFacturables(supabase, gestionnaireId, d, f, m));
  const c = contenu(compte, referentiel, periode, commandes, supplementaires);
  const champs = champsContenu(c, compte, referentiel);
  const requete = existante
    ? supabase.from("factures_abonnement").update(champs).eq("id", existante.id).eq("statut", "brouillon")
    : supabase.from("factures_abonnement").insert({ gestionnaire_id: gestionnaireId, periode, type: "facture", statut: "brouillon", ...champs });
  const { data, error } = await requete.select(COLONNES).maybeSingle();
  if (error) {
    // Course avec un autre passage (index unique) : relecture.
    if (error.code === "23505") return preparerBrouillon(supabase, gestionnaireId, periode, referentiel);
    throw new Error(`Brouillon : ${error.code}`);
  }
  return data ? versLigne(data) : null;
}

// Émet un brouillon : commandes figées, contenu définitif, numéro, PDF,
// notification et e-mail. `manuelle` : émission demandée dans le backoffice
// (possible même si la facturation du compte n'est pas activée).
export async function emettreFacture(
  supabase: SupabaseClient,
  factureId: string,
  options: { manuelle: boolean; params?: ParametresAbonnements }
): Promise<{ ok: true; numero: string } | { ok: false; erreur: string }> {
  const f = await lireFacture(supabase, factureId);
  if (!f || f.type !== "facture") return { ok: false, erreur: "Facture introuvable." };
  if (f.test) return { ok: false, erreur: "Brouillon de TEST : il ne peut jamais être émis." };
  if (f.statut !== "brouillon") return { ok: false, erreur: "Cette facture est déjà émise." };
  const compte = await lireCompteFacture(supabase, f.gestionnaire_id);
  if (!compte) return { ok: false, erreur: "Compte introuvable." };
  const ref = await lireReferentiel(supabase);
  const { debut, fin } = periodeCommandes(compte, ref, f.periode);
  // Contrôle sans rien figer, puis commandes figées et contenu final.
  const essai = contenu(
    compte,
    ref,
    f.periode,
    await compterCommandesFacturables(supabase, f.gestionnaire_id, debut, fin, metierCompte(compte, ref)),
    await formulesSupplementaires(supabase, compte, ref, f.periode, (m, d, x) => compterCommandesFacturables(supabase, f.gestionnaire_id, d, x, m))
  );
  if (!emissionPossible(essai.motifs, options.manuelle)) return { ok: false, erreur: `Facture impossible à émettre : ${essai.motifs.join(" ; ")}.` };
  await supabase.from("commandes_facturees").delete().eq("facture_id", f.id);
  const noms = await nomsEtablissements(supabase, f.gestionnaire_id);
  const figer = async (metier: MetierCommande | null, du: Date, au: Date) => {
    const { data, error } = await supabase.rpc("figer_commandes_facturees", { p_facture: f.id, p_debut: du.toISOString(), p_fin: au.toISOString(), p_metier: metier });
    if (error) throw new Error(`figer_commandes_facturees : ${error.code}`);
    return regrouper((data ?? []).map((r: { etablissement_id: string | null; nombre: number }) => ({ etablissement_id: r.etablissement_id, nombre: Number(r.nombre) })), noms);
  };
  let final: ContenuFacture;
  try {
    // Formule principale sans part par commande : les commandes d'un autre
    // métier facturé à côté ne doivent pas être figées avec elle.
    const metier = metierCompte(compte, ref);
    const principales = metier || !compte.supplementaires.length ? await figer(metier, debut, fin) : [];
    final = contenu(compte, ref, f.periode, principales, await formulesSupplementaires(supabase, compte, ref, f.periode, figer));
  } catch (e) {
    console.error("[abonnements] Commandes non figées", { facture: f.id, erreur: (e as Error)?.message });
    return { ok: false, erreur: "Commandes impossibles à figer." };
  }
  const { error: erreurMaj } = await supabase.from("factures_abonnement").update(champsContenu(final, compte, ref)).eq("id", f.id).eq("statut", "brouillon");
  if (erreurMaj) return { ok: false, erreur: "Enregistrement impossible." };
  const params = options.params ?? (await lireParametresAbonnements(supabase));
  const { data: numero, error } = await supabase.rpc("emettre_facture_abonnement", { p_facture: f.id, p_delai_jours: params.delai_paiement_jours });
  if (error || !numero) return { ok: false, erreur: "Numérotation impossible." };
  console.info("[abonnements] Facture émise", { facture: f.id, numero });
  // J0 = facture disponible (envoyée ci-dessous) : jamais relancée en double.
  await supabase.from("factures_abonnement").update({ relances: { j0: new Date().toISOString() } }).eq("id", f.id);
  await enregistrerPdf(supabase, f.id).catch((e) => console.error("[abonnements] PDF non enregistré", { facture: f.id, erreur: (e as Error)?.message }));
  // J0 : facture disponible (notification et e-mail), compté comme relance J0
  // seulement si les relances sont actives.
  const montant = formaterMontant(final.total_ttc, final.devise);
  const t = texteRelance("j0", numero as string, montant);
  await notifierClient(supabase, f.gestionnaire_id, "facture_disponible", t.titre, t.message, compte.client.email);
  return { ok: true, numero: numero as string };
}

async function notifierClient(supabase: SupabaseClient, gestionnaireId: string, type: string, titre: string, message: string, email: string | null) {
  await supabase.from("notifications").insert({ gestionnaire_id: gestionnaireId, type, titre, message, lien: "/dashboard/parametres/abonnement" });
  if (email) await envoyerEmailAbonnement(email, titre, message).catch(() => false);
}

async function notifierAdmins(supabase: SupabaseClient, titre: string, message: string, lien: string) {
  const { data: admins } = await supabase.from("profils").select("id").eq("est_admin", true);
  if (!admins?.length) return;
  await supabase.from("notifications").insert(admins.map((a) => ({ gestionnaire_id: a.id, type: "abonnement_suspension_imminente", titre, message, lien })));
}

// Brouillon de TEST (backoffice) : facture du mois d'un compte avec une
// formule, une devise et des établissements choisis, pour voir l'écran et le
// PDF. Marqué « TEST », jamais émis, jamais visible par le client ; aucune
// commande n'est figée. Remplace le brouillon de test précédent du même mois.
export async function preparerBrouillonTest(supabase: SupabaseClient, gestionnaireId: string, periode: string, test: OptionsTest): Promise<FactureLigne | null> {
  const compte = await lireCompteFacture(supabase, gestionnaireId);
  if (!compte) return null;
  const ref = await lireReferentiel(supabase);
  const { debut, fin } = bornesMois(decalerPeriode(periode, -1), compte.fuseau);
  const commandes = await compterCommandesFacturables(supabase, gestionnaireId, debut, fin, metierFacture(ref.offres.find((o) => o.code === test.offreCode)), test.etablissements);
  const c = contenu({ ...compte, devise: test.devise, facturationActiveLe: null }, ref, periode, commandes, [], test);
  await supabase.from("factures_abonnement").delete().eq("gestionnaire_id", gestionnaireId).eq("periode", periode).eq("test", true);
  const { data, error } = await supabase
    .from("factures_abonnement")
    .insert({ gestionnaire_id: gestionnaireId, periode, type: "facture", statut: "brouillon", test: true, ...champsContenu(c, compte, ref) })
    .select(COLONNES)
    .single();
  if (error) throw new Error(`Brouillon de test : ${error.code}`);
  return versLigne(data);
}

// --- PDF ---------------------------------------------------------------------

export async function pdfFacture(supabase: SupabaseClient, f: FactureLigne): Promise<Uint8Array> {
  if (f.pdf_chemin) {
    const { data } = await supabase.storage.from("factures").download(f.pdf_chemin);
    if (data) return new Uint8Array(await data.arrayBuffer());
  }
  let numeroOrigine: string | null = null;
  if (f.facture_origine_id) numeroOrigine = (await lireFacture(supabase, f.facture_origine_id))?.numero ?? null;
  const brouillon = f.statut === "brouillon";
  return genererPdfFacture({ ...f, numero_origine: numeroOrigine, emetteur: f.emetteur, client: f.client }, { brouillon, test: f.test });
}

// PDF d'une facture émise : généré une fois et gardé (document définitif).
async function enregistrerPdf(supabase: SupabaseClient, factureId: string) {
  const f = await lireFacture(supabase, factureId);
  if (!f || f.statut === "brouillon" || f.pdf_chemin) return;
  const octets = await pdfFacture(supabase, f);
  const chemin = `abonnements/${f.gestionnaire_id}/${f.numero}.pdf`;
  const { error } = await supabase.storage.from("factures").upload(chemin, octets, { contentType: "application/pdf", upsert: false });
  if (error && !/exists/i.test(error.message)) throw new Error(error.message);
  await supabase.from("factures_abonnement").update({ pdf_chemin: chemin }).eq("id", f.id).is("pdf_chemin", null);
}

// --- Avoir, paiement, suspension ---------------------------------------------

export async function creerAvoir(supabase: SupabaseClient, factureId: string, motif: string, params?: ParametresAbonnements): Promise<{ ok: true; numero: string } | { ok: false; erreur: string }> {
  const f = await lireFacture(supabase, factureId);
  if (!f || f.type !== "facture" || !["emise", "payee"].includes(f.statut)) return { ok: false, erreur: "Seule une facture émise peut faire l'objet d'un avoir." };
  if (f.avoir_id) return { ok: false, erreur: "Cette facture a déjà un avoir." };
  const { data: avoir, error } = await supabase
    .from("factures_abonnement")
    .insert({
      gestionnaire_id: f.gestionnaire_id,
      type: "avoir",
      periode: f.periode,
      statut: "brouillon",
      facture_origine_id: f.id,
      motif_avoir: motif.slice(0, 500),
      devise: f.devise,
      offre_code: null,
      lignes: lignesAvoir(f.lignes),
      total_ht: -f.total_ht,
      montant_tva: -f.montant_tva,
      total_ttc: -f.total_ttc,
      regle_tva: f.regle_tva,
      emetteur: f.emetteur,
      client: f.client,
    })
    .select("id")
    .single();
  if (error || !avoir) return { ok: false, erreur: "Avoir impossible à créer." };
  const p = params ?? (await lireParametresAbonnements(supabase));
  const { data: numero, error: e2 } = await supabase.rpc("emettre_facture_abonnement", { p_facture: avoir.id, p_delai_jours: p.delai_paiement_jours });
  if (e2 || !numero) return { ok: false, erreur: "Numérotation de l'avoir impossible." };
  await supabase.from("factures_abonnement").update({ statut: "annulee", avoir_id: avoir.id }).eq("id", f.id);
  // Commandes libérées : une nouvelle facture du mois peut les reprendre.
  await supabase.from("commandes_facturees").delete().eq("facture_id", f.id);
  await enregistrerPdf(supabase, avoir.id).catch((e) => console.error("[abonnements] PDF de l'avoir non enregistré", { erreur: (e as Error)?.message }));
  await supabase.from("notifications").insert({
    gestionnaire_id: f.gestionnaire_id,
    type: "facture_disponible",
    titre: `Avoir ${numero}`,
    message: `La facture ${f.numero} est annulée par l'avoir ${numero}.`,
    lien: "/dashboard/parametres/abonnement",
  });
  await recalculerRestriction(supabase, f.gestionnaire_id, p);
  return { ok: true, numero: numero as string };
}

export async function changerPaiement(supabase: SupabaseClient, factureId: string, payee: boolean) {
  const f = await lireFacture(supabase, factureId);
  if (!f || f.type !== "facture") return { ok: false as const, erreur: "Facture introuvable." };
  if (payee && f.statut !== "emise") return { ok: false as const, erreur: "Seule une facture à régler peut être marquée payée." };
  if (!payee && f.statut !== "payee") return { ok: false as const, erreur: "Cette facture n'est pas marquée payée." };
  const { error } = await supabase
    .from("factures_abonnement")
    .update(payee ? { statut: "payee", payee_le: new Date().toISOString() } : { statut: "emise", payee_le: null })
    .eq("id", f.id)
    .eq("statut", f.statut);
  if (error) return { ok: false as const, erreur: "Enregistrement impossible." };
  await recalculerRestriction(supabase, f.gestionnaire_id);
  return { ok: true as const };
}

export async function changerSuspension(supabase: SupabaseClient, factureId: string, suspendue: boolean, adminId: string) {
  const f = await lireFacture(supabase, factureId);
  if (!f || f.type !== "facture" || f.statut !== "emise") return { ok: false as const, erreur: "Facture à régler introuvable." };
  const { error } = await supabase
    .from("factures_abonnement")
    .update(suspendue ? { suspension_suspendue_le: new Date().toISOString(), suspension_suspendue_par: adminId } : { suspension_suspendue_le: null, suspension_suspendue_par: null })
    .eq("id", f.id);
  if (error) return { ok: false as const, erreur: "Enregistrement impossible." };
  await recalculerRestriction(supabase, f.gestionnaire_id);
  return { ok: true as const };
}

// --- Restriction --------------------------------------------------------------

async function facturesSuivies(supabase: SupabaseClient, gestionnaireId?: string) {
  let q = supabase
    .from("factures_abonnement")
    .select("id, gestionnaire_id, type, statut, numero, devise, total_ttc, echeance_le, relances, alerte_suspension_le, suspension_suspendue_le")
    .eq("type", "facture")
    .eq("statut", "emise");
  if (gestionnaireId) q = q.eq("gestionnaire_id", gestionnaireId);
  const { data } = await q.limit(2000);
  return (data ?? []).map((f) => ({ ...f, relances: (f.relances as Record<string, string>) ?? {} })) as (FactureSuivie & {
    id: string;
    gestionnaire_id: string;
    numero: string;
    devise: DeviseFacturation;
    total_ttc: number;
  })[];
}

export async function recalculerRestriction(supabase: SupabaseClient, gestionnaireId: string, params?: ParametresAbonnements, maintenant = new Date()): Promise<Restriction> {
  const p = params ?? (await lireParametresAbonnements(supabase));
  const niveau = restrictionCompte(await facturesSuivies(supabase, gestionnaireId), maintenant, p.relances_actives);
  const { data: avant } = await supabase.from("parametres_compte").select("restriction_abonnement").eq("gestionnaire_id", gestionnaireId).maybeSingle();
  if (avant && avant.restriction_abonnement !== niveau) {
    await supabase.from("parametres_compte").update({ restriction_abonnement: niveau }).eq("gestionnaire_id", gestionnaireId);
    console.info("[abonnements] Restriction changée", { gestionnaire: gestionnaireId, avant: avant.restriction_abonnement, apres: niveau });
  }
  return niveau;
}

export async function restrictionAbonnement(supabase: SupabaseClient, gestionnaireId: string): Promise<Restriction> {
  const { data } = await supabase.from("parametres_compte").select("restriction_abonnement").eq("gestionnaire_id", gestionnaireId).maybeSingle();
  return ((data?.restriction_abonnement as Restriction) ?? "aucune") as Restriction;
}

export async function commandesSuspendues(supabase: SupabaseClient, gestionnaireId: string): Promise<boolean> {
  return (await restrictionAbonnement(supabase, gestionnaireId)) === "commandes";
}

// --- Tâche horaire -------------------------------------------------------------

export async function traiterTachesAbonnements(supabase: SupabaseClient, maintenant = new Date()) {
  const bilan = { brouillons: 0, emises: 0, relances: 0, alertes: 0, restrictions: 0 };
  const params = await lireParametresAbonnements(supabase);
  const ref = await lireReferentiel(supabase);

  // 1. Facture du mois (le 1er, puis à chaque passage pour un nouveau compte) :
  // brouillon, émis d'office si tout est rempli et la facturation activée.
  if (params.generation_auto) {
    const { data: comptes } = await supabase.rpc("comptes_a_facturer");
    for (const { gestionnaire_id } of (comptes ?? []) as { gestionnaire_id: string }[]) {
      try {
        const compte = await lireCompteFacture(supabase, gestionnaire_id);
        if (!compte) continue;
        const periode = periodeCourante(maintenant, compte.fuseau);
        const { data: existe } = await supabase
          .from("factures_abonnement")
          .select("id, statut, calcule_le")
          .eq("gestionnaire_id", gestionnaire_id)
          .eq("periode", periode)
          .eq("type", "facture")
          .eq("test", false)
          .neq("statut", "annulee")
          .maybeSingle();
        if (existe && existe.statut !== "brouillon") continue;
        const nouveau = !existe;
        const brouillon = await preparerBrouillon(supabase, gestionnaire_id, periode, ref);
        if (!brouillon) continue;
        if (nouveau) bilan.brouillons += 1;
        // Émise d'office dès que tout est rempli et la facturation du compte
        // activée (le 1er, ou au passage qui suit l'activation : prorata).
        if (emissionPossible(brouillon.motifs_brouillon, false)) {
          const r = await emettreFacture(supabase, brouillon.id, { manuelle: false, params });
          if (r.ok) bilan.emises += 1;
        }
      } catch (erreur) {
        console.error("[abonnements] Facture du mois non préparée", { gestionnaire: gestionnaire_id, erreur: (erreur as Error)?.message });
      }
    }
  }

  // 2. Relances, alerte de suspension (désactivées par défaut).
  const suivies = await facturesSuivies(supabase);
  if (params.relances_actives) {
    for (const f of suivies) {
      const etape = etapeDue(f, maintenant);
      if (etape) {
        const compte = await lireCompteFacture(supabase, f.gestionnaire_id);
        const t = texteRelance(etape, f.numero, formaterMontant(Number(f.total_ttc), f.devise));
        const relances = { ...f.relances, [etape]: maintenant.toISOString() };
        const { data: maj } = await supabase.from("factures_abonnement").update({ relances }).eq("id", f.id).eq("statut", "emise").select("id");
        if (maj?.length) {
          await notifierClient(supabase, f.gestionnaire_id, etape === "j15" || etape === "j30" ? "abonnement_restriction" : "facture_relance", t.titre, t.message, compte?.client.email ?? null);
          bilan.relances += 1;
        }
      }
      if (alerteSuspensionDue(f, maintenant)) {
        const { data: maj } = await supabase.from("factures_abonnement").update({ alerte_suspension_le: maintenant.toISOString() }).eq("id", f.id).is("alerte_suspension_le", null).select("id");
        if (maj?.length) {
          const compte = await lireCompteFacture(supabase, f.gestionnaire_id);
          await notifierAdmins(
            supabase,
            "Suspension dans 3 jours",
            `${compte?.client.nom ?? "Un compte"} : la facture ${f.numero} n'est pas réglée. La prise de commande sera suspendue dans 3 jours. Vous pouvez suspendre la suspension depuis la facture.`,
            "/admin/facturation/factures"
          );
          bilan.alertes += 1;
        }
      }
    }
  }

  // 3. Niveau de restriction de chaque compte concerné.
  const { data: restreints } = await supabase.from("parametres_compte").select("gestionnaire_id").neq("restriction_abonnement", "aucune");
  const ids = new Set([...suivies.map((f) => f.gestionnaire_id), ...(restreints ?? []).map((r) => r.gestionnaire_id as string)]);
  for (const id of ids) {
    const avant = await restrictionAbonnement(supabase, id);
    const apres = await recalculerRestriction(supabase, id, params, maintenant);
    if (rangRestriction(apres) !== rangRestriction(avant)) bilan.restrictions += 1;
  }
  return bilan;
}

export { libelleMois };
