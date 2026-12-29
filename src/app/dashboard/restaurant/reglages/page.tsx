import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage, Onglets } from "@/components/ui";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { lireHorairesEntreprise } from "@/lib/horaires/horaires";
import { resumeHoraires } from "@/lib/horaires/horaires-commun";
import { lireEtablissementCommande, listerTables, numerosWhatsApp } from "@/lib/restaurant/commandes";
import { lienWhatsAppTable } from "@/lib/restaurant/commandes-commun";
import { numeroPourQr, svgQr } from "@/lib/restaurant/qr";
import { chargerEtablissement } from "../donnees";
import { ReglagesRestaurant } from "./ReglagesRestaurant";
import { ChoixEtablissement, ReglagesCommandes, ReglagesLivraisonVue, ReglagesPaiementVue } from "./ReglagesCommandes";
import { TablesQr } from "./TablesQr";
import { ReglagesExperienceVue } from "./ReglagesExperience";
import { sourceVenteApres } from "@/lib/restaurant/commandes-commun";
import { accueilAPublier, detailRefusMeta, flowAJour, jetonMetaDisponible, lireFlow, messageFlowPourClient } from "@/lib/restaurant/flows/flows";
import { FLOW_VERSION_CLASSIQUE } from "@/lib/restaurant/flows/flow-commun";
import { COLONNES_JETON, jetonGestionDisponible, type LigneJeton } from "@/lib/whatsapp/jeton-compte";
import { comptesPaiement, urlNotificationPaiement } from "@/lib/restaurant/paiements/paiements";
import { FOURNISSEURS_PAIEMENT, type Fournisseur } from "@/lib/restaurant/paiements/paiements-commun";
import { connexionsHubrise } from "@/lib/restaurant/hubrise/connexion";
import { lireElementsSansReference } from "@/lib/restaurant/hubrise/synchro";
import { sourceMenu } from "@/lib/restaurant/menu";
import { ConnexionsCaisse } from "./ConnexionsCaisse";
import { comptesUber, urlWebhookUber } from "@/lib/restaurant/uber/compte";
import { comptesStuart, urlWebhookStuart } from "@/lib/restaurant/stuart/compte";

const VUES = [
  { id: "etablissements", label: "Établissements" },
  { id: "commandes", label: "Commandes" },
  { id: "livraison", label: "Livraison" },
  { id: "paiement", label: "Paiement" },
  { id: "experience", label: "Expérience" },
  { id: "tables", label: "Tables et QR codes" },
  { id: "connexions", label: "Connexions" },
] as const;

