"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { STATUT_CONTACT_LABEL, type StatutContact } from "@/lib/crm/statuts";
import { notifier } from "@/components/ui";

const STATUTS: StatutContact[] = ["prospect", "contacte", "client", "inactif"];

export function ContactInfoForm({
  contactId,
  statutInitial,
  notesInitial,
}: {
  contactId: string;
  statutInitial: StatutContact;
  notesInitial: string;
}) {
  const router = useRouter();
  const [statut, setStatut] = useState(statutInitial);
  const [notes, setNotes] = useState(notesInitial);
  const [chargementNotes, setChargementNotes] = useState(false);

  // Écriture via /api/dashboard/write (service_role côté serveur) : le
  // gestionnaire cible vient de getGestionnaireActuel(), jamais du navigateur.
  async function changerStatut(nouveauStatut: StatutContact) {
    setStatut(nouveauStatut);
    const resultat = await ecrireDashboard("contact.updateStatut", {
      id: contactId,
      statut: nouveauStatut,
    });
    notifier.resultat(resultat, "Statut modifié");
    router.refresh();
  }

  async function enregistrerNotes() {
    setChargementNotes(true);
    const resultat = await ecrireDashboard("contact.updateNotes", {
      id: contactId,
      notes: notes.trim() || null,
    });
    notifier.resultat(resultat, "Notes enregistrées");
    setChargementNotes(false);
  }

  return (
    <div className="space-y-4">
      <div>
        <label className="mb-1 block text-sm font-medium text-encre">Statut</label>
        <select
          value={statut}
          onChange={(e) => changerStatut(e.target.value as StatutContact)}
          className="w-full max-w-xs rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-bleu"
        >
          {STATUTS.map((s) => (
            <option key={s} value={s}>
              {STATUT_CONTACT_LABEL[s]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium text-encre">Notes</label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={5}
          placeholder="Notes internes sur ce contact…"
          className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-bleu"
        />
        <div className="mt-2 flex items-center gap-3">
          <button
            type="button"
            disabled={chargementNotes}
            onClick={enregistrerNotes}
            className="rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50"
          >
            {chargementNotes ? "Enregistrement..." : "Enregistrer"}
          </button>
        </div>
      </div>
    </div>
  );
}
