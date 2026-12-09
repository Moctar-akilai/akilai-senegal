"use client";

import Link from "next/link";
import { useState } from "react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";

type ParametresAssistant = {
  nom: string;
  langue: string;
  prompt: string;
  ton: "professionnel" | "amical" | "decontracte";
  numeroWhatsapp: string | null;
  outil_faq_actif: boolean;
  outil_prise_rdv_actif: boolean;
  outil_transfert_humain_actif: boolean;
  outil_infos_pratiques_actif: boolean;
  sujets_sensibles: string[];
  delai_reprise_ia_minutes: number;
};

const DELAI_MAX_HEURES = 168;

// Phrase qui explique le passage de main au commerçant, selon ses réglages.
function explicationPassageDeMain(delaiMinutes: number) {
  const reprise =
    delaiMinutes === 0
      ? "Il ne reprend pas seul : rouvrez-la ou cliquez sur « Reprendre » dans la boîte de réception."
      : `Il reprend seul ${formatDelai(delaiMinutes)} après le dernier message de votre équipe, ou dès que vous marquez la conversation comme résolue.`;
  return `Quand vous répondez à un client (depuis l'app WhatsApp Business ou la boîte de réception), ou quand l'assistant transfère la conversation à votre équipe, l'assistant se met en pause sur cette conversation. ${reprise}`;
}

