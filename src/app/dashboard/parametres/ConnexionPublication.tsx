"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { AvatarCompte } from "../AvatarCompte";
import { useLangue, useT } from "@/lib/i18n/contexte";
import { localeDe, type Langue } from "@/lib/i18n/langue";

// ============================================================================
// Paramètres > Comptes de publication (phase 2b) : LinkedIn (page entreprise
// et profil, deux apps distinctes), TikTok, YouTube.
// - « Connecter … » : navigation vers /api/auth/<fournisseur>/connecter
//   (OAuth côté serveur, state lié à la session).
// - Plusieurs pages LinkedIn proposées : choix (?pub=choisir&s=…).
// - Pour chaque compte : nom, statut, limites actuelles, Déconnecter
//   (révocation et suppression des jetons).
// Aucun jeton n'arrive jamais dans le navigateur.
// ============================================================================

export type FournisseurVue = "linkedin" | "linkedin-profil" | "tiktok" | "youtube";

export type ComptePublicationVue = {
  id: string;
  fournisseur: FournisseurVue;
  canal: "linkedin" | "tiktok" | "youtube";
  nom: string | null;
  // URL signée de l'avatar stocké chez nous (jamais l'URL du réseau).
  avatarUrl: string | null;
  statut: string;
  // Échéance de l'autorisation (jeton de renouvellement, sinon jeton d'accès).
  echeance: string | null;
  erreur: string | null;
};

export type CarteFournisseurVue = {
  fournisseur: FournisseurVue;
  configure: boolean;
  limites: string[];
};

export type SelectionVue = {
  attenteId: string;
  fournisseur: FournisseurVue;
  comptes: { compteExterneId: string; nom: string; type: string }[];
};

const TITRES: Record<FournisseurVue, { titre: string; description: string; bouton: string }> = {
  linkedin: {
    titre: "LinkedIn · page entreprise",
    description: "Publiez sur les pages LinkedIn dont vous êtes administrateur.",
    bouton: "Connecter une page LinkedIn",
  },
  "linkedin-profil": {
    titre: "LinkedIn · profil",
    description: "Publiez sur votre profil LinkedIn personnel.",
    bouton: "Connecter mon profil LinkedIn",
  },
  tiktok: { titre: "TikTok", description: "Vidéos et photos sur votre compte TikTok.", bouton: "Connecter TikTok" },
  youtube: { titre: "YouTube", description: "Vidéos et Shorts sur votre chaîne YouTube.", bouton: "Connecter YouTube" },
};

const NOTICES: Record<string, { texte: string; erreur: boolean }> = {
  connecte: { texte: "Compte connecté.", erreur: false },
  annule: { texte: "Connexion annulée.", erreur: false },
  aucun_compte: { texte: "Aucun compte n'a été trouvé avec cette connexion (page, chaîne ou compte).", erreur: true },
  autorisations: {
    texte: "Une autorisation nécessaire à la publication a été décochée : relancez la connexion et acceptez toutes les autorisations demandées.",
    erreur: true,
  },
  non_configure: { texte: "Cette connexion n'est pas encore disponible.", erreur: true },
  erreur: { texte: "La connexion n'a pas abouti. Réessayez.", erreur: true },
};

const STATUTS: Record<string, { texte: string; classe: string }> = {
  en_ligne: { texte: "Connecté", classe: "bg-succes-pastel text-succes-pastel-texte" },
  a_reconnecter: { texte: "À reconnecter", classe: "bg-attention-pastel text-attention-pastel-texte" },
};

const bouton =
  "inline-block w-full rounded-lg bg-encre px-4 py-2.5 text-center text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50 sm:w-auto";
const boutonSecondaire =
  "w-full rounded-lg border border-bordure px-3 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50 sm:w-auto";

function dateCourte(iso: string, langue: Langue) {
  return new Date(iso).toLocaleDateString(localeDe(langue), { day: "numeric", month: "long", year: "numeric" });
}

export function ConnexionPublication({
  cartes,
  comptes,
  selection,
  notice,
  reseauNotice,
}: {
  cartes: CarteFournisseurVue[];
  comptes: ComptePublicationVue[];
  selection: SelectionVue | null;
  notice: string | null;
  reseauNotice: string | null;
}) {
  const tr = useT();
  const avis = notice ? NOTICES[notice] : null;
  return (
    <div className="space-y-4">
      {avis && (
        <p
          role={avis.erreur ? "alert" : undefined}
          className={`rounded-lg px-3 py-2 text-sm ${avis.erreur ? "bg-erreur-pastel/50 text-erreur-pastel-texte" : "bg-neutre-pastel text-neutre-pastel-texte"}`}
        >
          {reseauNotice && reseauNotice in TITRES ? `${tr(TITRES[reseauNotice as FournisseurVue].titre)}${tr(" : ")}` : ""}
          {tr(avis.texte)}
        </p>
      )}
      {selection && <ChoixComptes selection={selection} />}
      <div className="grid gap-4 lg:grid-cols-2">
        {cartes.map((carte) => (
          <CarteFournisseur key={carte.fournisseur} carte={carte} comptes={comptes.filter((c) => c.fournisseur === carte.fournisseur)} />
        ))}
      </div>
    </div>
  );
}

