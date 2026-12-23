"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { Bouton, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { formaterPrix, type Devise } from "@/lib/restaurant/menu-commun";
import { LIBELLES_PROBLEME, type TypeProbleme } from "@/lib/restaurant/reclamations-commun";
import type { DossierReclamation } from "@/lib/restaurant/reclamations";

// Migration 061 : dossiers de réclamation de l'établissement. Gestes proposés
// par l'assistant à valider ou refuser d'un clic (le client est prévenu), et
// codes accordés encore valables, annulables tant qu'ils n'ont pas servi.
export function DossiersReclamation({ dossiers, fuseau }: { dossiers: DossierReclamation[]; fuseau: string }) {
  const router = useRouter();
  const [occupe, setOccupe] = useState<string | null>(null);
  const [message, setMessage] = useState<{ id: string; texte: string; erreur?: boolean } | null>(null);
  if (!dossiers.length) return null;
  const date = (iso: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: fuseau }).format(new Date(iso));
  const aValider = dossiers.filter((d) => d.statut === "a_valider");
  const accordes = dossiers.filter((d) => d.statut === "acceptee");
  // Transférées à l'équipe (limite atteinte) avec un geste accordable d'un clic.
  const limites = dossiers.filter((d) => d.statut === "transferee" && d.aDecider);

  async function agir(id: string, action: "valider" | "refuser" | "annulerGeste") {
    if (action === "annulerGeste" && !window.confirm("Annuler ce code ? Le client ne pourra plus l'utiliser.")) return;
    setOccupe(id);
    setMessage(null);
    const r = await ecrireDashboard<{ clientPrevenu?: boolean }>(`restaurant.reclamation.${action}`, { id });
    setOccupe(null);
    if (!r.ok) setMessage({ id, texte: r.error, erreur: true });
    else if (action !== "annulerGeste" && r.data?.clientPrevenu === false) setMessage({ id, texte: "Décision enregistrée, mais le client n'a pas pu être prévenu (plus de 24 h depuis son dernier message) : prévenez-le depuis la boîte de réception." });
    router.refresh();
  }

  const carte = (d: DossierReclamation) => {
    const devise = (d.geste?.devise ?? "XOF") as Devise;
    return (
      <li key={d.id} className="rounded-lg border border-bordure bg-carte p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-display text-base font-bold text-encre">
            Commande {d.numero}
            <span className="ml-2 text-sm font-normal text-texte-secondaire">{d.type ? LIBELLES_PROBLEME[d.type as TypeProbleme] : "Problème signalé"}</span>
          </p>
          <span className="text-xs text-texte-secondaire">{date(d.creeLe)}</span>
        </div>
        {d.articles.length > 0 && (
          <ul className="mt-2 text-sm text-encre">
            {d.articles.map((a, i) => (
              <li key={i}>
                {a.quantite} × {a.nom} <span className="text-texte-secondaire">({formaterPrix(a.montant, devise)})</span>
              </li>
            ))}
          </ul>
        )}
        {d.absents.length > 0 && <p className="mt-1 text-xs text-attention-pastel-texte">Cité par le client mais absent de la commande : {d.absents.join(", ")}</p>}
        <p className="mt-1 text-xs text-texte-secondaire">{d.resume}</p>
        {d.photos.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {d.photos.map((u, i) => (
              <a key={i} href={u} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-md border border-bordure">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={u} alt={`Photo ${i + 1} envoyée par le client`} className="h-20 w-20 object-cover" />
              </a>
            ))}
          </div>
        )}
        {d.motifDetail && <p className="mt-1 text-sm font-medium text-attention-pastel-texte">{d.motifDetail}</p>}
        {d.historique && <p className="mt-1 text-xs font-medium text-encre">{d.historique}</p>}
        {d.gesteTexte && (
          <p className="mt-2 text-sm text-encre">
            {d.statut === "a_valider" ? "Geste proposé : " : d.statut === "transferee" ? "Geste qui aurait été proposé : " : "Geste accordé : "}
            <span className="font-semibold">{d.gesteTexte}</span>
            {d.geste?.cout ? <span className="text-texte-secondaire"> · coût estimé {formaterPrix(d.geste.cout, devise)}</span> : null}
          </p>
        )}
        {d.statut === "acceptee" && d.geste?.code && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm text-encre">{d.geste.code}</span>
            {d.annule ? <Pastille ton="neutre">Annulé</Pastille> : d.utilise ? <Pastille ton="succes">Utilisé</Pastille> : <Pastille ton="info">Valable jusqu&apos;au {date(d.geste.expire_le)}</Pastille>}
            {d.clientPrevenu === false && <Pastille ton="attention">Client non prévenu</Pastille>}
            {!d.annule && !d.utilise && (
              <Bouton variante="discret" taille="petit" disabled={occupe === d.id} onClick={() => agir(d.id, "annulerGeste")}>
                Annuler le code
              </Bouton>
            )}
          </div>
        )}
        {d.aDecider && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Bouton taille="petit" disabled={occupe === d.id} icone={<Check className="h-4 w-4" aria-hidden="true" />} onClick={() => agir(d.id, "valider")}>
              {d.statut === "transferee" ? "Accorder ce geste" : "Valider le geste"}
            </Bouton>
            <Bouton variante="secondaire" taille="petit" disabled={occupe === d.id} icone={<X className="h-4 w-4" aria-hidden="true" />} onClick={() => agir(d.id, "refuser")}>
              {d.statut === "transferee" ? "Ne pas accorder" : "Refuser"}
            </Bouton>
          </div>
        )}
        {message?.id === d.id && <p className={`mt-2 text-xs ${message.erreur ? "text-erreur" : "text-texte-secondaire"}`}>{message.texte}</p>}
      </li>
    );
  };

  return (
    <section id="reclamations" aria-label="Réclamations" className="mb-4 space-y-3">
      {aValider.length > 0 && (
        <div className="rounded-lg border border-attention bg-attention-pastel/40 p-3">
          <h2 className="font-display text-lg font-semibold text-encre">Gestes à valider ({aValider.length})</h2>
          <p className="mb-2 text-xs text-texte-secondaire">Le client attend votre réponse : il est prévenu dès que vous validez ou refusez.</p>
          <ul className="grid gap-3 lg:grid-cols-2">{aValider.map(carte)}</ul>
        </div>
      )}
      {limites.length > 0 && (
        <div className="rounded-lg border border-bordure bg-carte p-3">
          <h2 className="font-display text-lg font-semibold text-encre">Réclamations transférées : limite de gestes atteinte ({limites.length})</h2>
          <p className="mb-2 text-xs text-texte-secondaire">L&apos;assistant n&apos;a rien accordé. Vous pouvez accorder le geste prévu d&apos;un clic : le client reçoit son code dans la conversation.</p>
          <ul className="grid gap-3 lg:grid-cols-2">{limites.map(carte)}</ul>
        </div>
      )}
      {accordes.length > 0 && (
        <details className="rounded-lg border border-bordure bg-carte p-3">
          <summary className="cursor-pointer text-sm font-medium text-encre">Codes de geste accordés ({accordes.length})</summary>
          <ul className="mt-3 grid gap-3 lg:grid-cols-2">{accordes.map(carte)}</ul>
        </details>
      )}
    </section>
  );
}
