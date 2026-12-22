"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle, User } from "lucide-react";
import { Bouton, BoutonLien, Carte, CLASSES_CHAMP, EnTeteCarte, ListeDeroulante } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { STATUTS_DEMANDE, type StatutDemande, type ValeurDemande } from "@/lib/demandes/demandes-commun";
import { PastilleStatut } from "../ListeDemandes";

const LIBELLES_CANAL: Record<string, string> = { whatsapp: "WhatsApp", messenger: "Messenger", instagram: "Instagram" };

export function FicheDemande({
  demande,
  photos,
  fuseau,
}: {
  demande: {
    id: string;
    reference: string;
    statut: StatutDemande;
    resume: string | null;
    canal: string | null;
    valeurs: ValeurDemande[];
    notes: string | null;
    created_at: string;
    conversation_id: string | null;
    contact_id: string | null;
    contact: { nom: string | null; telephone: string | null; email: string | null } | null;
    assistant: string | null;
  };
  photos: { id: string; url: string | null; description: string | null }[];
  fuseau: string;
}) {
  const router = useRouter();
  const [statut, setStatut] = useState<StatutDemande>(demande.statut);
  const [notes, setNotes] = useState(demande.notes ?? "");
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<{ type: "erreur" | "succes"; texte: string } | null>(null);
  const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: fuseau }).format(new Date(demande.created_at));

  async function enregistrer(maj: { statut?: StatutDemande; notes?: string }) {
    setEnvoi(true);
    setMessage(null);
    const r = await ecrireDashboard("demande.modifier", { id: demande.id, ...maj });
    setEnvoi(false);
    setMessage(r.ok ? { type: "succes", texte: "Enregistré." } : { type: "erreur", texte: r.error });
    if (r.ok) router.refresh();
  }

  const valeurs = demande.valeurs.filter((v) => v.type !== "photo");

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-semibold text-encre">Demande #{demande.reference}</h1>
            <PastilleStatut statut={statut} />
          </div>
          <p className="mt-1 text-sm text-texte-secondaire">
            {date} · {LIBELLES_CANAL[demande.canal ?? ""] ?? "Canal inconnu"}
            {demande.assistant ? ` · recueillie par ${demande.assistant}` : ""}
          </p>
        </div>
        <div className="w-full sm:w-52">
          <ListeDeroulante
            label="Statut"
            value={statut}
            disabled={envoi}
            onChange={(e) => {
              const s = e.target.value as StatutDemande;
              setStatut(s);
              enregistrer({ statut: s });
            }}
          >
            {STATUTS_DEMANDE.map((s) => (
              <option key={s.code} value={s.code}>
                {s.libelle}
              </option>
            ))}
          </ListeDeroulante>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_18rem]">
        <div className="space-y-5">
          <Carte>
            <EnTeteCarte titre="Informations recueillies" description={demande.resume ?? undefined} />
            <dl className="divide-y divide-bordure">
              {valeurs.map((v) => (
                <div key={v.cle} className="grid gap-1 py-2.5 sm:grid-cols-[12rem_1fr] sm:gap-4">
                  <dt className="text-sm text-texte-secondaire">{v.libelle}</dt>
                  <dd className="text-sm whitespace-pre-wrap text-encre">{v.valeur}</dd>
                </div>
              ))}
              {valeurs.length === 0 && <p className="py-2 text-sm text-texte-secondaire">Aucune information.</p>}
            </dl>
          </Carte>

          {photos.length > 0 && (
            <Carte>
              <EnTeteCarte titre={`Photos du contact (${photos.length})`} />
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {photos.map((p) => (
                  <li key={p.id} className="space-y-1">
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-lg bg-brume">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.url} alt={p.description ?? "Photo envoyée par le contact"} className="h-full w-full object-cover" />
                      </a>
                    ) : (
                      <div className="flex aspect-square items-center justify-center rounded-lg bg-brume text-xs text-texte-secondaire">Indisponible</div>
                    )}
                    {p.description && <p className="text-xs text-texte-secondaire">{p.description}</p>}
                  </li>
                ))}
              </ul>
            </Carte>
          )}

          <Carte>
            <EnTeteCarte titre="Notes de l'équipe" description="Visibles seulement par votre équipe." />
            <label htmlFor="notes-demande" className="sr-only">
              Notes
            </label>
            <textarea id="notes-demande" rows={4} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${CLASSES_CHAMP} py-2`} placeholder="Devis envoyé le…, rappel prévu…" />
            <div className="mt-3 flex items-center gap-3">
              <Bouton variante="secondaire" onClick={() => enregistrer({ notes })} disabled={envoi}>
                Enregistrer les notes
              </Bouton>
              {message && <p className={`text-sm ${message.type === "erreur" ? "text-erreur-pastel-texte" : "text-succes-pastel-texte"}`}>{message.texte}</p>}
            </div>
          </Carte>
        </div>

        <Carte className="h-fit">
          <EnTeteCarte titre="Contact" />
          <div className="space-y-1 text-sm">
            <p className="font-medium text-encre">{demande.contact?.nom || "Sans nom"}</p>
            {demande.contact?.telephone && <p className="text-texte-secondaire">{demande.contact.telephone}</p>}
            {demande.contact?.email && <p className="break-all text-texte-secondaire">{demande.contact.email}</p>}
          </div>
          <div className="mt-4 flex flex-col gap-2">
            {demande.conversation_id && (
              <BoutonLien href={`/dashboard/messages?c=${demande.conversation_id}`} icone={<MessageCircle className="h-4 w-4" />}>
                Ouvrir la conversation
              </BoutonLien>
            )}
            {demande.contact_id && (
              <BoutonLien variante="secondaire" href={`/dashboard/crm/${demande.contact_id}`} icone={<User className="h-4 w-4" />}>
                Fiche du contact
              </BoutonLien>
            )}
          </div>
        </Carte>
      </div>
    </div>
  );
}
