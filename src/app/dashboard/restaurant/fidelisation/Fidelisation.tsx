"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, Champ, EnTeteCarte, ListeDeroulante, Pastille } from "@/components/ui";
import { DELAI_AVIS_DEFAUT, DELAI_RECEPTION_DEFAUT, type ReglagesFidelisation } from "@/lib/restaurant/fidelisation-commun";

// Restaurant → Fidélisation (R4) : éléments interactifs de la page.

export function ChoixEtablissementFidelisation({ etablissements, courant }: { etablissements: { id: string; nom: string }[]; courant: string }) {
  const router = useRouter();
  return (
    <div className="max-w-sm">
      <ListeDeroulante label="Établissement" value={courant} onChange={(e) => router.push(`/dashboard/restaurant/fidelisation?e=${e.target.value}`)}>
        {etablissements.map((e) => (
          <option key={e.id} value={e.id}>
            {e.nom}
          </option>
        ))}
      </ListeDeroulante>
    </div>
  );
}

const DELAIS = [
  { v: 30, l: "30 minutes" },
  { v: 60, l: "1 heure" },
  { v: 120, l: "2 heures" },
  { v: 180, l: "3 heures" },
  { v: 360, l: "6 heures" },
  { v: 1440, l: "24 heures" },
];

const DELAIS_RECEPTION = [
  { v: 10, l: "10 minutes" },
  { v: 20, l: "20 minutes" },
  { v: 30, l: "30 minutes" },
  { v: 45, l: "45 minutes" },
  { v: 60, l: "1 heure" },
  { v: 120, l: "2 heures" },
];

