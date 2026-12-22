"use client";

import { useState } from "react";
import { Bike, Copy, ExternalLink, TriangleAlert } from "lucide-react";
import { Bouton, Pastille } from "@/components/ui";
import { formaterPrix } from "@/lib/restaurant/menu-commun";
import { texteCourse, type Commande } from "@/lib/restaurant/commandes-commun";
import { ecartBascule, estPrestataire, libelleStatutLivraison, NOMS_COURTS, NOMS_PRESTATAIRES, STATUTS_ANNULABLES, STATUTS_EN_COURS, type Prestataire, type StatutLivraison } from "@/lib/restaurant/livraison/livraison-commun";

// Course chez un prestataire de livraison (Uber Direct, Stuart ; migration
// 049) sur la carte d'une commande : statut, livreur, heures estimées, lien
// de suivi, annulation, bascule vers l'autre prestataire (écart à la charge
// du restaurant) ; en cas d'échec ou d'annulation, mode manuel (infos de la
// course à copier, nouvelle course) : la commande n'est jamais perdue.

const heure = (iso: string, fuseau: string) => new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: fuseau }).format(new Date(iso));

const TONS: Partial<Record<StatutLivraison, "succes" | "attention" | "erreur" | "info" | "neutre">> = {
  recherche: "info",
  vers_restaurant: "info",
  recuperee: "info",
  vers_client: "info",
  livree: "succes",
  erreur: "attention",
  echec: "erreur",
  annulee: "neutre",
  retournee: "erreur",
};

