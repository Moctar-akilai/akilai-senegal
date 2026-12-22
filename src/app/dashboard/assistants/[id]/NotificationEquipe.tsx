"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";

export type NumeroEquipeVue = {
  id: string;
  telephone: string;
  nom: string | null;
  consentementLe: string;
  dernierTestLe: string | null;
  derniereErreur: string | null;
};

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

// Notification WhatsApp de l'équipe à chaque transfert. Les messages partent
// du numéro d'AkilAI avec un modèle approuvé par Meta ; tant qu'il ne l'est
// pas, seule la notification du tableau de bord fonctionne.
export function NotificationEquipe({
  assistantId,
  actifInitial,
  numeros,
  modeleAkilaiApprouve,
}: {
  assistantId: string;
  actifInitial: boolean;
  numeros: NumeroEquipeVue[];
  modeleAkilaiApprouve: boolean;
}) {
  const router = useRouter();
  const [actif, setActif] = useState(actifInitial);
  const [telephone, setTelephone] = useState("");
  const [nom, setNom] = useState("");
  const [accord, setAccord] = useState(false);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: "succes" | "erreur"; texte: string } | null>(null);

  async function executer(cle: string, action: string, payload: Record<string, unknown>, succes: string) {
    setOccupe(cle);
    setMessage(null);
    const r = await ecrireDashboard(action, payload);
    setOccupe(null);
    setMessage(r.ok ? { type: "succes", texte: succes } : { type: "erreur", texte: r.error });
    if (r.ok) router.refresh();
    return r.ok;
  }

  async function basculer(valeur: boolean) {
    setActif(valeur);
    const ok = await executer("bascule", "assistant.setNotificationEquipe", { id: assistantId, actif: valeur }, valeur ? "Notification WhatsApp activée." : "Notification WhatsApp désactivée.");
    if (!ok) setActif(!valeur);
  }

  async function ajouter() {
    const ok = await executer(
      "ajout",
      "equipe.ajouter",
      { automatisationId: assistantId, telephone, nom, consentement: accord },
      "Numéro ajouté."
    );
    if (ok) {
      setTelephone("");
      setNom("");
      setAccord(false);
    }
  }

  return (
    <section id="notification-equipe" className="scroll-mt-20 space-y-4 rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)]">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-encre">Prévenir votre équipe sur WhatsApp</h2>
          <p className="mt-1 text-xs text-texte-secondaire">
            À chaque transfert à votre équipe, AkilAI envoie un message WhatsApp aux numéros ci-dessous, avec un extrait de la
            demande et le lien vers la conversation. La notification du tableau de bord reste envoyée dans tous les cas.
          </p>
        </div>
        <label className="relative inline-flex shrink-0 cursor-pointer items-center">
          <input type="checkbox" className="peer sr-only" checked={actif} disabled={occupe === "bascule"} onChange={(e) => basculer(e.target.checked)} />
          <span className="h-6 w-11 rounded-full bg-bordure transition-colors peer-checked:bg-succes" />
          <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
          <span className="sr-only">Activer la notification WhatsApp</span>
        </label>
      </div>

      {!modeleAkilaiApprouve && (
        <p className="rounded-lg bg-attention-pastel px-3 py-2 text-xs text-attention-pastel-texte">
          Le message de notification d&apos;AkilAI attend l&apos;approbation de Meta. En attendant, seule la notification du tableau de
          bord fonctionne.
        </p>
      )}

      {numeros.length > 0 && (
        <ul className="divide-y divide-bordure rounded-lg border border-bordure">
          {numeros.map((n) => (
            <li key={n.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-sm">
                <p className="font-medium text-encre">
                  {n.nom ? `${n.nom} · ` : ""}
                  {n.telephone}
                </p>
                <p className="text-xs text-texte-secondaire">
                  Accord enregistré le {formatDate(n.consentementLe)}
                  {n.dernierTestLe ? ` · test envoyé le ${formatDate(n.dernierTestLe)}` : ""}
                </p>
                {n.derniereErreur && <p className="text-xs text-erreur">{n.derniereErreur}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  disabled={!!occupe}
                  onClick={() => executer(`test-${n.id}`, "equipe.tester", { id: n.id }, "Message de test envoyé.")}
                  className="rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-encre hover:bg-bordure/60 disabled:opacity-50"
                >
                  {occupe === `test-${n.id}` ? "Envoi…" : "Envoyer un test"}
                </button>
                <button
                  type="button"
                  disabled={!!occupe}
                  onClick={() => executer(`suppr-${n.id}`, "equipe.supprimer", { id: n.id }, "Numéro retiré.")}
                  className="rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-erreur hover:bg-erreur-pastel/50 disabled:opacity-50"
                >
                  Retirer
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {numeros.length < 10 && (
        <div className="space-y-3 rounded-lg bg-brume p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              value={telephone}
              onChange={(e) => setTelephone(e.target.value)}
              inputMode="tel"
              placeholder="+221 77 123 45 67"
              aria-label="Numéro WhatsApp"
              className="rounded-lg border border-bordure bg-white px-3 py-2 text-base outline-none focus:border-bleu sm:text-sm"
            />
            <input
              value={nom}
              onChange={(e) => setNom(e.target.value)}
              maxLength={80}
              placeholder="Nom (facultatif)"
              aria-label="Nom"
              className="rounded-lg border border-bordure bg-white px-3 py-2 text-base outline-none focus:border-bleu sm:text-sm"
            />
          </div>
          <label className="flex items-start gap-2 text-xs text-encre">
            <input type="checkbox" checked={accord} onChange={(e) => setAccord(e.target.checked)} className="mt-0.5" />
            Cette personne a accepté de recevoir ces notifications sur WhatsApp de la part d&apos;AkilAI.
          </label>
          <button
            type="button"
            onClick={ajouter}
            disabled={!telephone.trim() || !accord || !!occupe}
            className="rounded-lg bg-encre px-3 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50"
          >
            {occupe === "ajout" ? "Ajout…" : "Ajouter ce numéro"}
          </button>
        </div>
      )}

      {message && <p className={`text-sm ${message.type === "erreur" ? "text-erreur" : "text-succes"}`}>{message.texte}</p>}
    </section>
  );
}
