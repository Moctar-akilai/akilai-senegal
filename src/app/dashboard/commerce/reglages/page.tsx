import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { EnTetePage, Onglets } from "@/components/ui";
import { lireReglagesCommerce } from "@/lib/commerce/commande-commun";
import { lireAdresses } from "@/lib/assistant/outils-module";
import { etatMenuBoutique } from "@/lib/commerce/flow";
import { adresseEtablissement, lireEtablissementCommande, numerosWhatsApp } from "@/lib/restaurant/commandes";
import { comptesPaiement, urlNotificationPaiement } from "@/lib/restaurant/paiements/paiements";
import { FOURNISSEURS_PAIEMENT, type Fournisseur } from "@/lib/commandes/paiements/paiements-commun";
import { ChoixEtablissement } from "@/app/dashboard/restaurant/reglages/ReglagesCommandes";
import { chargerBoutique } from "../donnees";
import { Boutiques } from "./Boutiques";
import { MenuBoutique } from "./MenuBoutique";
import { ReglagesCommande, ReglagesLivraisonBoutique, ReglagesPaiementBoutique } from "./ReglagesBoutique";

const VUES = [
  { id: "boutiques", label: "Boutiques" },
  { id: "commandes", label: "Commandes" },
  { id: "livraison", label: "Livraison" },
  { id: "paiement", label: "Paiement" },
  { id: "menu", label: "Catalogue WhatsApp" },
];

// Commerce → Réglages : mêmes onglets et même ordre que le Restaurant.
export default async function ReglagesBoutiquePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { boutiques, courante, suffixe } = await chargerBoutique(supabase, user.id, sp.e);
  const vue = VUES.some((v) => v.id === sp.vue) ? (sp.vue as string) : "boutiques";
  const etab = await lireEtablissementCommande(supabase, user.id, courante.id);
  const r = etab.reglages;
  const boutique = { id: courante.id, nom: courante.nom, devise: courante.devise };

  let contenu;
  if (vue === "boutiques") {
    const adresses = await lireAdresses(supabase, user.id);
    contenu = <Boutiques boutiques={boutiques} adresses={adresses.map((a) => ({ id: a.id, nom: a.nom, adresse: a.adresse, latitude: a.latitude ?? null, longitude: a.longitude ?? null }))} />;
  } else if (vue === "menu") {
    const compte = r.channel_account_id;
    const numero = compte ? (await numerosWhatsApp(supabase, user.id)).find((n) => n.id === compte) : undefined;
    contenu = <MenuBoutique boutiqueId={courante.id} numero={numero ? (numero.numero_e164 ?? "votre numéro") : null} etat={numero ? await etatMenuBoutique(supabase, user.id, numero.id) : null} />;
  } else if (vue === "livraison") {
    const adresse = await adresseEtablissement(supabase, user.id, etab);
    contenu = <ReglagesLivraisonBoutique boutique={boutique} livraison={r.livraison} situee={adresse?.latitude != null && adresse.longitude != null} />;
  } else if (vue === "paiement") {
    const comptes = await comptesPaiement(supabase, user.id);
    const urls = Object.fromEntries(FOURNISSEURS_PAIEMENT.map((f) => [f, urlNotificationPaiement(f, courante.id)])) as Record<Fournisseur, string>;
    contenu = <ReglagesPaiementBoutique boutique={boutique} paiement={r.paiement} compte={comptes[courante.id] ?? null} urlsNotification={urls} />;
  } else {
    const [numeros, { data: ligne }] = await Promise.all([numerosWhatsApp(supabase, user.id), supabase.from("restaurant_etablissements").select("reglages_commerce").eq("id", courante.id).eq("gestionnaire_id", user.id).maybeSingle()]);
    contenu = <ReglagesCommande boutique={boutique} reglages={r} commerce={lireReglagesCommerce((ligne as { reglages_commerce?: unknown } | null)?.reglages_commerce)} numeros={numeros.map((n) => ({ id: n.id, numero: n.numero_e164 ?? "Numéro", nom: n.nom }))} />;
  }
  return (
    <div key={courante.id} className="mx-auto max-w-5xl">
      <EnTetePage titre="Réglages de la boutique" description="Vos boutiques, la prise de commande par l'assistant, la livraison, le paiement et le catalogue sur WhatsApp." />
      <div className="mb-6">
        <Onglets onglets={VUES.map((v) => ({ ...v, href: `/dashboard/commerce/reglages?vue=${v.id}${suffixe}` }))} actif={vue} label="Réglages de la boutique" />
      </div>
      {vue !== "boutiques" && <ChoixEtablissement module="commerce" etablissements={boutiques.map((b) => ({ id: b.id, nom: b.nom }))} courant={courante.id} vue={vue} />}
      <div key={vue}>{contenu}</div>
    </div>
  );
}