export function BlocLivraison({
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
  etablissement: { nom: string; adresse: string | null; expedition: string };
  occupe: boolean;
  onCreer: () => void;
  onAnnuler: () => void;
  onCourseManuelle: () => void;
}) {
  const [confirmer, setConfirmer] = useState(false);
  const [copie, setCopie] = useState(false);
  const statut = c.livraison_statut;
  const p: Prestataire = estPrestataire(c.livraison_prestataire) ? c.livraison_prestataire : estPrestataire(etablissement.expedition) ? etablissement.expedition : "uber_direct";
  const nom = NOMS_COURTS[p];
  const active = ["acceptee", "en_preparation", "prete", "en_livraison"].includes(c.statut);
  const manuel = statut === "echec" || statut === "retournee" || (statut === "annulee" && active);
  const ecart = ecartBascule(c);
  const devise = c.livraison_devise === "XOF" ? "XOF" : "EUR";
  const enCours = !!statut && STATUTS_EN_COURS.includes(statut);
  if (!statut && !active) return null;

  return (
    <div className="mt-3 space-y-2 rounded-lg bg-brume p-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1 font-medium text-encre">
          <Bike className="h-3.5 w-3.5" aria-hidden="true" />
          {NOMS_PRESTATAIRES[p]}
        </span>
        <span className="flex flex-wrap items-center gap-1">
          {c.livraison_mode_test && <Pastille ton="attention">Test</Pastille>}
          <Pastille ton={statut ? (TONS[statut] ?? "neutre") : "neutre"}>{statut ? libelleStatutLivraison(statut, p) : "Course à commander"}</Pastille>
        </span>
      </div>

      {c.livraison_bascule_de && (
        <p className="text-texte-secondaire">
          Course passée de {NOMS_PRESTATAIRES[c.livraison_bascule_de]} à {NOMS_PRESTATAIRES[p]}
          {c.livraison_bascule_le ? ` à ${heure(c.livraison_bascule_le, fuseau)}` : ""}. Le client n&apos;est pas refacturé.
          {ecart != null && ecart > 0 && (
            <>
              {" "}
              <span className="font-semibold text-attention-pastel-texte">Écart à votre charge : {formaterPrix(ecart, devise)}</span>
            </>
          )}
        </p>
      )}

      {c.livraison_devis_compares && c.livraison_devis_compares.length > 1 && (
        <p className="text-texte-secondaire">
          Devis comparés :{" "}
          {c.livraison_devis_compares.map((d, i) => (
            <span key={d.prestataire}>
              {i > 0 && " · "}
              <span className={d.prestataire === (c.livraison_bascule_de ?? p) ? "font-semibold text-encre" : undefined}>
                {NOMS_COURTS[d.prestataire]} {d.tarif != null ? formaterPrix(d.tarif, d.devise === "XOF" ? "XOF" : "EUR") : "indisponible"}
              </span>
            </span>
          ))}
          {" "}(le moins cher retenu, frais facturés au client sur cette base).
        </p>
      )}

      {(!statut || statut === "a_creer") && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-texte-secondaire">
            {c.livraison_creation_prevue_le ? `Course commandée automatiquement vers ${heure(c.livraison_creation_prevue_le, fuseau)}.` : "Course commandée automatiquement quand la commande sera prête."}
          </span>
          {active && (
            <Bouton taille="petit" variante="secondaire" disabled={occupe} onClick={onCreer}>
              Commander maintenant
            </Bouton>
          )}
        </div>
      )}
      {statut === "creation" && <p className="text-texte-secondaire">Envoi de la course à {nom}…</p>}
      {statut === "erreur" && c.livraison_erreur && <p className="text-attention-pastel-texte">{c.livraison_erreur}</p>}

      {(enCours || statut === "livree") && (
        <dl className="grid gap-1">
          {c.livraison_livreur && (c.livraison_livreur.nom || c.livraison_livreur.vehicule) && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Livreur :</dt>
              <dd className="text-encre">{[c.livraison_livreur.nom, c.livraison_livreur.vehicule].filter(Boolean).join(" · ")}</dd>
            </div>
          )}
          {c.livraison_retrait_eta && (statut === "recherche" || statut === "vers_restaurant") && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Au restaurant vers</dt>
              <dd className="font-semibold tabular-nums text-encre">{heure(c.livraison_retrait_eta, fuseau)}</dd>
            </div>
          )}
          {c.livraison_arrivee_eta && statut !== "livree" && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Chez le client vers</dt>
              <dd className="font-semibold tabular-nums text-encre">{heure(c.livraison_arrivee_eta, fuseau)}</dd>
            </div>
          )}
          {c.livraison_frais != null && c.livraison_devise && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Facturé par {nom} :</dt>
              <dd className="tabular-nums text-encre">{formaterPrix(c.livraison_frais, devise)}</dd>
            </div>
          )}
        </dl>
      )}

      {(enCours || statut === "livree") && c.livraison_suivi_url && (
        <a href={c.livraison_suivi_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-bleu-texte hover:underline">
          Suivi de la livraison <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      )}

      {statut && STATUTS_ANNULABLES.includes(statut) && active && (
        <div className="flex flex-wrap items-center gap-2">
          {confirmer ? (
            <>
              <span className="text-encre">Annuler la course {nom} ? La commande reste à livrer.</span>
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
              {(c.livraison_erreur ?? (statut === "annulee" ? `Course ${nom} annulée.` : `La course ${nom} n'a pas abouti.`)).replace(/[.\s]+$/, "")}. Livraison à organiser : livrez vous-même, commandez une course ailleurs ou réessayez {nom}.
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Bouton taille="petit" disabled={occupe} onClick={onCreer}>
              Recommander une course {nom}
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

// Livraison gérée par la caisse (HubRise, migration 050) : AkilAI ne commande
// aucune course ; la carte affiche ce que la caisse fait remonter (statut,
// transporteur, livreur, heures, lien de suivi). Commande non transmise à la
// caisse ou course annulée : infos de la course à copier.
const LIBELLES_CAISSE: Partial<Record<StatutLivraison, string>> = {
  recherche: "Course en attente de livreur",
  vers_restaurant: "Livreur en route vers le restaurant",
  recuperee: "Commande récupérée par le livreur",
  vers_client: "Livreur en route vers le client",
  livree: "Livrée",
  annulee: "Course annulée dans la caisse",
};

export function BlocLivraisonCaisse({ c, fuseau, etablissement }: { c: Commande; fuseau: string; etablissement: { nom: string; adresse: string | null } }) {
  const [copie, setCopie] = useState(false);
  const statut = c.livraison_prestataire === "caisse" ? c.livraison_statut : null;
  const active = ["acceptee", "en_preparation", "prete", "en_livraison"].includes(c.statut);
  const nonTransmise = c.hubrise_statut === "echec" || c.hubrise_statut === "rejetee" || !c.hubrise_statut;
  const manuel = active && (nonTransmise || statut === "annulee");
  const devise = c.livraison_devise === "XOF" ? "XOF" : "EUR";
  if (!statut && !active) return null;

  return (
    <div className="mt-3 space-y-2 rounded-lg bg-brume p-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1 font-medium text-encre">
          <Bike className="h-3.5 w-3.5" aria-hidden="true" />
          Livraison par votre caisse{c.livraison_transporteur ? ` (${c.livraison_transporteur})` : ""}
        </span>
        <Pastille ton={statut ? (TONS[statut] ?? "neutre") : "neutre"}>{statut ? (LIBELLES_CAISSE[statut] ?? "Suivi par la caisse") : "Course gérée par la caisse"}</Pastille>
      </div>
      {!statut && !manuel && <p className="text-texte-secondaire">AkilAI ne commande pas de course : les statuts de livraison de votre caisse s&apos;afficheront ici.</p>}
      {statut && (
        <dl className="grid gap-1">
          {c.livraison_livreur?.nom && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Livreur :</dt>
              <dd className="text-encre">{c.livraison_livreur.nom}</dd>
            </div>
          )}
          {c.livraison_retrait_eta && (statut === "recherche" || statut === "vers_restaurant") && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Au restaurant vers</dt>
              <dd className="font-semibold tabular-nums text-encre">{heure(c.livraison_retrait_eta, fuseau)}</dd>
            </div>
          )}
          {c.livraison_arrivee_eta && statut !== "livree" && statut !== "annulee" && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Chez le client vers</dt>
              <dd className="font-semibold tabular-nums text-encre">{heure(c.livraison_arrivee_eta, fuseau)}</dd>
            </div>
          )}
          {c.livraison_frais != null && c.livraison_devise && (
            <div className="flex gap-1">
              <dt className="text-texte-secondaire">Coût de la course :</dt>
              <dd className="tabular-nums text-encre">{formaterPrix(c.livraison_frais, devise)}</dd>
            </div>
          )}
        </dl>
      )}
      {statut && statut !== "annulee" && c.livraison_suivi_url && (
        <a href={c.livraison_suivi_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-bleu-texte hover:underline">
          Suivi de la livraison <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>
      )}
      {manuel && (
        <div className="space-y-2 rounded-lg border border-attention bg-attention-pastel p-2 text-attention-pastel-texte" role="alert">
          <p className="flex items-start gap-1">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {statut === "annulee" ? "La course a été annulée dans votre caisse." : "Votre caisse n'a pas reçu cette commande."} Organisez la livraison depuis votre caisse ou commandez une course vous-même.
            </span>
          </p>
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
        </div>
      )}
    </div>
  );
}
