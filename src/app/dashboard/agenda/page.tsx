import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { categorieEffective, type Categorie } from "@/lib/whatsapp/modeles-commun";
import { libelleCredits, paysDuNumero } from "@/lib/credits/credits-commun";
import { lireTarifs, tarifPour, ACTION_MESSAGE_MODELE } from "@/lib/credits/credits";
import type { CorrespondancesRappel, DelaiRappel, StatutEnvoiAuto } from "@/lib/automatiques/rappels-commun";
import { AgendaView } from "./AgendaView";
import { RappelRendezVous, type ConfigRappelVue, type EnvoiRappelVue } from "./RappelRendezVous";

export default async function AgendaPage() {
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const [{ data: integrations }, { data: contacts }, { data: numeros }, { data: config }, { data: parametres }] = await Promise.all([
    supabase
      .from("integrations")
      .select("fournisseur, statut")
      .eq("gestionnaire_id", user.id)
      .in("fournisseur", ["google_calendar", "calendly"])
      .eq("statut", "connecte"),
    supabase
      .from("contacts")
      .select("id, nom, telephone")
      .eq("gestionnaire_id", user.id)
      .not("telephone", "is", null)
      .order("derniere_interaction", { ascending: false, nullsFirst: false })
      .limit(1000),
    supabase
      .from("channel_accounts")
      .select("id, numero_e164, statut")
      .eq("gestionnaire_id", user.id)
      .eq("canal", "whatsapp")
      .eq("numero_interne", false)
      .neq("statut", "deconnecte")
      .order("created_at", { ascending: true }),
    supabase
      .from("messages_automatiques")
      .select("id, actif, channel_account_id, modele_id, delai, variables")
      .eq("gestionnaire_id", user.id)
      .eq("type", "rappel_rendez_vous")
      .maybeSingle(),
    supabase.from("parametres_compte").select("fuseau_horaire").eq("gestionnaire_id", user.id).maybeSingle(),
  ]);

  const integrationConnectee = (integrations ?? []).length > 0;
  const idsNumeros = (numeros ?? []).map((n) => n.id);
  const { data: modeles } = idsNumeros.length
    ? await supabase
        .from("modeles_whatsapp")
        .select("id, channel_account_id, nom, corps, categorie, categorie_meta, statut")
        .eq("gestionnaire_id", user.id)
        .in("channel_account_id", idsNumeros)
        .neq("origine", "interne")
        .not("statut", "in", "(refuse,desactive,erreur)")
        .order("created_at", { ascending: false })
    : { data: [] };

  const { data: envois } = config
    ? await supabase
        .from("envois_automatiques")
        .select("id, statut, prevu_le, motif, rendez_vous:rendez_vous_id(titre), contact:contact_id(nom, telephone)")
        .eq("gestionnaire_id", user.id)
        .eq("message_automatique_id", config.id)
        .order("prevu_le", { ascending: false })
        .limit(10)
    : { data: [] };

  // Coût affiché avant l'activation : tarif utilitaire du pays du numéro.
  const tarifs = await lireTarifs(supabase, ACTION_MESSAGE_MODELE);
  const pays = paysDuNumero((numeros ?? [])[0]?.numero_e164 ?? null);
  const tarif = tarifPour(tarifs, "utilitaire", pays);

  const configVue: ConfigRappelVue = config
    ? {
        actif: config.actif,
        channelAccountId: config.channel_account_id,
        modeleId: config.modele_id,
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

  return (
    <div className="space-y-6">
      <AgendaView integrationConnectee={integrationConnectee} contacts={contacts ?? []} fuseau={parametres?.fuseau_horaire ?? "Africa/Dakar"} />
      <RappelRendezVous
        numeros={(numeros ?? []).map((n) => ({ id: n.id, numero: n.numero_e164, enLigne: n.statut === "en_ligne" }))}
        modeles={(modeles ?? []).map((m) => ({
          id: m.id,
          numeroId: m.channel_account_id,
          nom: m.nom,
          corps: m.corps,
          utilitaire: categorieEffective({ categorie: m.categorie as Categorie, categorie_meta: (m.categorie_meta as Categorie | null) ?? null }) === "utilitaire",
          approuve: m.statut === "approuve",
        }))}
        config={configVue}
        envois={envoisVue}
        fuseau={parametres?.fuseau_horaire ?? "Africa/Dakar"}
        coutCredits={tarif ? `${libelleCredits(Number(tarif.credits))} par message` : null}
      />
    </div>
  );
}
