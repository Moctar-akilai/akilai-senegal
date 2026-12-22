"use client";

import { useState } from "react";
import { Bike, Copy, ExternalLink, TriangleAlert } from "lucide-react";
import { Bouton, Pastille } from "@/components/ui";
import { formaterPrix } from "@/lib/restaurant/menu-commun";
import { texteCourse, type Commande } from "@/lib/restaurant/commandes-commun";
import { LIBELLES_STATUT_UBER, STATUTS_ANNULABLES, STATUTS_EN_COURS, type StatutCourse } from "@/lib/restaurant/uber/uber-commun";

// Course Uber Direct sur la carte d'une commande (migration 048) : statut,
// livreur, heures estimées, lien de suivi, annulation ; en cas d'échec ou
// d'annulation par Uber, mode manuel (infos de la course à copier, nouvelle
// course Uber) : la commande n'est jamais perdue.

const heure = (iso: string, fuseau: string) => new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: fuseau }).format(new Date(iso));

const TONS: Partial<Record<StatutCourse, "succes" | "attention" | "erreur" | "info" | "neutre">> = {
  pending: "info",
  pickup: "info",
  pickup_complete: "info",
  dropoff: "info",
  delivered: "succes",
  erreur: "attention",
  echec: "erreur",
  canceled: "neutre",
  returned: "erreur",
};

export function BlocUber({
  c,
  fuseau,
  etablissement,
  occupe,
  onCreer,
  onAnnuler,
  onCourseManuelle,
}: {
  c: Commande;
  fuseau: string;
  etablissement: { nom: string; adresse: string | null };
  occupe: boolean;
  onCreer: () => void;
  onAnnuler: () => void;
  onCourseManuelle: () => void;
}) {
  const [confirmer, setConfirmer] = useState(false);
  const [copie, setCopie] = useState(false);
  const statut = c.uber_statut;
  const active = ["acceptee", "en_preparation", "prete", "en_livraison"].includes(c.statut);
  const manuel = statut === "echec" || statut === "returned" || (statut === "canceled" && active);
  const enCours = !!statut && STATUTS_EN_COURS.includes(statut);
  if (!statut && !active) return null;

  return (
    <div className="mt-3 space-y-2 rounded-lg bg-brume p-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1 font-medium text-encre">
          <Bike className="h-3.5 w-3.5" aria-hidden="true" />
          Uber Direct
        </span>
        <span className="flex flex-wrap items-center gap-1">
          {c.uber_mode_test && <Pastille ton="attention">Test</Pastille>}
          <Pastille ton={statut ? (TONS[statut] ?? "neutre") : "neutre"}>{statut ? LIBELLES_STATUT_UBER[statut] : "Course à commander"}</Pastille>
        </span>
      </div>

      {(!statut || statut === "a_creer") && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-texte-secondaire">
            {c.uber_creation_prevue_le ? `Course commandée automatiquement vers ${heure(c.uber_creation_prevue_le, fuseau)}.` : "Course commandée automatiquement quand la commande sera prête."}
          </span>
          {active && (
            <Bouton taille="petit" variante="secondaire" disabled={occupe} onClick={onCreer}>
              Commander maintenant
            </Bouton>
          )}
        </div>
      )}
      {statut === "creation" && <p className="text-texte-secondaire">Envoi de la course à Uber…</p>}
      {statut === "erreur" && c.uber_erreur && <p className="text-attention-pastel-texte">{c.uber_erreur}</p>}

      {(enCours || statut === "delivered") && (
        <dl className="grid gap-1">
          {c.uber_livreur && (c.uber_livreur.nom || c.uber_livreur.vehicule) && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Livreur :</dt>
              <dd className="text-encre">{[c.uber_livreur.nom, c.uber_livreur.vehicule].filter(Boolean).join(" · ")}</dd>
            </div>
          )}
          {c.uber_retrait_eta && (statut === "pending" || statut === "pickup") && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Au restaurant vers</dt>
              <dd className="font-semibold tabular-nums text-encre">{heure(c.uber_retrait_eta, fuseau)}</dd>
            </div>
          )}
          {c.uber_livraison_eta && statut !== "delivered" && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Chez le client vers</dt>
              <dd className="font-semibold tabular-nums text-encre">{heure(c.uber_livraison_eta, fuseau)}</dd>
            </div>
          )}
          {c.uber_frais != null && c.uber_devise && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Facturé par Uber :</dt>
              <dd className="tabular-nums text-encre">{formaterPrix(c.uber_frais, c.uber_devise === "XOF" ? "XOF" : "EUR")}</dd>
            </div>
          )}
        </dl>
      )}

      {(enCours || statut === "delivered") && c.uber_tracking_url && (
        <a href={c.uber_tracking_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-bleu-texte hover:underline">
          Suivi de la livraison <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      )}

      {statut && STATUTS_ANNULABLES.includes(statut) && active && (
        <div className="flex flex-wrap items-center gap-2">
          {confirmer ? (
            <>
              <span className="text-encre">Annuler la course Uber ? La commande reste à livrer.</span>
              <Bouton taille="petit" variante="danger" disabled={occupe} onClick={() => { setConfirmer(false); onAnnuler(); }}>
                Oui, annuler
              </Bouton>
              <Bouton taille="petit" variante="discret" onClick={() => setConfirmer(false)}>
                Non
              </Bouton>
            </>
          ) : (
            <Bouton taille="petit" variante="discret" disabled={occupe} onClick={() => setConfirmer(true)}>
              Annuler la course
            </Bouton>
          )}
        </div>
      )}

      {manuel && active && (
        <div className="space-y-2 rounded-lg border border-attention bg-attention-pastel p-2 text-attention-pastel-texte" role="alert">
          <p className="flex items-start gap-1">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {(c.uber_erreur ?? (statut === "canceled" ? "Course Uber annulée." : "La course Uber n'a pas abouti.")).replace(/[.\s]+$/, "")}. Livraison à organiser : livrez vous-même, commandez une course ailleurs ou réessayez Uber.
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Bouton taille="petit" disabled={occupe} onClick={onCreer}>
              Recommander une course Uber
            </Bouton>
            <Bouton
              taille="petit"
              variante="secondaire"
              icone={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={async () => {
                await navigator.clipboard.writeText(texteCourse(c, etablissement)).catch(() => undefined);
                setCopie(true);
                setTimeout(() => setCopie(false), 2000);
              }}
            >
              {copie ? "Copié" : "Copier les infos"}
            </Bouton>
            <Bouton taille="petit" variante="secondaire" disabled={occupe} onClick={onCourseManuelle}>
              Course commandée ailleurs
            </Bouton>
          </div>
        </div>
      )}
    </div>
  );
}
