import { redirect } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";

// Ancienne adresse d'une conversation (par contact), encore utilisée par les
// notifications de transfert : ouvre la conversation la plus récente du
// contact dans la boîte de réception.
export default async function AncienneConversationPage({ params }: { params: Promise<{ contactId: string }> }) {
  const { contactId } = await params;
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const { data } = await supabase
    .from("conversations")
    .select("id")
    .eq("contact_id", contactId)
    .eq("gestionnaire_id", user.id)
    .order("dernier_message_le", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  redirect(data ? `/dashboard/messages?c=${data.id}` : "/dashboard/messages");
}