function formatDelai(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

const OUTILS_ACTIFS: {
  cle: keyof Pick<
    ParametresAssistant,
    "outil_faq_actif" | "outil_prise_rdv_actif" | "outil_transfert_humain_actif" | "outil_infos_pratiques_actif"
  >;
  label: string;
}[] = [
  { cle: "outil_faq_actif", label: "Questions fréquentes (FAQ)" },
  { cle: "outil_prise_rdv_actif", label: "Prise de rendez-vous" },
  { cle: "outil_transfert_humain_actif", label: "Transfert vers un humain" },
  { cle: "outil_infos_pratiques_actif", label: "Infos pratiques (horaires, localisation…)" },
];

const OUTILS_A_VENIR = ["Calendly", "CRM AkilAI"];

export function AssistantConfigForm({
  assistantId,
  googleCalendarConnecte,
  parametresInitiaux,
}: {
  assistantId: string;
  googleCalendarConnecte: boolean;
  parametresInitiaux: ParametresAssistant;
}) {
  const [parametres, setParametres] = useState(parametresInitiaux);
  const [message, setMessage] = useState<{ type: "succes" | "erreur"; texte: string } | null>(null);
  const [chargement, setChargement] = useState(false);
  const [nouveauSujet, setNouveauSujet] = useState("");
  const [delaiHeures, setDelaiHeures] = useState(String(parametresInitiaux.delai_reprise_ia_minutes / 60));

  function ajouterSujet() {
    const sujet = nouveauSujet.trim().replace(/\s+/g, " ").slice(0, 80);
    setNouveauSujet("");
    if (!sujet || parametres.sujets_sensibles.length >= 20) return;
    if (parametres.sujets_sensibles.some((s) => s.toLowerCase() === sujet.toLowerCase())) return;
    set("sujets_sensibles", [...parametres.sujets_sensibles, sujet]);
  }

  function changerDelai(valeur: string) {
    setDelaiHeures(valeur);
    const heures = Number(valeur.replace(",", "."));
    if (valeur.trim() !== "" && Number.isFinite(heures) && heures >= 0 && heures <= DELAI_MAX_HEURES) {
      set("delai_reprise_ia_minutes", Math.round(heures * 60));
    }
  }

  function set<K extends keyof ParametresAssistant>(cle: K, valeur: ParametresAssistant[K]) {
    setParametres((p) => ({ ...p, [cle]: valeur }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const heures = Number(delaiHeures.replace(",", "."));
    if (delaiHeures.trim() === "" || !Number.isFinite(heures) || heures < 0 || heures > DELAI_MAX_HEURES) {
      setMessage({ type: "erreur", texte: `Délai de reprise : entre 0 et ${DELAI_MAX_HEURES} heures (0 = jamais).` });
      return;
    }
    setChargement(true);
    setMessage(null);

    // Écriture via /api/dashboard/write (service_role côté serveur) : le
    // gestionnaire cible vient de getGestionnaireActuel(), jamais du navigateur.
    const resultat = await ecrireDashboard("assistant.updateConfig", {
      id: assistantId,
      ...parametres,
    });

    setMessage(
      !resultat.ok
        ? { type: "erreur", texte: resultat.error }
        : { type: "succes", texte: "Configuration mise à jour." }
    );
    setChargement(false);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div>
        <label className="mb-1 block text-sm font-medium text-encre">Nom de l&apos;assistant</label>
        <input
          required
          value={parametres.nom}
          onChange={(e) => set("nom", e.target.value)}
          className="w-full max-w-sm rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
        />
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Langue</label>
          <select
            value={parametres.langue}
            onChange={(e) => set("langue", e.target.value)}
            className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
          >
            <option value="Français">Français</option>
            <option value="Anglais">Anglais</option>
            <option value="Wolof">Wolof</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Ton</label>
          <select
            value={parametres.ton}
            onChange={(e) => set("ton", e.target.value as ParametresAssistant["ton"])}
            className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
          >
            <option value="professionnel">Professionnel</option>
            <option value="amical">Amical</option>
            <option value="decontracte">Décontracté</option>
          </select>
        </div>
      </div>

      <div>
        <p className="mb-1 block text-sm font-medium text-encre">Numéro WhatsApp</p>
        <p className="text-sm text-encre">
          {parametres.numeroWhatsapp ? parametres.numeroWhatsapp.replace(/^whatsapp:/, "") : "Aucun numéro relié"}
        </p>
        <p className="mt-1 text-xs text-texte-secondaire">
          Le numéro se connecte et se relie à un assistant dans{" "}
          <Link href="/dashboard/parametres#whatsapp" className="underline">
            Paramètres → WhatsApp
          </Link>
          .
        </p>
      </div>

      <div>
        <label className="mb-1 block text-sm font-medium text-encre">Prompt système</label>
        <textarea
          value={parametres.prompt}
          onChange={(e) => set("prompt", e.target.value)}
          rows={6}
          placeholder="Décris ton activité, ce que l'assistant doit savoir répondre, tes horaires, tes produits/services…"
          className="w-full rounded-lg border border-bordure px-3 py-2 text-sm outline-none focus:border-argile-forte"
        />
        <p className="mt-1 text-xs text-texte-secondaire">
          Ce texte est entièrement libre — il guide toutes les réponses de l&apos;assistant.
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-encre">Outils actifs</p>
        {OUTILS_ACTIFS.map((outil) => (
          <label key={outil.cle} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={parametres[outil.cle]}
              onChange={(e) => set(outil.cle, e.target.checked)}
              className="h-4 w-4 accent-argile-forte"
            />
            <span className="text-sm text-encre">{outil.label}</span>
          </label>
        ))}

        <label className={`flex items-center gap-2 ${googleCalendarConnecte ? "" : "opacity-60"}`}>
          <input
            type="checkbox"
            checked={googleCalendarConnecte}
            disabled
            className="h-4 w-4 accent-argile-forte"
          />
          <span className={`text-sm ${googleCalendarConnecte ? "text-encre" : "text-texte-secondaire"}`}>
            Gestion de rendez-vous (Google Calendar)
          </span>
          {!googleCalendarConnecte && (
            <span className="rounded-full bg-attention-pastel px-2 py-0.5 text-xs font-medium text-attention-pastel-texte">
              Connectez Google Calendar dans Intégrations pour activer
            </span>
          )}
        </label>

        {OUTILS_A_VENIR.map((nom) => (
          <label key={nom} className="flex items-center gap-2 opacity-60">
            <input type="checkbox" disabled className="h-4 w-4 accent-argile-forte" />
            <span className="text-sm text-texte-secondaire">{nom}</span>
            <span className="rounded-full bg-attention-pastel px-2 py-0.5 text-xs font-medium text-attention-pastel-texte">
              Bientôt disponible
            </span>
          </label>
        ))}
      </div>

      <fieldset className="space-y-4 rounded-lg border border-bordure bg-carte p-4">
        <legend className="px-1 text-sm font-medium text-encre">Passage à votre équipe</legend>
        <p className="text-sm text-texte-secondaire">{explicationPassageDeMain(parametres.delai_reprise_ia_minutes)}</p>

        <div>
          <label htmlFor="nouveau-sujet" className="mb-1 block text-sm font-medium text-encre">
            Sujets sensibles
          </label>
          <p className="mb-2 text-xs text-texte-secondaire">
            Sur ces sujets, l&apos;assistant ne répond pas lui-même : il transfère la conversation à votre équipe. 20 sujets au plus.
          </p>
          {!parametres.outil_transfert_humain_actif && (
            <p className="mb-2 rounded-lg bg-attention-pastel px-3 py-2 text-xs text-attention-pastel-texte">
              Activez l&apos;outil « Transfert vers un humain » ci-dessus pour que ces sujets soient transférés.
            </p>
          )}
          <div className="mb-2 flex flex-wrap gap-1.5">
            {parametres.sujets_sensibles.length === 0 && <span className="text-xs text-texte-secondaire">Aucun sujet pour l&apos;instant.</span>}
            {parametres.sujets_sensibles.map((sujet) => (
              <span key={sujet} className="inline-flex items-center gap-1 rounded-full border border-bordure bg-sable py-1 pl-2.5 pr-1 text-xs text-encre">
                {sujet}
                <button
                  type="button"
                  onClick={() => set("sujets_sensibles", parametres.sujets_sensibles.filter((s) => s !== sujet))}
                  className="rounded-full px-1 text-texte-secondaire hover:bg-bordure hover:text-encre"
                  aria-label={`Retirer le sujet ${sujet}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          {parametres.sujets_sensibles.length < 20 && (
            <div className="flex gap-2">
              <input
                id="nouveau-sujet"
                value={nouveauSujet}
                onChange={(e) => setNouveauSujet(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    ajouterSujet();
                  }
                }}
                maxLength={80}
                placeholder="Ex. : remboursement, réclamation, prix de gros"
                className="min-w-0 flex-1 rounded-lg border border-bordure px-3 py-2 text-base outline-none focus:border-argile-forte sm:text-sm"
              />
              <button
                type="button"
                onClick={ajouterSujet}
                disabled={!nouveauSujet.trim()}
                className="rounded-lg border border-bordure px-3 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-40"
              >
                Ajouter
              </button>
            </div>
          )}
        </div>

        <div>
          <label htmlFor="delai-reprise" className="mb-1 block text-sm font-medium text-encre">
            Reprise automatique de l&apos;assistant
          </label>
          <div className="flex items-center gap-2">
            <input
              id="delai-reprise"
              type="number"
              inputMode="decimal"
              min={0}
              max={DELAI_MAX_HEURES}
              step={0.5}
              value={delaiHeures}
              onChange={(e) => changerDelai(e.target.value)}
              className="w-24 rounded-lg border border-bordure px-3 py-2 text-base outline-none focus:border-argile-forte sm:text-sm"
            />
            <span className="text-sm text-encre">heures</span>
          </div>
          <p className="mt-1 text-xs text-texte-secondaire">0 = l&apos;assistant ne reprend jamais seul. 2 heures par défaut.</p>
        </div>
      </fieldset>

      {message && (
        <p className={`text-sm ${message.type === "erreur" ? "text-erreur" : "text-succes"}`}>{message.texte}</p>
      )}

      <button
        type="submit"
        disabled={chargement}
        className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-50"
      >
        {chargement ? "Enregistrement..." : "Enregistrer"}
      </button>
    </form>
  );
}
