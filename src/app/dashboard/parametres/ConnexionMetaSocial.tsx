"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { AvatarCompte } from "../AvatarCompte";
import { useT } from "@/lib/i18n/contexte";

// ============================================================================
// Paramètres > Facebook & Instagram (app Meta « AkilAI Social »).
// - « Connecter Facebook & Instagram » : navigation vers
//   /api/auth/meta/connecter (OAuth côté serveur, state lié à la session).
// - Au retour (?meta=choisir&s=…), le client coche les Pages à relier ; le
//   compte Instagram pro relié à chaque Page est connecté avec elle.
// - Pour chaque compte : statut, assistant, « L'assistant répond aux
//   commentaires » (désactivé par défaut), Déconnecter. Page dont
//   l'abonnement aux webhooks est incomplet : message d'erreur et
//   « Reconnecter » ; compte Instagram : rappel du réglage « Autoriser
//   l'accès aux messages » de l'app Instagram.
// Aucun jeton n'arrive jamais dans le navigateur.
// ============================================================================

export type CompteSocialVue = {
  id: string;
  canal: "facebook" | "instagram";
  nom: string | null;
  // URL signée de l'avatar stocké chez nous (jamais l'URL du réseau).
  avatarUrl: string | null;
  pageId: string | null;
  statut: string;
  repondreCommentaires: boolean;
  automatisationId: string | null;
  // Page Facebook : abonnement aux webhooks incomplet ou refusé par Meta.
  erreurAbonnement: string | null;
};

export type PageProposeeVue = { pageId: string; nom: string; igUserId: string | null; igUsername: string | null };

const NOTICES: Record<string, { texte: string; erreur: boolean }> = {
  annule: { texte: "Connexion annulée.", erreur: false },
  aucune_page: {
    texte: "Aucune Page Facebook n'a été autorisée. Relancez la connexion et cochez au moins une Page.",
    erreur: true,
  },
  erreur: { texte: "La connexion à Facebook n'a pas abouti. Réessayez.", erreur: true },
};

const STATUTS: Record<string, { texte: string; classe: string }> = {
  en_ligne: { texte: "Connecté", classe: "bg-succes-pastel text-succes-pastel-texte" },
  a_reconnecter: { texte: "À reconnecter", classe: "bg-attention-pastel text-attention-pastel-texte" },
  deconnecte: { texte: "Déconnecté", classe: "bg-neutre-pastel text-neutre-pastel-texte" },
};

const bouton =
  "w-full rounded-lg bg-encre px-4 py-2.5 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50 sm:w-auto";
const boutonSecondaire =
  "w-full rounded-lg border border-bordure px-3 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50 sm:w-auto";

export function ConnexionMetaSocial({
  comptes,
  assistants,
  selection,
  notice,
}: {
  comptes: CompteSocialVue[];
  assistants: { id: string; nom: string }[];
  selection: { attenteId: string; pages: PageProposeeVue[] } | null;
  notice: string | null;
}) {
  const t = useT();
  const configure = !!process.env.NEXT_PUBLIC_META_SOCIAL_CONFIG_ID;
  const avis = notice ? NOTICES[notice] : null;
  const actifs = comptes.filter((c) => c.statut !== "deconnecte");

  return (
    <div className="space-y-4">
      {avis && (
        <p
          role={avis.erreur ? "alert" : undefined}
          className={`rounded-lg px-3 py-2 text-sm ${avis.erreur ? "bg-erreur-pastel/50 text-erreur-pastel-texte" : "bg-neutre-pastel text-neutre-pastel-texte"}`}
        >
          {t(avis.texte)}
        </p>
      )}

      {selection && <ChoixPages selection={selection} />}

      {actifs.map((compte) => (
        <CarteCompte key={compte.id} compte={compte} assistants={assistants} />
      ))}

      {!selection &&
        (configure ? (
          <div className="space-y-3">
            <p className="text-sm text-texte-secondaire">
              {t("Lors de la connexion, Facebook vous demandera d'autoriser AkilAI à gérer les Pages et comptes Instagram de votre entreprise. Accordez toutes les autorisations demandées et sélectionnez la Page et le compte Instagram à connecter : sans elles, vos messages et commentaires ne pourront pas arriver dans AkilAI.")}
            </p>
            <a href="/api/auth/meta/connecter" className={`inline-block text-center ${bouton}`}>
              {actifs.length > 0 ? t("Connecter une autre Page") : t("Connecter Facebook & Instagram")}
            </a>
          </div>
        ) : (
          <p className="text-sm text-texte-secondaire">{t("La connexion Facebook & Instagram sera bientôt disponible.")}</p>
        ))}
      <p className="text-xs text-texte-secondaire">
        {t("Une seule connexion donne votre Page Facebook (Messenger et commentaires) et le compte Instagram professionnel qui lui est relié (messages Direct et commentaires).")}
      </p>
    </div>
  );
}

