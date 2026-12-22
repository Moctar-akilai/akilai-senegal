import type { SupabaseClient } from "@supabase/supabase-js";
import { categorieEffective, type Categorie } from "@/lib/whatsapp/modeles-commun";
import { libelleCredits, paysDuNumero } from "@/lib/credits/credits-commun";
import { lireTarifs, tarifPour, ACTION_MESSAGE_MODELE } from "@/lib/credits/credits";
import type { CorrespondancesRappel, DelaiRappel, StatutEnvoiAuto } from "./rappels-commun";
import type { ConfigRappelVue, EnvoiRappelVue } from "@/app/dashboard/agenda/RappelRendezVous";

// Données du réglage des rappels de rendez-vous, affiché dans l'Agenda et
// dans Campagnes → Rappels de RDV (même composant RappelRendezVous).
export async function chargerRappelsVue(supabase: SupabaseClient, gestionnaireId: string) {
  const [{ data: numeros }, { data: config }, { data: parametres }] = await Promise.all([
    supabase
      .from("channel_accounts")
      .select("id, numero_e164, statut")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("canal", "whatsapp")
      .eq("numero_interne", false)
      .neq("statut", "deconnecte")
      .order("created_at", { ascending: true }),
    supabase
      .from("messages_automatiques")
      .select("id, actif, channel_account_id, modele_id, delai, variables")
      .eq("gestionnaire_id", gestionnaireId)
      .eq("type", "rappel_rendez_vous")
      .maybeSingle(),
    supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", gestionnaireId).maybeSingle(),
  ]);

  const idsNumeros = ((numeros ?? []) as { id: string }[]).map((n) => n.id);
  const { data: modeles } = idsNumeros.length
    ? await supabase
        .from("modeles_whatsapp")
        .select("id, channel_account_id, nom, corps, categorie, categorie_meta, statut")
        .eq("gestionnaire_id", gestionnaireId)
        .in("channel_account_id", idsNumeros)
        .neq("origine", "interne")
        .not("statut", "in", "(refuse,desactive,erreur)")
        .order("created_at", { ascending: false })
    : { data: [] };

  const { data: envois } = config
    ? await supabase
        .from("envois_automatiques")
        .select("id, statut, prevu_le, motif, rendez_vous:rendez_vous_id(titre), contact:contact_id(nom, telephone)")
        .eq("gestionnaire_id", gestionnaireId)
        .eq("message_automatique_id", config.id)
        .order("prevu_le", { ascending: false })
        .limit(10)
    : { data: [] };

  // Coût affiché avant l'activation : tarif utilitaire du pays du numéro.
  const tarifs = await lireTarifs(supabase, ACTION_MESSAGE_MODELE);
  const listeNumeros = (numeros ?? []) as { id: string; numero_e164: string | null; statut: string }[];
  const tarif = tarifPour(tarifs, "utilitaire", paysDuNumero(listeNumeros[0]?.numero_e164 ?? null));

  const configVue: ConfigRappelVue = config
    ? {
        actif: config.actif as boolean,
        channelAccountId: config.channel_account_id as string,
        modeleId: config.modele_id as string | null,
        delai: config.delai as unknown as DelaiRappel,
        variables: (config.variables ?? {}) as unknown as CorrespondancesRappel,
      }
    : null;

  const envoisVue: EnvoiRappelVue[] = ((envois ?? []) as unknown as {
    id: string;
    statut: StatutEnvoiAuto;
    prevu_le: string;
    motif: string | null;
    rendez_vous: { titre: string | null } | null;
    contact: { nom: string | null; telephone: string | null } | null;
  }[]).map((e) => ({
    id: e.id,
    statut: e.statut,
    prevuLe: e.prevu_le,
    motif: e.motif,
    titre: e.rendez_vous?.titre ?? null,
    contact: e.contact?.nom || e.contact?.telephone || null,
  }));

  type LigneModele = { id: string; channel_account_id: string; nom: string; corps: string; categorie: string; categorie_meta: string | null; statut: string };
  return {
    numeros: listeNumeros.map((n) => ({ id: n.id, numero: n.numero_e164, enLigne: n.statut === "en_ligne" })),
    modeles: ((modeles ?? []) as LigneModele[]).map((m) => ({
      id: m.id,
      numeroId: m.channel_account_id,
      nom: m.nom,
      corps: m.corps,
      utilitaire: categorieEffective({ categorie: m.categorie as Categorie, categorie_meta: (m.categorie_meta as Categorie | null) ?? null }) === "utilitaire",
      approuve: m.statut === "approuve",
    })),
    config: configVue,
    envois: envoisVue,
    fuseau: (parametres?.fuseau_horaire as string | undefined) ?? "Africa/Dakar",
    coutCredits: tarif ? `${libelleCredits(Number(tarif.credits))} par message` : null,
  };
}
