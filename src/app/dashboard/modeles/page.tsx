import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { motifRefusEnClair } from "@/lib/whatsapp/modeles";
import type { Bouton, Categorie, StatutModele, VariableModele } from "@/lib/whatsapp/modeles-commun";
import { ModelesWhatsApp, type ModeleVue, type NumeroVue } from "./ModelesWhatsApp";
import { BibliothequeModeles } from "./BibliothequeModeles";
import { estCodeMetier } from "@/lib/metiers/metiers";
import { EnTetePage } from "@/components/ui";

// Modèles de messages WhatsApp : un ensemble par numéro connecté (le
// modèle est approuvé par Meta pour le WABA de ce numéro). Le numéro
// interne d'AkilAI n'apparaît jamais ici.
export default async function ModelesPage() {
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: numeros }, { data: profil }, { data: compte }] = await Promise.all([
    supabase
      .from("channel_accounts")
      .select("id, numero_e164, statut, twilio_sous_compte_sid")
      .eq("gestionnaire_id", user.id)
      .eq("canal", "whatsapp")
      .eq("numero_interne", false)
      .neq("statut", "deconnecte")
      .order("created_at", { ascending: true }),
    supabase.from("profils_entreprise").select("secteur_code").eq("gestionnaire_id", user.id).maybeSingle(),
    supabase.from("profils").select("nom").eq("id", user.id).maybeSingle(),
  ]);
  const metierCompte = estCodeMetier(profil?.secteur_code) ? profil.secteur_code : null;

  const ids = (numeros ?? []).map((n) => n.id);
  const { data: modeles } = ids.length
    ? await supabase
        .from("modeles_whatsapp")
        .select(
          "id, channel_account_id, nom, langue, categorie, categorie_meta, corps, variables, entete, pied, boutons, origine, statut, motif_refus, erreur, soumis_le, statut_le"
        )
        .eq("gestionnaire_id", user.id)
        .in("channel_account_id", ids)
        .neq("origine", "interne")
        .order("created_at", { ascending: false })
    : { data: [] };

  const numerosVue: NumeroVue[] = (numeros ?? []).map((n) => ({
    id: n.id,
    numero: n.numero_e164,
    pret: !!n.twilio_sous_compte_sid,
  }));

  const modelesVue: ModeleVue[] = (modeles ?? []).map((m) => ({
    id: m.id,
    numeroId: m.channel_account_id,
    nom: m.nom,
    langue: m.langue as "fr" | "en",
    categorie: m.categorie as Categorie,
    categorieMeta: (m.categorie_meta as Categorie | null) ?? null,
    corps: m.corps,
    variables: (m.variables ?? []) as VariableModele[],
    entete: m.entete,
    pied: m.pied,
    boutons: (m.boutons ?? []) as Bouton[],
    statut: m.statut as StatutModele,
    motifRefus: m.statut === "refuse" ? motifRefusEnClair(m.motif_refus) : null,
    erreur: m.statut === "erreur" ? m.erreur : null,
    date: m.statut_le ?? m.soumis_le,
  }));

  return (
    <div className="space-y-6">
      <EnTetePage
        titre="Modèles WhatsApp"
        description="Pour écrire à un client plus de 24 h après son dernier message, ou pour une campagne, WhatsApp exige un modèle approuvé par Meta. Créez vos modèles ici, à partir de la bibliothèque ou de zéro."
      />

      {numerosVue.length === 0 ? (
        <>
          <div className="rounded-lg border border-dashed border-bordure p-8 text-center text-sm text-texte-secondaire">
            Connectez d&apos;abord un numéro WhatsApp dans{" "}
            <Link href="/dashboard/parametres" className="font-medium text-encre underline">
              Paramètres
            </Link>
            .
          </div>
          <BibliothequeModeles metierCompte={metierCompte} />
        </>
      ) : (
        <ModelesWhatsApp numeros={numerosVue} modeles={modelesVue} metierCompte={metierCompte} expediteur={compte?.nom || "Votre entreprise"} />
      )}
    </div>
  );
}