function ChoixPages({ selection }: { selection: { attenteId: string; pages: PageProposeeVue[] } }) {
  const t = useT();
  const router = useRouter();
  const [coches, setCoches] = useState<string[]>(selection.pages.map((p) => p.pageId));
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function valider() {
    setEnvoi(true);
    setMessage(null);
    const r = await ecrireDashboard<{ pageId: string; nom: string; erreur: string | null; avertissement: string | null }[]>("metaSocial.connecterPages", {
      attenteId: selection.attenteId,
      pageIds: coches,
    });
    setEnvoi(false);
    if (!r.ok) return setMessage(t(r.error));
    const echecs = r.data.filter((p) => p.erreur);
    if (echecs.length > 0) {
      setMessage(echecs.map((p) => `${p.nom} : ${t(p.erreur ?? "")}`).join(" "));
      return;
    }
    router.replace("/dashboard/parametres#facebook-instagram");
    router.refresh();
  }

  return (
    <div className="space-y-3 rounded-xl border border-bordure p-4">
      <p className="text-sm font-medium text-encre">{t("Choisissez les Pages à relier à AkilAI")}</p>
      <ul className="space-y-2">
        {selection.pages.map((p) => (
          <li key={p.pageId}>
            <label className="flex items-start gap-3 text-sm text-encre">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-encre"
                checked={coches.includes(p.pageId)}
                onChange={(e) =>
                  setCoches((liste) => (e.target.checked ? [...liste, p.pageId] : liste.filter((id) => id !== p.pageId)))
                }
              />
              <span className="min-w-0">
                <span className="block font-medium">{p.nom}</span>
                <span className="block text-xs text-texte-secondaire">
                  {p.igUsername ? `Instagram : @${p.igUsername}` : t("Aucun compte Instagram professionnel relié")}
                </span>
              </span>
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
          {envoi ? t("Connexion…") : t("Connecter ces Pages")}
        </button>
        <a href="/dashboard/parametres#facebook-instagram" className={`text-center ${boutonSecondaire}`}>
          {t("Annuler")}
        </a>
      </div>
    </div>
  );
}

function CarteCompte({ compte, assistants }: { compte: CompteSocialVue; assistants: { id: string; nom: string }[] }) {
  const t = useT();
  const router = useRouter();
  const [chargement, setChargement] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: "erreur" | "ok"; texte: string } | null>(null);
  const statut = STATUTS[compte.statut] ?? STATUTS.deconnecte;
  const libelleCanal = compte.canal === "instagram" ? "Instagram" : t("Page Facebook");

  async function action(nom: string, payload: Record<string, unknown>, succes?: string) {
    setChargement(nom);
    setMessage(null);
    const r = await ecrireDashboard(nom, { channelId: compte.id, ...payload });
    setChargement(null);
    if (!r.ok) setMessage({ type: "erreur", texte: t(r.error) });
    else if (succes) setMessage({ type: "ok", texte: t(succes) });
    router.refresh();
  }

  return (
    <div className="space-y-3 rounded-xl border border-bordure p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <AvatarCompte url={compte.avatarUrl} nom={compte.nom} canal={compte.canal} taille={40} />
          <div className="min-w-0">
            <p className="text-xs text-texte-secondaire">{libelleCanal}</p>
            <p className="truncate font-medium text-encre">{compte.nom ?? "—"}</p>
          </div>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${statut.classe}`}>{t(statut.texte)}</span>
      </div>

      {compte.erreurAbonnement && compte.statut === "en_ligne" && (
        <div role="alert" className="space-y-2 rounded-lg bg-erreur-pastel/50 px-3 py-2">
          <p className="text-sm text-erreur-pastel-texte">{t(compte.erreurAbonnement)}</p>
          <p className="text-xs text-erreur-pastel-texte">
            {t("AkilAI réessaie automatiquement. Si le message reste affiché, reconnectez la Page en acceptant toutes les autorisations.")}
          </p>
          <a href="/api/auth/meta/connecter" className={`inline-block text-center ${boutonSecondaire}`}>
            {t("Reconnecter")}
          </a>
        </div>
      )}

      {compte.canal === "instagram" && compte.statut === "en_ligne" && (
        <p className="rounded-lg bg-neutre-pastel px-3 py-2 text-xs text-neutre-pastel-texte">
          {t("Pour recevoir vos messages Instagram, activez dans l'app Instagram : Paramètres → Messages et réponses aux stories → Outils connectés → Autoriser l'accès aux messages.")}
        </p>
      )}

      {compte.statut === "a_reconnecter" && (
        <div className="space-y-2">
          <p className="text-sm text-texte-secondaire">
            {t("Meta n'accepte plus l'accès à ce compte. Reconnectez-le pour recevoir et répondre aux messages.")}
          </p>
          <a href="/api/auth/meta/connecter" className={`inline-block text-center ${bouton}`}>
            {t("Reconnecter")}
          </a>
        </div>
      )}

      <label className="flex items-start gap-2 text-sm text-encre">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 shrink-0 accent-encre"
          checked={compte.repondreCommentaires}
          disabled={chargement !== null}
          onChange={(e) => action("metaSocial.setRepondreCommentaires", { actif: e.target.checked })}
        />
        <span>
          {t("L'assistant répond aux commentaires")}
          <span className="block text-xs text-texte-secondaire">
            {t("Réponses publiques courtes, jamais de prix ni d'informations personnelles. Les commentaires insultants ou indésirables restent pour votre équipe.")}
          </span>
        </span>
      </label>

      {assistants.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor={`assistant-${compte.id}`} className="mb-1 block text-xs text-texte-secondaire">
              {t("Assistant qui répond")}
            </label>
            <select
              id={`assistant-${compte.id}`}
              value={compte.automatisationId ?? ""}
              disabled={chargement !== null}
              onChange={(e) => e.target.value && action("metaSocial.changerAssistant", { automatisationId: e.target.value }, "Assistant mis à jour.")}
              className="w-full rounded-lg border border-bordure bg-white px-3 py-2 text-base outline-none focus:border-bleu sm:text-sm"
            >
              <option value="">{t("Aucun (pas de réponse automatique)")}</option>
              {assistants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nom}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <button
        type="button"
        disabled={chargement !== null}
        onClick={() => {
          const texte =
            compte.canal === "facebook"
              ? t("Déconnecter cette Page ? Le compte Instagram qui lui est relié sera aussi déconnecté. L'historique est conservé.")
              : t("Déconnecter ce compte Instagram ? L'historique est conservé.");
          if (window.confirm(texte)) action("metaSocial.deconnecter", {});
        }}
        className={boutonSecondaire}
      >
        {chargement === "metaSocial.deconnecter" ? t("Déconnexion…") : t("Déconnecter")}
      </button>

      {message && (
        <p className={`text-sm ${message.type === "erreur" ? "text-erreur" : "text-succes"}`}>{message.texte}</p>
      )}
    </div>
  );
}
