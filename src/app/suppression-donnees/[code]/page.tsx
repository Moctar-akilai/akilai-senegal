import { createServiceClient } from "@/lib/supabase/service";

// Page publique de suivi d'une demande de suppression des données reçue de
// Meta (app AkilAI Social). Le code de confirmation est le seul paramètre ;
// aucune donnée personnelle n'est affichée.
export const dynamic = "force-dynamic";

const dateFr = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Africa/Dakar" }).format(new Date(iso));

export default async function SuppressionDonneesPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const codeNettoye = code.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  const { data } = await createServiceClient()
    .from("demandes_suppression_meta")
    .select("statut, recue_le, terminee_le")
    .eq("code", codeNettoye)
    .maybeSingle();

  return (
    <main className="mx-auto max-w-xl px-5 py-16">
      <h1 className="font-display text-2xl font-semibold text-encre">Suppression de vos données</h1>
      <p className="mt-2 text-sm text-texte-secondaire">AkilAI — connexion Facebook et Instagram</p>
      <div className="mt-8 rounded-xl border border-bordure bg-carte p-5 shadow-[var(--shadow-carte)]">
        <p className="text-sm text-texte-secondaire">Code de confirmation</p>
        <p className="mt-1 break-all font-mono text-base text-encre">{codeNettoye || "—"}</p>
        {data ? (
          <>
            <p className="mt-5 text-sm text-texte-secondaire">État</p>
            <p className="mt-1 text-base font-medium text-encre">
              {data.statut === "terminee" ? "Suppression terminée" : "Demande reçue, suppression en cours"}
            </p>
            <p className="mt-3 text-sm text-texte-secondaire">
              Demande reçue le {dateFr(data.recue_le)}
              {data.terminee_le ? `, traitée le ${dateFr(data.terminee_le)}` : ""}.
            </p>
            <p className="mt-5 text-sm leading-relaxed text-encre">
              Les accès à vos Pages Facebook et comptes Instagram, ainsi que les conversations, commentaires, contacts et
              fichiers reçus par ces comptes dans AkilAI, ont été supprimés.
            </p>
          </>
        ) : (
          <p className="mt-5 text-sm text-encre">Aucune demande ne correspond à ce code.</p>
        )}
      </div>
    </main>
  );
}