function CarteFournisseur({ carte, comptes }: { carte: CarteFournisseurVue; comptes: ComptePublicationVue[] }) {
  const tr = useT();
  const t = TITRES[carte.fournisseur];
  const aReconnecter = comptes.some((c) => c.statut === "a_reconnecter");
  // Plusieurs pages LinkedIn possibles ; un seul profil, compte TikTok ou chaîne par connexion.
  const plusieurs = carte.fournisseur === "linkedin" || carte.fournisseur === "youtube";
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-bordure p-4">
      <div>
        <p className="font-medium text-encre">{tr(t.titre)}</p>
        <p className="text-sm text-texte-secondaire">{tr(t.description)}</p>
      </div>

      {comptes.length > 0 && (
        <ul className="space-y-2">
          {comptes.map((c) => (
            <LigneCompte key={c.id} compte={c} />
          ))}
        </ul>
      )}

      {carte.limites.length > 0 && (
        <ul className="list-inside list-disc space-y-1 text-xs text-texte-secondaire">
          {carte.limites.map((l) => (
            <li key={l}>{tr(l)}</li>
          ))}
        </ul>
      )}

      <div className="mt-auto">
        {carte.configure ? (
          aReconnecter || comptes.length === 0 || plusieurs ? (
            <a href={`/api/auth/${carte.fournisseur}/connecter`} className={bouton}>
              {aReconnecter ? tr("Reconnecter") : comptes.length > 0 ? tr("Connecter un autre compte") : tr(t.bouton)}
            </a>
          ) : null
        ) : (
          <p className="text-sm text-texte-secondaire">{tr("Connexion bientôt disponible.")}</p>
        )}
      </div>
    </div>
  );
}

function LigneCompte({ compte }: { compte: ComptePublicationVue }) {
  const router = useRouter();
  const tr = useT();
  const langue = useLangue();
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const statut = STATUTS[compte.statut] ?? STATUTS.a_reconnecter;

  async function deconnecter() {
    if (!window.confirm(tr("Déconnecter « {nom} » ? L'autorisation donnée à AkilAI sera retirée ; les publications programmées sur ce compte ne partiront pas.", { nom: compte.nom ?? tr("ce compte") }))) return;
    setEnvoi(true);
    setMessage(null);
    const r = await ecrireDashboard("comptePublication.deconnecter", { id: compte.id });
    setEnvoi(false);
    if (!r.ok) return setMessage(r.error);
    router.refresh();
  }

  return (
    <li className="space-y-2 rounded-lg bg-brume/60 p-3">
      <div className="flex items-center gap-3">
        <AvatarCompte url={compte.avatarUrl} nom={compte.nom} canal={compte.canal} taille={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-encre">{compte.nom ?? "—"}</p>
          {compte.echeance && compte.statut === "en_ligne" && (
            <p className="text-xs text-texte-secondaire">{tr("Autorisation valable jusqu'au {date}", { date: dateCourte(compte.echeance, langue) })}</p>
          )}
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${statut.classe}`}>{tr(statut.texte)}</span>
      </div>
      {compte.statut === "a_reconnecter" && compte.erreur && <p className="text-xs text-attention-pastel-texte">{compte.erreur}</p>}
      <button type="button" onClick={deconnecter} disabled={envoi} className={boutonSecondaire}>
        {envoi ? tr("Déconnexion…") : tr("Déconnecter")}
      </button>
      {message && (
        <p role="alert" className="text-sm text-erreur">
          {message}
        </p>
      )}
    </li>
  );
}

function ChoixComptes({ selection }: { selection: SelectionVue }) {
  const router = useRouter();
  const tr = useT();
  const [coches, setCoches] = useState<string[]>([]);
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function valider() {
    setEnvoi(true);
    setMessage(null);
    const r = await ecrireDashboard("comptePublication.connecter", { attenteId: selection.attenteId, ids: coches });
    setEnvoi(false);
    if (!r.ok) return setMessage(r.error);
    router.replace("/dashboard/parametres?pub=connecte#publication");
    router.refresh();
  }

  return (
    <div className="space-y-3 rounded-xl border border-bordure p-4">
      <p className="text-sm font-medium text-encre">{tr("{reseau} : choisissez les comptes à relier à AkilAI", { reseau: tr(TITRES[selection.fournisseur].titre) })}</p>
      <ul className="space-y-2">
        {selection.comptes.map((c) => (
          <li key={c.compteExterneId}>
            <label className="flex items-center gap-3 text-sm text-encre">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 accent-encre"
                checked={coches.includes(c.compteExterneId)}
                onChange={(e) => setCoches((l) => (e.target.checked ? [...l, c.compteExterneId] : l.filter((x) => x !== c.compteExterneId)))}
              />
              <span className="min-w-0 truncate">{c.nom}</span>
            </label>
          </li>
        ))}
      </ul>
      {message && (
        <p role="alert" className="text-sm text-erreur">
          {message}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={valider} disabled={envoi || coches.length === 0} className={bouton}>
          {envoi ? tr("Connexion…") : tr("Connecter")}
        </button>
        <a href="/dashboard/parametres#publication" className={`text-center ${boutonSecondaire}`}>
          {tr("Annuler")}
        </a>
      </div>
    </div>
  );
}
