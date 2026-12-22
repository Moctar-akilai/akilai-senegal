import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";
import { lireFuseau } from "@/lib/campagnes/campagnes";
import type { StatutDemande, ValeurDemande } from "@/lib/demandes/demandes-commun";
import { FicheDemande } from "./FicheDemande";

// Fiche d'une demande : champs recueillis, photos du contact (URL signées
// 1 h, bucket privé medias-messages), lien vers la conversation, notes.
export default async function DemandePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await getGestionnaireActuel();
  const supabase = createServiceClient();
  const { data } = await supabase
    .from("demandes")
    .select("id, reference, statut, resume, canal, valeurs, notes, created_at, traitee_le, conversation_id, contact_id, contacts(nom, telephone, email), automatisations(nom)")
    .eq("id", id)
    .eq("gestionnaire_id", user.id)
    .maybeSingle();
  if (!data) notFound();
  const [{ data: photos }, fuseau] = await Promise.all([
    supabase.from("demandes_photos").select("id, chemin, description_ia").eq("demande_id", id).eq("gestionnaire_id", user.id).order("created_at"),
    lireFuseau(supabase, user.id),
  ]);
  const lignesPhotos = (photos ?? []) as { id: string; chemin: string; description_ia: string | null }[];
  const signees = lignesPhotos.length ? (await supabase.storage.from("medias-messages").createSignedUrls(lignesPhotos.map((p) => p.chemin), 3600)).data ?? [] : [];
  type Brut = {
    id: string;
    reference: string;
    statut: StatutDemande;
    resume: string | null;
    canal: string | null;
    valeurs: ValeurDemande[];
    notes: string | null;
    created_at: string;
    traitee_le: string | null;
    conversation_id: string | null;
    contact_id: string | null;
    contacts: { nom: string | null; telephone: string | null; email: string | null } | null;
    automatisations: { nom: string } | null;
  };
  const d = data as unknown as Brut;

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/dashboard/demandes" className="mb-4 inline-flex items-center gap-1.5 text-sm text-texte-secondaire hover:text-encre">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Demandes
      </Link>
      <FicheDemande
        demande={{
          id: d.id,
          reference: d.reference,
          statut: d.statut,
          resume: d.resume,
          canal: d.canal,
          valeurs: d.valeurs,
          notes: d.notes,
          created_at: d.created_at,
          conversation_id: d.conversation_id,
          contact_id: d.contact_id,
          contact: d.contacts,
          assistant: d.automatisations?.nom ?? null,
        }}
        photos={lignesPhotos.map((p, i) => ({ id: p.id, url: signees[i]?.signedUrl ?? null, description: p.description_ia }))}
        fuseau={fuseau}
      />
    </div>
  );
}
