import Link from "next/link";
import { notFound } from "next/navigation";
import { createServiceClient } from "@/lib/supabase/service";
import { getGestionnaireActuel } from "@/lib/auth/gestionnaire-actuel";

function formatHeure(date: string) {
  return new Date(date).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const LIBELLES_AUTEUR: Record<string, string> = {
  ia: "Assistant",
  humain: "Équipe",
  systeme: "Message automatique",
};

const LIBELLES_PAUSE: Record<string, string> = {
  echo_humain: "L'assistant est en pause : vous avez répondu depuis WhatsApp Business.",
  transfert_outil: "L'assistant a transféré cette conversation à l'équipe et s'est mis en pause.",
  manuel: "L'assistant a été mis en pause sur cette conversation.",
};

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ contactId: string }>;
}) {
  const { contactId } = await params;
  // Client service_role : la session est vérifiée par getGestionnaireActuel()
  // et chaque requête filtre explicitement par gestionnaire_id.
  // (y compris createSignedUrl() sur le bucket « factures »)
  const supabase = createServiceClient();
  const user = await getGestionnaireActuel();

  const { data: contact } = await supabase
    .from("contacts")
    .select("id, nom, telephone")
    .eq("id", contactId)
    .eq("gestionnaire_id", user.id)
    .maybeSingle();

  if (!contact) notFound();

  // Messages de toutes les conversations du contact (tous canaux et numéros).
  const [{ data: messages }, { data: conversations }] = await Promise.all([
    supabase
      .from("messages")
      .select("id, direction, auteur, type, contenu, media_url, transcription, created_at")
      .eq("contact_id", contactId)
      .eq("gestionnaire_id", user.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("conversations")
      .select("id, ia_active, ia_pause_raison, ia_reprise_prevue_le")
      .eq("contact_id", contactId)
      .eq("gestionnaire_id", user.id),
  ]);
  const pause = (conversations ?? []).find((c) => !c.ia_active);

  const messagesAvecAudio = await Promise.all(
    (messages ?? []).map(async (message) => {
      if (message.type === "audio" && message.media_url) {
        const { data } = await supabase.storage
          .from("audios-whatsapp")
          .createSignedUrl(message.media_url, 3600);
        return { ...message, audioSignedUrl: data?.signedUrl ?? null };
      }
      return { ...message, audioSignedUrl: null };
    })
  );

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <Link href="/dashboard/messages" className="text-sm text-texte-secondaire hover:text-encre">
          ← Messages
        </Link>
      </div>

      <div className="mb-4">
        <h1 className="font-display text-2xl font-semibold text-encre">{contact.nom || contact.telephone}</h1>
        {contact.nom && <p className="text-sm text-texte-secondaire">{contact.telephone}</p>}
      </div>

      {pause && (
        <p className="mb-4 rounded-lg border border-bordure bg-carte px-4 py-3 text-sm text-encre">
          {LIBELLES_PAUSE[pause.ia_pause_raison ?? ""] ?? "L'assistant est en pause sur cette conversation."}
          {pause.ia_reprise_prevue_le
            ? ` Il reprendra seul le ${formatHeure(pause.ia_reprise_prevue_le)} si personne ne répond d'ici là.`
            : " Il ne reprendra pas seul."}
        </p>
      )}

      <div className="flex flex-col gap-3 rounded-lg border border-bordure bg-carte shadow-[var(--shadow-carte)] p-4">
        {(!messagesAvecAudio || messagesAvecAudio.length === 0) && (
          <p className="py-8 text-center text-sm text-texte-secondaire">Aucun message pour l&apos;instant.</p>
        )}

        {messagesAvecAudio.map((message) => {
          const estEntrant = message.direction === "entrant";
          return (
            <div
              key={message.id}
              className={`flex flex-col ${estEntrant ? "items-start" : "items-end"}`}
            >
              <div
                className={`max-w-[75%] rounded-2xl px-4 py-2 text-sm ${
                  estEntrant
                    ? "bg-bordure text-encre"
                    : "bg-argile-forte text-white"
                }`}
              >
                {message.type === "audio" && message.audioSignedUrl ? (
                  <div className="space-y-1">
                    <audio controls src={message.audioSignedUrl} className="max-w-full" />
                    {message.contenu && <p className="text-xs opacity-80">{message.contenu}</p>}
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap">{message.contenu}</p>
                )}
              </div>
              <span className="mt-1 text-xs text-texte-secondaire">
                {!estEntrant && LIBELLES_AUTEUR[message.auteur] ? `${LIBELLES_AUTEUR[message.auteur]} · ` : ""}
                {formatHeure(message.created_at)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