export function ReglagesFidelisationVue({
  etablissement,
  fidelisation,
  grosPanierDefaut,
  numero,
  modeleAvis,
  modeleAvisApprouve,
}: {
  etablissement: { id: string; devise: "XOF" | "EUR" };
  fidelisation: ReglagesFidelisation;
  grosPanierDefaut: number;
  numero: boolean;
  modeleAvis: string | null;
  modeleAvisApprouve: boolean;
}) {
  const router = useRouter();
  const [actif, setActif] = useState(fidelisation.avis.actif);
  const [lien, setLien] = useState(fidelisation.avis.lien ?? "");
  const [delai, setDelai] = useState(fidelisation.avis.delai_minutes || DELAI_AVIS_DEFAUT);
  const [reception, setReception] = useState(fidelisation.reception.actif);
  const [delaiReception, setDelaiReception] = useState(fidelisation.reception.delai_minutes || DELAI_RECEPTION_DEFAUT);
  const [inactif, setInactif] = useState(String(fidelisation.inactif_jours));
  const [gros, setGros] = useState(fidelisation.gros_panier ? String(fidelisation.gros_panier) : "");
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const unite = etablissement.devise === "XOF" ? "FCFA" : "€";

  async function enregistrer() {
    setOccupe(true);
    setMessage(null);
    const r = await ecrireDashboard("restaurant.fidelisation.enregistrer", {
      etablissement_id: etablissement.id,
      fidelisation: { avis: { actif, lien, delai_minutes: delai }, reception: { actif: reception, delai_minutes: delaiReception }, inactif_jours: Number(inactif), gros_panier: gros },
    });
    setOccupe(false);
    setMessage(r.ok ? { ok: true, texte: "Réglages enregistrés." } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <Carte>
      <EnTeteCarte titre="Après la commande" description="Un seul message par commande, identique pour tous vos clients." />
      <div className="space-y-4">
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3 hover:border-bordure-forte">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-encre" checked={reception} onChange={(e) => setReception(e.target.checked)} />
          <span className="min-w-0 text-sm text-encre">
            Message de bonne réception
            <span className="mt-0.5 block text-xs text-texte-secondaire">
              « Ta commande est bien arrivée ? S&apos;il y a le moindre souci, réponds-moi ici… » avec le lien d&apos;avis Google s&apos;il est renseigné ci-dessous (au plus une fois tous les 30 jours par client). Remplace la demande d&apos;avis seule.
              Si le client signale un problème, la commande passe en « Réclamation » et la conversation est transférée à votre équipe. Texte modifiable dans Réglages → Expérience → Messages de suivi.
            </span>
          </span>
        </label>
        {reception && (
          <ListeDeroulante
            label="Délai après « livrée » ou « terminée »"
            aide="Commande jamais passée en « Terminée » : même délai après l'heure d'arrivée estimée."
            value={String(delaiReception)}
            onChange={(e) => setDelaiReception(Number(e.target.value))}
          >
            {DELAIS_RECEPTION.map((d) => (
              <option key={d.v} value={d.v}>
                {d.l}
              </option>
            ))}
          </ListeDeroulante>
        )}
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3 hover:border-bordure-forte">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-encre" checked={actif} onChange={(e) => setActif(e.target.checked)} />
          <span className="min-w-0 text-sm text-encre">
            {reception ? "Ajouter le lien d'avis Google au message" : "Demander un avis Google à vos clients"}
            <span className="mt-0.5 block text-xs text-texte-secondaire">
              Jamais après une commande refusée, annulée, remboursée ou ayant fait l&apos;objet d&apos;une réclamation (bouton « Réclamation » sur la commande, ou conversation transférée à votre équipe).
            </span>
          </span>
        </label>
        <Champ
          label="Lien d'avis Google de l'établissement"
          aide="Dans votre fiche Google (Google Business Profile) : « Demander des avis », puis copiez le lien (g.page/r/… ou search.google.com/local/writereview…)."
          placeholder="https://g.page/r/…"
          inputMode="url"
          value={lien}
          onChange={(e) => setLien(e.target.value)}
        />
        {!reception && (
          <ListeDeroulante label="Délai après « livrée » ou « terminée »" value={String(delai)} onChange={(e) => setDelai(Number(e.target.value))}>
            {DELAIS.map((d) => (
              <option key={d.v} value={d.v}>
                {d.l}
              </option>
            ))}
          </ListeDeroulante>
        )}
        <p className="rounded-lg border border-bordure bg-brume px-3 py-2 text-xs text-texte-secondaire">
          Règles de Google : le même message est envoyé à tous les clients, sans filtrer selon leur satisfaction et sans aucune contrepartie (ni remise, ni cadeau). Dans la fenêtre de 24 h, le message part en texte ; sinon par un modèle
          utilitaire approuvé par Meta, créé automatiquement à l&apos;activation.
        </p>
        {actif && !numero && <p className="text-sm text-attention-pastel-texte">Choisissez le numéro WhatsApp des commandes (Réglages → Commandes) pour que le modèle puisse être créé.</p>}
        {modeleAvis && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-texte-secondaire">
            Modèle hors fenêtre : <Pastille ton={modeleAvisApprouve ? "succes" : "neutre"}>{modeleAvis}</Pastille>
          </p>
        )}
      </div>

      <div className="mt-6 border-t border-bordure pt-4">
        <h3 className="mb-3 text-sm font-medium text-encre">Seuils des segments</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Champ label="Clients inactifs : sans commande depuis (jours)" inputMode="numeric" value={inactif} onChange={(e) => setInactif(e.target.value)} aide="Entre 14 et 365 jours." />
          <Champ label={`Gros paniers : panier moyen d'au moins (${unite})`} inputMode="decimal" value={gros} placeholder={String(grosPanierDefaut)} onChange={(e) => setGros(e.target.value)} aide="Vide : valeur par défaut." />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Bouton onClick={enregistrer} disabled={occupe}>
          {occupe ? "Enregistrement…" : "Enregistrer"}
        </Bouton>
        {message && <p className={`text-sm ${message.ok ? "text-succes-pastel-texte" : "text-erreur"}`}>{message.texte}</p>}
      </div>
    </Carte>
  );
}

const LIBELLE_STATUT_CAMPAGNE: Record<string, string> = {
  brouillon: "Brouillon",
  programmee: "Programmée",
  en_cours: "En cours",
  en_pause: "En pause",
  terminee: "Terminée",
  annulee: "Annulée",
};

