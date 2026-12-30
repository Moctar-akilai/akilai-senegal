import Link from "next/link";
import { createServiceClient } from "@/lib/supabase/service";
import { lireOffres } from "@/lib/abonnements/offres";

function debutMoisISO() {
  const maintenant = new Date();
  return new Date(maintenant.getFullYear(), maintenant.getMonth(), 1).toISOString();
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatDateHeure(date: string | null) {
  if (!date) return "jamais";
  return new Date(date).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

const LIBELLES_STATUT: Record<string, string> = {
  en_ligne: "en ligne",
  en_cours: "en cours",
  en_attente_verification: "vérification",
  hors_ligne: "hors ligne",
  erreur: "erreur",
};

export default async function AdminClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; plan?: string; statut?: string }>;
}) {
  const { q, plan: filtrePlanParam, statut: filtreStatutParam } = await searchParams;
  const recherche = (q ?? "").trim().toLowerCase();
  const filtreStatut = filtreStatutParam === "actif" || filtreStatutParam === "inactif" ? filtreStatutParam : "";

  const supabase = createServiceClient();
  // Formules réglées dans le backoffice (migration 078).
  const PLANS = (await lireOffres(supabase)).map((o) => o.code);
  const filtrePlan = PLANS.includes(filtrePlanParam ?? "") ? filtrePlanParam! : "";

  const { data: profilsClients } = await supabase
    .from("profils")
    .select("id, nom, telephone, created_at")
    .eq("est_admin", false)
    .order("created_at", { ascending: false });
  const idsClients = (profilsClients ?? []).map((p) => p.id);

  const debutMois = debutMoisISO();

  const [
    { data: parametresComptes },
    { data: automatisations },
    { data: contacts },
    { data: messagesCeMois },
    { data: numeros },
  ] = await Promise.all([
      supabase.from("parametres_compte").select("gestionnaire_id, plan").in("gestionnaire_id", idsClients),
      supabase.from("automatisations").select("gestionnaire_id, statut").in("gestionnaire_id", idsClients),
      supabase.from("contacts").select("gestionnaire_id").in("gestionnaire_id", idsClients),
      supabase
        .from("messages")
        .select("gestionnaire_id")
        .in("gestionnaire_id", idsClients)
        .gte("created_at", debutMois),
      // Surveillance des numéros WhatsApp (migration 025).
      supabase
        .from("channel_accounts")
        .select("id, gestionnaire_id, numero_e164, statut, dernier_entrant_twilio_le, dernier_echo_meta_le, alerte_surveillance")
        .eq("canal", "whatsapp")
        .neq("statut", "deconnecte")
        .in("gestionnaire_id", idsClients)
        .order("created_at", { ascending: true }),
    ]);

  const numerosParId = new Map<string, NonNullable<typeof numeros>>();
  for (const n of numeros ?? []) {
    numerosParId.set(n.gestionnaire_id, [...(numerosParId.get(n.gestionnaire_id) ?? []), n]);
  }

  // Emails : pas stockés sur profils, uniquement sur auth.users — un seul
  // appel groupé (jusqu'à 1000 comptes) plutôt qu'un appel par client.
  const { data: listeUtilisateurs } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  const emailParId = new Map((listeUtilisateurs?.users ?? []).map((u) => [u.id, u.email ?? ""]));

  const planParId = new Map((parametresComptes ?? []).map((pc) => [pc.gestionnaire_id, pc.plan]));
  const gestionnairesActifs = new Set(
    (automatisations ?? []).filter((a) => a.statut === "actif").map((a) => a.gestionnaire_id)
  );

  const contactsParId = new Map<string, number>();
  for (const c of contacts ?? []) {
    contactsParId.set(c.gestionnaire_id, (contactsParId.get(c.gestionnaire_id) ?? 0) + 1);
  }
  const messagesParId = new Map<string, number>();
  for (const m of messagesCeMois ?? []) {
    messagesParId.set(m.gestionnaire_id, (messagesParId.get(m.gestionnaire_id) ?? 0) + 1);
  }

  let lignes = (profilsClients ?? []).map((p) => ({
    id: p.id,
    nom: p.nom || "—",
    email: emailParId.get(p.id) ?? "",
    plan: planParId.get(p.id) ?? "Essentiel",
    actif: gestionnairesActifs.has(p.id),
    createdAt: p.created_at,
    nbContacts: contactsParId.get(p.id) ?? 0,
    nbMessagesCeMois: messagesParId.get(p.id) ?? 0,
    numeros: numerosParId.get(p.id) ?? [],
  }));

  if (recherche) {
    lignes = lignes.filter(
      (l) => l.nom.toLowerCase().includes(recherche) || l.email.toLowerCase().includes(recherche)
    );
  }
  if (filtrePlan) {
    lignes = lignes.filter((l) => l.plan === filtrePlan);
  }
  if (filtreStatut) {
    lignes = lignes.filter((l) => (filtreStatut === "actif" ? l.actif : !l.actif));
  }

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-semibold text-encre">Clients</h1>

      <form className="flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-texte-secondaire">Recherche</label>
          <input
            type="text"
            name="q"
            defaultValue={q ?? ""}
            placeholder="Nom ou email…"
            className="w-64 rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-bleu"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-texte-secondaire">Plan</label>
          <select
            name="plan"
            defaultValue={filtrePlan}
            className="rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-bleu"
          >
            <option value="">Tous</option>
            {PLANS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-texte-secondaire">Statut</label>
          <select
            name="statut"
            defaultValue={filtreStatut}
            className="rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-bleu"
          >
            <option value="">Tous</option>
            <option value="actif">Actif</option>
            <option value="inactif">Inactif</option>
          </select>
        </div>
        <button
          type="submit"
          className="rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol"
        >
          Filtrer
        </button>
      </form>

      <div className="overflow-x-auto rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-bordure text-xs uppercase tracking-wide text-texte-secondaire">
            <tr>
              <th className="px-4 py-3">Nom</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Plan</th>
              <th className="px-4 py-3">Statut</th>
              <th className="px-4 py-3">Créé le</th>
              <th className="px-4 py-3">Contacts</th>
              <th className="px-4 py-3">Messages (ce mois)</th>
              <th className="px-4 py-3">Numéros WhatsApp</th>
            </tr>
          </thead>
          <tbody>
            {lignes.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-texte-secondaire">
                  Aucun client ne correspond à ces filtres.
                </td>
              </tr>
            ) : (
              lignes.map((l) => (
                <tr key={l.id} className="border-b border-bordure last:border-0 hover:bg-bordure/30">
                  <td className="px-4 py-3">
                    <Link href={`/admin/clients/${l.id}`} className="font-medium text-encre hover:underline">
                      {l.nom}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-texte-secondaire">{l.email || "—"}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-neutre-pastel px-2 py-0.5 text-xs font-medium text-neutre-pastel-texte">
                      {l.plan}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        l.actif ? "bg-succes-pastel text-succes-pastel-texte" : "bg-bordure text-texte-secondaire"
                      }`}
                    >
                      {l.actif ? "Actif" : "Inactif"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-texte-secondaire">{formatDate(l.createdAt)}</td>
                  <td className="px-4 py-3 tabular-nums">{l.nbContacts}</td>
                  <td className="px-4 py-3 tabular-nums">{l.nbMessagesCeMois}</td>
                  <td className="px-4 py-3 text-xs">
                    {l.numeros.length === 0 ? (
                      <span className="text-texte-secondaire">—</span>
                    ) : (
                      <ul className="space-y-1">
                        {l.numeros.map((n) => (
                          <li
                            key={n.id}
                            className={n.alerte_surveillance ? "rounded bg-erreur-pastel px-1.5 py-0.5 text-erreur-pastel-texte" : ""}
                          >
                            <span className="font-medium">{n.numero_e164 ?? "—"}</span> · {LIBELLES_STATUT[n.statut] ?? n.statut}
                            <br />
                            <span className="text-texte-secondaire">
                              Entrant : {formatDateHeure(n.dernier_entrant_twilio_le)} · Écho : {formatDateHeure(n.dernier_echo_meta_le)}
                            </span>
                            {n.alerte_surveillance && <span className="block font-medium">⚠ Alerte surveillance</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