// Restaurant → Réglages : établissements et horaires (R1-a), puis, par
// établissement (?e=), prise de commande, livraison, paiement et tables (R1-b).
export default async function ReglagesRestaurantPage({ searchParams }: { searchParams: Promise<{ vue?: string; e?: string; hubrise?: string; raison?: string }> }) {
  const { vue: vueBrute, e, hubrise, raison } = await searchParams;
  const vue = VUES.find((v) => v.id === vueBrute)?.id ?? "etablissements";
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { etablissements, courant } = await chargerEtablissement(supabase, user.id, e);
  const lien = (id: string) => `/dashboard/restaurant/reglages?vue=${id}${courant && etablissements.length > 1 ? `&e=${courant.id}` : ""}`;

  let contenu: React.ReactNode;
  if (vue === "etablissements") {
    const [adresses, { horaires }] = await Promise.all([lireAdresses(supabase, user.id), lireHorairesEntreprise(supabase, user.id)]);
    contenu = (
      <ReglagesRestaurant
        etablissements={etablissements}
        adresses={adresses.map((a) => ({ id: a.id, nom: a.nom, adresse: a.adresse, latitude: a.latitude ?? null, longitude: a.longitude ?? null }))}
        horairesOuverture={horaires?.actif ? resumeHoraires(horaires) : null}
      />
    );
  } else {
    const etab = await lireEtablissementCommande(supabase, user.id, courant.id);
    const choix = etablissements.length > 1 ? <ChoixEtablissement etablissements={etablissements.map((x) => ({ id: x.id, nom: x.nom }))} courant={courant.id} vue={vue} /> : null;
    if (vue === "commandes") {
      const numeros = await numerosWhatsApp(supabase, user.id);
      contenu = (
        <>
          {choix}
          <ReglagesCommandes etablissement={{ id: etab.id, nom: etab.nom }} reglages={etab.reglages} numeros={numeros.map((n) => ({ id: n.id, numero: n.numero_e164!, nom: n.nom }))} />
        </>
      );
    } else if (vue === "livraison") {
      const [adresses, uber, stuart, connexions] = await Promise.all([lireAdresses(supabase, user.id), comptesUber(supabase, user.id), comptesStuart(supabase, user.id), connexionsHubrise(supabase, user.id)]);
      const cx = connexions[etab.id] ?? null;
      const adresse = adresses.find((a) => a.id === etab.adresse_id);
      contenu = (
        <>
          {choix}
          <ReglagesLivraisonVue
            etablissement={{ id: etab.id, nom: etab.nom, devise: etab.devise }}
            livraison={etab.reglages.livraison}
            coordonnees={adresse?.latitude != null && adresse.longitude != null}
            uber={{ compte: uber[etab.id] ?? null, urlWebhook: urlWebhookUber(etab.id) }}
            stuart={{ compte: stuart[etab.id] ?? null, urlWebhook: urlWebhookStuart(etab.id) }}
            caisse={{ connectee: cx?.statut === "connecte", envoi: !!cx?.envoyer_commandes }}
          />
        </>
      );
    } else if (vue === "connexions") {
      const [connexions, source] = await Promise.all([connexionsHubrise(supabase, user.id), sourceMenu(supabase, user.id, etab.id)]);
      const fuseau = etab.fuseau_horaire;
      const sansReference = source === "akilai" && connexions[etab.id] ? await lireElementsSansReference(supabase, user.id, etab.id) : [];
      contenu = (
        <>
          {choix}
          <ConnexionsCaisse etablissement={{ id: etab.id, nom: etab.nom }} source={source} connexion={connexions[etab.id] ?? null} fuseau={fuseau} retour={{ etat: hubrise ?? null, raison: raison ?? null }} sansReference={sansReference} />
        </>
      );
    } else if (vue === "paiement") {
      const comptes = await comptesPaiement(supabase, user.id);
      const urlsNotification = Object.fromEntries(FOURNISSEURS_PAIEMENT.map((f) => [f, urlNotificationPaiement(f, etab.id)])) as Record<Fournisseur, string>;
      contenu = (
        <>
          {choix}
          <ReglagesPaiementVue etablissement={{ id: etab.id, devise: etab.devise }} paiement={etab.reglages.paiement} modes={etab.reglages.modes} compte={comptes[etab.id] ?? null} urlsNotification={urlsNotification} />
        </>
      );
    } else if (vue === "experience") {
      const [numeros, flow, { data: produits }, { data: ligneJeton }, { data: categories }, { count: nbFormules }] = await Promise.all([
        numerosWhatsApp(supabase, user.id),
        etab.reglages.channel_account_id ? lireFlow(supabase, user.id, etab.reglages.channel_account_id) : Promise.resolve(null),
        supabase.from("restaurant_produits").select("id, nom, categorie_id, suggestions, statut").eq("gestionnaire_id", user.id).eq("etablissement_id", etab.id).order("nom").limit(500),
        etab.reglages.channel_account_id
          ? supabase.from("channel_accounts").select(COLONNES_JETON).eq("id", etab.reglages.channel_account_id).eq("gestionnaire_id", user.id).maybeSingle()
          : Promise.resolve({ data: null }),
        supabase.from("restaurant_categories").select("id, nom").eq("gestionnaire_id", user.id).eq("etablissement_id", etab.id),
        supabase.from("restaurant_formules").select("id", { count: "exact", head: true }).eq("gestionnaire_id", user.id).eq("etablissement_id", etab.id),
      ]);
      const numero = numeros.find((n) => n.id === etab.reglages.channel_account_id)?.numero_e164 ?? null;
      // D'où viendra la vente additionnelle après le récapitulatif (encart
      // d'explication quand aucune suggestion n'est réglée).
      const nomsCategories = new Map(((categories ?? []) as { id: string; nom: string }[]).map((c) => [c.id, c.nom]));
      const sourceVente = sourceVenteApres(
        ((produits ?? []) as { nom: string; categorie_id: string | null; suggestions: string[] | null; statut: string }[])
          .filter((p) => p.statut !== "masque")
          .map((p) => ({ nom: p.nom, categorie: (p.categorie_id && nomsCategories.get(p.categorie_id)) || "", suggestions: p.suggestions?.length ?? 0 })),
        etab.reglages.experience.ventes.suggestion_generale,
        nbFormules ?? 0,
      );
      contenu = (
        <>
          {choix}
          <ReglagesExperienceVue
            etablissement={{ id: etab.id, devise: etab.devise }}
            experience={etab.reglages.experience}
            modes={etab.reglages.modes}
            produits={((produits ?? []) as { id: string; nom: string }[]).map((p) => ({ id: p.id, nom: p.nom }))}
            sourceVente={sourceVente}
            numero={numero}
            metaDisponible={jetonMetaDisponible() || (!!ligneJeton && jetonGestionDisponible(ligneJeton as LigneJeton))}
            flow={
              flow
                ? { statut: flow.statut === "actif" && !flowAJour(flow.flow_version) ? "erreur" : flow.statut, erreur: flow.statut === "actif" && !flowAJour(flow.flow_version) ? "Nouvelle version du menu WhatsApp disponible : cliquez sur « Republier le menu WhatsApp ». En attendant, le menu est envoyé sous forme de liste." : messageFlowPourClient(flow.erreur_code, flow.erreur), detail: flow.statut === "erreur" ? detailRefusMeta(flow.erreur) : [], version: flow.flow_version ?? null, publie_le: (flow as unknown as { publie_le: string | null }).publie_le ?? null, suggestions: flow.suggestions ?? [], suggestions_appliquees_le: flow.suggestions_appliquees_le, suggestions_erreur: flow.suggestions_erreur, accueilAPublier: flow.statut === "actif" && flowAJour(flow.flow_version) && flow.flow_version !== FLOW_VERSION_CLASSIQUE && (await accueilAPublier(supabase, user.id, flow.channel_account_id, flow.accueil)) }
                : null
            }
          />
        </>
      );
    } else {
      const [tables, numero] = await Promise.all([listerTables(supabase, user.id, etab.id), numeroPourQr(supabase, user.id, etab.reglages.channel_account_id)]);
      const qr = numero ? await Promise.all(tables.map(async (t) => ({ ...t, svg: await svgQr(lienWhatsAppTable(numero, t.nom, etab.nom)), lien: lienWhatsAppTable(numero, t.nom, etab.nom) }))) : tables.map((t) => ({ ...t, svg: null, lien: null }));
      contenu = (
        <>
          {choix}
          <TablesQr etablissement={{ id: etab.id, nom: etab.nom }} tables={qr} numero={numero} surPlace={etab.reglages.modes.includes("sur_place")} />
        </>
      );
    }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <EnTetePage titre="Réglages du restaurant" description="Vos établissements, la prise de commande par l'assistant, la livraison, le paiement, l'expérience de commande sur WhatsApp, les QR codes des tables et la connexion à votre caisse." />
      <div className="mb-6">
        <Onglets onglets={VUES.map((v) => ({ id: v.id, label: v.label, href: lien(v.id) }))} actif={vue} label="Réglages du restaurant" />
      </div>
      {contenu}
    </div>
  );
}