export function RelanceInactifs({
  etablissement,
  numero,
  inactifs,
  jours,
  modele,
  modeleApprouve,
  relances,
}: {
  etablissement: { id: string; devise: "XOF" | "EUR" };
  numero: boolean;
  inactifs: { total: number; joignables: number } | null;
  jours: number;
  modele: string | null;
  modeleApprouve: boolean;
  relances: { id: string; nom: string; statut: string; date: string }[];
}) {
  const router = useRouter();
  const [avecOffre, setAvecOffre] = useState(false);
  const [type, setType] = useState<"pourcentage" | "montant">("pourcentage");
  const [valeur, setValeur] = useState("10");
  const [duree, setDuree] = useState("14");
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);

  async function preparer() {
    setOccupe(true);
    setMessage(null);
    const r = await ecrireDashboard<{ etat: string; campagneId?: string; code?: string | null }>("restaurant.relance.preparer", {
      etablissement_id: etablissement.id,
      offre: avecOffre ? { type, valeur, jours: Number(duree) } : null,
    });
    setOccupe(false);
    if (!r.ok) return setMessage({ ok: false, texte: r.error });
    if (r.data.etat === "brouillon" && r.data.campagneId) {
      router.push(`/dashboard/campagnes/${r.data.campagneId}`);
      return;
    }
    setMessage({
      ok: true,
      texte:
        r.data.etat === "modele_soumis"
          ? "Le modèle « Ça fait longtemps ! » vient d'être soumis à Meta. Revenez quand il sera approuvé (souvent quelques minutes, parfois jusqu'à 24 h)."
          : "Le modèle « Ça fait longtemps ! » n'est pas encore approuvé par Meta.",
    });
    router.refresh();
  }

  return (
    <Carte>
      <EnTeteCarte titre="Relance « Ça fait longtemps ! »" description={`Pour les clients sans commande depuis ${jours} jours. Une campagne prête à l'emploi, avec un bouton « Recommander pareil » qui reprend leur dernière commande aux prix actuels.`} />
      <div className="space-y-4">
        <p className="text-sm text-encre">
          {inactifs ? (
            <>
              {inactifs.total} client{inactifs.total > 1 ? "s" : ""} inactif{inactifs.total > 1 ? "s" : ""}, dont <strong>{inactifs.joignables}</strong> avec accord marketing.
            </>
          ) : (
            "Nombre de clients inactifs indisponible."
          )}
        </p>
        <p className="text-xs text-texte-secondaire">
          Envoyée seulement aux contacts qui ont accepté vos messages marketing ; STOP respecté (accord et STOP revérifiés à chaque envoi), modèle marketing approuvé par Meta. Le coût en crédits est affiché avant la
          confirmation, après un test obligatoire à un numéro.
        </p>
        {modele && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-texte-secondaire">
            Modèle : <Pastille ton={modeleApprouve ? "succes" : "neutre"}>{modele}</Pastille>
          </p>
        )}
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3 hover:border-bordure-forte">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-encre" checked={avecOffre} onChange={(e) => setAvecOffre(e.target.checked)} />
          <span className="min-w-0 text-sm text-encre">
            Ajouter une offre (facultatif)
            <span className="mt-0.5 block text-xs text-texte-secondaire">Un code promo créé pour cette relance, valable une fois par client et pour une durée limitée (visible dans Réglages → Expérience).</span>
          </span>
        </label>
        {avecOffre && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Champ label="Remise" inputMode="decimal" value={valeur} onChange={(e) => setValeur(e.target.value)} />
            <ListeDeroulante label="Unité" value={type} onChange={(e) => setType(e.target.value as "pourcentage" | "montant")}>
              <option value="pourcentage">%</option>
              <option value="montant">{etablissement.devise === "XOF" ? "FCFA" : "€"}</option>
            </ListeDeroulante>
            <Champ label="Valable (jours)" inputMode="numeric" value={duree} onChange={(e) => setDuree(e.target.value)} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Bouton onClick={preparer} disabled={occupe || !numero || (modeleApprouve && (inactifs?.joignables ?? 0) === 0)} title={!numero ? "Choisissez d'abord le numéro WhatsApp des commandes." : undefined}>
            {occupe ? "Préparation…" : modeleApprouve ? "Préparer la campagne" : modele ? "Vérifier le modèle" : "Créer le modèle et préparer"}
          </Bouton>
          {!numero && <span className="text-xs text-texte-secondaire">Choisissez d&apos;abord le numéro WhatsApp des commandes (Réglages → Commandes).</span>}
          {numero && modeleApprouve && (inactifs?.joignables ?? 0) === 0 && <span className="text-xs text-texte-secondaire">Aucun client inactif avec accord marketing pour l&apos;instant.</span>}
        </div>
        {message && <p className={`text-sm ${message.ok ? "text-encre" : "text-erreur"}`}>{message.texte}</p>}
        {relances.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-medium text-encre">Dernières relances</h3>
            <ul className="divide-y divide-bordure rounded-lg border border-bordure">
              {relances.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <Link href={`/dashboard/campagnes/${r.id}`} className="min-w-0 truncate text-encre hover:underline">
                    {r.nom}
                  </Link>
                  <span className="shrink-0 text-xs text-texte-secondaire">
                    {LIBELLE_STATUT_CAMPAGNE[r.statut] ?? r.statut} · {r.date}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Carte>
  );
}
