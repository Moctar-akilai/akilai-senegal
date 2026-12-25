"use client";

import { ProfilWhatsappBouton } from "./ProfilWhatsapp";
import type { EtatJetonClient } from "@/lib/whatsapp/jeton-compte";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import type { EtatSynchro } from "@/lib/whatsapp/meta-coexistence";

// ============================================================================
// Connexion du numéro WhatsApp Business du client (Embedded Signup Meta en
// coexistence, puis sous-compte et Sender Twilio côté serveur).
//
// Navigateur : choix de l'assistant + acceptation des règles de la
// coexistence → FB.login. Au retour, on attend le code (callback FB.login)
// ET les informations de session (événement WA_EMBEDDED_SIGNUP), puis on les
// envoie à /api/integrations/whatsapp-embedded/finaliser. Aucun jeton ne
// transite par le navigateur : seul le code à usage unique (5 minutes).
// Doc : developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation
// ============================================================================

declare global {
  interface Window {
    fbAsyncInit?: () => void;
    FB?: {
      init: (params: { appId: string; autoLogAppEvents?: boolean; xfbml?: boolean; version: string }) => void;
      login: (
        callback: (response: { authResponse?: { code?: string } | null; status?: string }) => void,
        params: Record<string, unknown>
      ) => void;
    };
  }
}

const META_APP_ID = process.env.NEXT_PUBLIC_META_APP_ID;
const META_CONFIG_ID = process.env.NEXT_PUBLIC_META_CONFIG_ID;
// Partner Solution « AkilAI <> Twilio » (identifiant public, cahier des charges).
const META_SOLUTION_ID = process.env.NEXT_PUBLIC_META_SOLUTION_ID || "1188662563624465";
const VERSION_GRAPH = "v27.0";

export type ConnexionWhatsapp = {
  id: string;
  numero: string | null;
  statut: "en_cours" | "en_attente_verification" | "en_ligne" | "hors_ligne" | "erreur" | "deconnecte";
  derniereErreur: string | null;
  automatisationId: string | null;
  mode: "coexistence" | "api_seule" | null;
  // Abonnement Meta + synchronisation contacts/historique (coexistence).
  synchro: EtatSynchro;
  // Déconnecté depuis l'application WhatsApp Business : seule une nouvelle
  // connexion Meta le réactive (le Sender Twilio sera réenregistré).
  aReconnecter: boolean;
  // Numéro relié à Meta (phone_number_id) : fiche « Profil WhatsApp Business ».
  profilModifiable: boolean;
  // Autorisation de gestion du compte chez Meta (jeton du client gardé à
  // l'inscription) : null si le numéro n'est pas encore relié à Meta.
  autorisationMeta: EtatJetonClient | null;
};

export type AssistantOption = { id: string; nom: string };

// Numéro déjà inscrit sans autorisation de gestion valide chez Meta : où
// modifier le profil en attendant (le renouvellement depuis AkilAI n'est pas
// encore disponible pour un numéro déjà inscrit).
export function texteAutorisationMeta(etat: EtatJetonClient, mode: ConnexionWhatsapp["mode"]): string {
  const debut =
    etat === "absent"
      ? "AkilAI ne peut pas encore modifier le profil WhatsApp Business ni le menu de ce numéro."
      : "L'autorisation donnée à AkilAI chez Meta pour ce numéro a expiré ou a été retirée : AkilAI ne peut plus modifier son profil ni son menu.";
  const ou =
    mode === "coexistence"
      ? "Modifiez le profil depuis votre application WhatsApp Business (Paramètres → Outils professionnels → Profil)."
      : "Modifiez le profil depuis le Gestionnaire WhatsApp de Meta.";
  return `${debut} ${ou} Vos messages et votre assistant continuent de fonctionner.`;
}

const REGLES_COEXISTENCE = [
  "Gardez l'application WhatsApp Business à jour sur votre téléphone et ouvrez-la au moins une fois toutes les deux semaines.",
  "Les groupes ne passent pas par l'assistant.",
  "Les listes de diffusion de l'application sont désactivées : utilisez les envois groupés d'AkilAI (modèles approuvés).",
  "Messages éphémères, vue unique et position en direct sont désactivés.",
  "Les appels restent gérés sur votre téléphone.",
  "L'historique de vos discussions ne peut être importé qu'une seule fois, à la connexion.",
];

const LIBELLES_STATUT: Record<ConnexionWhatsapp["statut"], { texte: string; classe: string }> = {
  en_cours: { texte: "Connexion en cours", classe: "bg-attention-pastel text-attention-pastel-texte" },
  en_attente_verification: { texte: "Vérification requise", classe: "bg-attention-pastel text-attention-pastel-texte" },
  en_ligne: { texte: "En ligne", classe: "bg-succes-pastel text-succes-pastel-texte" },
  hors_ligne: { texte: "Hors ligne", classe: "bg-erreur-pastel text-erreur-pastel-texte" },
  erreur: { texte: "Erreur", classe: "bg-erreur-pastel text-erreur-pastel-texte" },
  deconnecte: { texte: "Déconnecté", classe: "bg-neutre-pastel text-neutre-pastel-texte" },
};

const ETAPES_ANNULATION: Record<string, string> = {
  PHONE_NUMBER_SETUP: "configuration du numéro",
  PHONE_NUMBER_VERIFICATION: "vérification du numéro",
  WABA_PHONE_PROFILE_PICKER: "choix du compte",
  BUSINESS_ACCOUNT_SELECTION: "choix de l'entreprise",
};

let sdkChargement: Promise<void> | null = null;

// SDK Facebook chargé à la demande, sur cette page seulement, une fois.
function chargerSdkFacebook(): Promise<void> {
  if (window.FB) return Promise.resolve();
  if (sdkChargement) return sdkChargement;
  sdkChargement = new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB!.init({ appId: META_APP_ID!, autoLogAppEvents: true, xfbml: false, version: VERSION_GRAPH });
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://connect.facebook.net/fr_FR/sdk.js";
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => {
      sdkChargement = null;
      reject(new Error("sdk"));
    };
    document.body.appendChild(script);
  });
  return sdkChargement;
}

type InfosSession = {
  evenement: string;
  wabaId: string | null;
  phoneNumberId: string | null;
};

export function WhatsappEmbeddedSignup({
  connexions,
  assistants,
}: {
  connexions: ConnexionWhatsapp[];
  assistants: AssistantOption[];
}) {
  const router = useRouter();
  const disponible = Boolean(META_APP_ID && META_CONFIG_ID);

  const [formulaireOuvert, setFormulaireOuvert] = useState(false);
  const [assistantChoisi, setAssistantChoisi] = useState(assistants[0]?.id ?? "");
  const [reglesAcceptees, setReglesAcceptees] = useState(false);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const codeRef = useRef<string | null>(null);
  const sessionRef = useRef<InfosSession | null>(null);
  const envoiRef = useRef(false);
  const assistantRef = useRef(assistantChoisi);
  useEffect(() => {
    assistantRef.current = assistantChoisi;
  }, [assistantChoisi]);

  const reinitialiser = () => {
    codeRef.current = null;
    sessionRef.current = null;
    envoiRef.current = false;
  };

  const finaliserSiPret = useCallback(async () => {
    const code = codeRef.current;
    const session = sessionRef.current;
    if (!code || !session || envoiRef.current) return;
    envoiRef.current = true;
    setInfo("Vérification de votre numéro et enregistrement chez notre opérateur…");
    try {
      const reponse = await fetch("/api/integrations/whatsapp-embedded/finaliser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          evenement: session.evenement,
          waba_id: session.wabaId,
          phone_number_id: session.phoneNumberId,
          automatisation_id: assistantRef.current,
          regles_acceptees: true,
        }),
      });
      const corps = await reponse.json().catch(() => null);
      if (!reponse.ok || !corps?.ok) {
        setErreur(corps?.error ?? "Impossible de finaliser la connexion.");
        setInfo(null);
        return;
      }
      setFormulaireOuvert(false);
      setInfo(
        corps.data.statut === "en_ligne"
          ? "Votre numéro est en ligne."
          : corps.data.statut === "erreur"
            ? null
            : "Numéro enregistré. La mise en ligne peut prendre quelques minutes : cette page se met à jour toute seule."
      );
      if (corps.data.statut === "erreur") setErreur(corps.data.derniereErreur ?? "La connexion a échoué.");
      else if (corps.data.synchro?.etat === "erreur" || corps.data.synchro?.etat === "expiree") {
        setErreur(corps.data.synchro.message);
      }
      router.refresh();
    } catch {
      setErreur("Impossible de contacter le serveur. Vérifiez votre connexion puis réessayez.");
      setInfo(null);
    } finally {
      setEnCours(false);
      reinitialiser();
    }
  }, [router]);

  // Événements de session envoyés par la fenêtre Meta.
  useEffect(() => {
    if (!disponible) return;
    function gererMessage(event: MessageEvent) {
      let origine: URL;
      try {
        origine = new URL(event.origin);
      } catch {
        return;
      }
      if (origine.protocol !== "https:" || !(origine.hostname === "facebook.com" || origine.hostname.endsWith(".facebook.com"))) {
        return;
      }
      let data: { type?: string; event?: string; data?: Record<string, unknown> };
      try {
        data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (!data || data.type !== "WA_EMBEDDED_SIGNUP") return;
      const details = data.data ?? {};

      if (data.event === "CANCEL") {
        const etape = typeof details.current_step === "string" ? details.current_step : "";
        setErreur(
          `Connexion annulée${etape ? ` (étape : ${ETAPES_ANNULATION[etape] ?? etape.toLowerCase()})` : ""}. Vous pouvez recommencer quand vous voulez.`
        );
        setInfo(null);
        setEnCours(false);
        reinitialiser();
        return;
      }
      if (data.event === "ERROR") {
        const message = typeof details.error_message === "string" ? details.error_message : "";
        setErreur(`Meta a signalé une erreur${message ? ` : « ${message} »` : ""}. Corrigez puis recommencez.`);
        setInfo(null);
        setEnCours(false);
        reinitialiser();
        return;
      }
      if (typeof data.event === "string" && data.event.startsWith("FINISH")) {
        sessionRef.current = {
          evenement: data.event,
          wabaId: typeof details.waba_id === "string" ? details.waba_id : null,
          phoneNumberId: typeof details.phone_number_id === "string" ? details.phone_number_id : null,
        };
        void finaliserSiPret();
      }
    }
    window.addEventListener("message", gererMessage);
    return () => window.removeEventListener("message", gererMessage);
  }, [disponible, finaliserSiPret]);

  // Suivi automatique tant qu'une connexion est en cours.
  const suiviNecessaire = connexions.some(
    (c) => c.statut === "en_cours" || c.statut === "en_attente_verification" || c.synchro.suivi
  );
  useEffect(() => {
    if (!suiviNecessaire) return;
    const minuterie = window.setInterval(() => router.refresh(), 20_000);
    return () => window.clearInterval(minuterie);
  }, [suiviNecessaire, router]);

  // reprise : nouvel essai pour un numéro déjà connecté (synchronisation
  // Meta échouée ou délai de 24 h dépassé), avec son assistant ; les règles
  // ont déjà été acceptées. Un nouveau code Meta est nécessaire : le jeton
  // de la première connexion n'a pas été conservé.
  async function lancerMeta(reprise?: { assistantId: string }) {
    if (!META_APP_ID || !META_CONFIG_ID) return;
    if (reprise) {
      assistantRef.current = reprise.assistantId;
    } else {
      if (!assistantChoisi) {
        setErreur("Choisissez l'assistant qui répondra sur ce numéro.");
        return;
      }
      if (!reglesAcceptees) {
        setErreur("Lisez et acceptez les règles de la coexistence.");
        return;
      }
      assistantRef.current = assistantChoisi;
    }
    setErreur(null);
    setInfo(null);
    setEnCours(true);
    reinitialiser();
    try {
      await chargerSdkFacebook();
    } catch {
      setErreur("Impossible de charger Facebook. Désactivez un éventuel bloqueur de publicités puis réessayez.");
      setEnCours(false);
      return;
    }
    window.FB?.login(
      (response) => {
        const code = response.authResponse?.code;
        if (!code) {
          // Fenêtre fermée sans terminer (l'événement CANCEL, s'il arrive,
          // précise l'étape).
          setEnCours(false);
          if (!sessionRef.current) {
            setErreur((e) => e ?? "Connexion interrompue avant la fin. Vous pouvez recommencer.");
          }
          return;
        }
        codeRef.current = code;
        void finaliserSiPret();
        // Si l'événement de session n'arrive pas, on ne peut pas finaliser.
        window.setTimeout(() => {
          if (codeRef.current && !sessionRef.current && !envoiRef.current) {
            setErreur("Meta n'a pas renvoyé les informations du numéro. Recommencez la connexion.");
            setEnCours(false);
            reinitialiser();
          }
        }, 15_000);
      },
      {
        config_id: META_CONFIG_ID,
        auth_type: "rerequest",
        response_type: "code",
        override_default_response_type: true,
        extras: {
          setup: { solutionID: META_SOLUTION_ID },
          // Coexistence : le client garde l'application WhatsApp Business.
          featureType: "whatsapp_business_app_onboarding",
          sessionInfoVersion: "3",
        },
      }
    );
  }

  return (
    <div className="space-y-4">
      {connexions.length === 0 && (
        <p className="text-sm text-texte-secondaire">
          Aucun numéro connecté. Connectez votre numéro WhatsApp Business : vous continuez à utiliser
          l&apos;application sur votre téléphone, et votre assistant répond à vos clients.
        </p>
      )}

      {connexions.map((c) => (
        <CarteConnexion
          key={c.id}
          connexion={c}
          assistants={assistants}
          occupe={enCours}
          onReconnecter={
            disponible && (c.automatisationId || assistants[0])
              ? () => lancerMeta({ assistantId: c.automatisationId ?? assistants[0].id })
              : undefined
          }
        />
      ))}

      {erreur && (
        <p role="alert" className="rounded-lg bg-erreur-pastel/50 px-3 py-2 text-sm text-erreur-pastel-texte">
          {erreur}
        </p>
      )}
      {info && <p className="text-sm text-texte-secondaire">{info}</p>}

      {!disponible ? (
        <p className="text-sm text-texte-secondaire">La connexion WhatsApp sera bientôt disponible.</p>
      ) : !formulaireOuvert ? (
        <button
          type="button"
          onClick={() => {
            setFormulaireOuvert(true);
            setErreur(null);
          }}
          className="w-full rounded-lg bg-encre px-4 py-2.5 text-sm font-medium text-white hover:bg-encre-survol sm:w-auto"
        >
          {connexions.length > 0 ? "Connecter un autre numéro WhatsApp" : "Connecter mon WhatsApp"}
        </button>
      ) : (
        <div className="space-y-4 rounded-xl border border-bordure p-4">
          {assistants.length === 0 ? (
            <p className="text-sm text-texte-secondaire">
              Créez d&apos;abord un assistant (menu Assistants) : c&apos;est lui qui répondra sur ce numéro.
            </p>
          ) : (
            <div>
              <label htmlFor="assistant-whatsapp" className="mb-1 block text-sm font-medium text-encre">
                Assistant qui répondra sur ce numéro
              </label>
              <select
                id="assistant-whatsapp"
                value={assistantChoisi}
                onChange={(e) => setAssistantChoisi(e.target.value)}
                className="w-full rounded-lg border border-bordure bg-white px-3 py-2 text-base outline-none focus:border-bleu sm:max-w-sm sm:text-sm"
              >
                {assistants.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nom}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <p className="mb-2 text-sm font-medium text-encre">Règles de la coexistence</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-texte-secondaire">
              {REGLES_COEXISTENCE.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <label className="mt-3 flex items-start gap-2 text-sm text-encre">
              <input
                type="checkbox"
                checked={reglesAcceptees}
                onChange={(e) => setReglesAcceptees(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-encre"
              />
              J&apos;ai lu ces règles et je les accepte.
            </label>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => lancerMeta()}
              disabled={enCours || assistants.length === 0 || !reglesAcceptees}
              className="w-full rounded-lg bg-encre px-4 py-2.5 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50 sm:w-auto"
            >
              {enCours ? "Connexion en cours…" : "Continuer avec Facebook"}
            </button>
            <button
              type="button"
              onClick={() => {
                setFormulaireOuvert(false);
                setErreur(null);
              }}
              disabled={enCours}
              className="w-full rounded-lg border border-bordure px-4 py-2.5 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50 sm:w-auto"
            >
              Annuler
            </button>
          </div>
          <p className="text-xs text-texte-secondaire">
            Une fenêtre Meta s&apos;ouvre : choisissez votre entreprise et saisissez le numéro de votre
            application WhatsApp Business. Gardez l&apos;application ouverte sur votre téléphone pendant la
            connexion.
          </p>
        </div>
      )}
    </div>
  );
}

function CarteConnexion({
  connexion,
  assistants,
  occupe,
  onReconnecter,
}: {
  connexion: ConnexionWhatsapp;
  assistants: AssistantOption[];
  occupe: boolean;
  onReconnecter?: () => void;
}) {
  const router = useRouter();
  const [assistant, setAssistant] = useState(connexion.automatisationId ?? "");
  const [chargement, setChargement] = useState<"relance" | "assistant" | null>(null);
  const [message, setMessage] = useState<{ type: "succes" | "erreur"; texte: string } | null>(null);
  const libelle = LIBELLES_STATUT[connexion.statut];

  async function relancer() {
    setChargement("relance");
    setMessage(null);
    const resultat = await ecrireDashboard("whatsapp.relancer", { channelId: connexion.id });
    setChargement(null);
    if (!resultat.ok) setMessage({ type: "erreur", texte: resultat.error });
    router.refresh();
  }

  async function changerAssistant() {
    setChargement("assistant");
    setMessage(null);
    const resultat = await ecrireDashboard("whatsapp.changerAssistant", {
      channelId: connexion.id,
      automatisationId: assistant,
    });
    setChargement(null);
    setMessage(
      resultat.ok ? { type: "succes", texte: "Assistant mis à jour." } : { type: "erreur", texte: resultat.error }
    );
    router.refresh();
  }

  return (
    <div className="space-y-3 rounded-xl border border-bordure p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-texte-secondaire">Numéro connecté</p>
          <p className="font-medium text-encre">{connexion.numero ?? "—"}</p>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${libelle.classe}`}>{libelle.texte}</span>
      </div>

      {connexion.statut === "en_cours" && (
        <p className="text-sm text-texte-secondaire">
          Enregistrement chez notre opérateur : cela prend en général quelques minutes.
        </p>
      )}
      {connexion.derniereErreur && connexion.statut !== "en_ligne" && (
        <p className="text-sm text-erreur-pastel-texte">{connexion.derniereErreur}</p>
      )}

      {connexion.aReconnecter && onReconnecter && (
        <button
          type="button"
          onClick={onReconnecter}
          disabled={occupe}
          className="w-full rounded-lg bg-encre px-3 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50 sm:w-auto"
        >
          {occupe ? "Connexion en cours…" : "Reconnecter mon WhatsApp"}
        </button>
      )}

      {!connexion.aReconnecter && connexion.synchro.etat !== "non_requise" && connexion.synchro.message && (
        <div className="space-y-2">
          <p
            className={`text-sm ${
              connexion.synchro.etat === "ok" || connexion.synchro.etat === "prise_en_charge"
                ? "text-texte-secondaire"
                : "text-erreur-pastel-texte"
            }`}
          >
            {connexion.synchro.message}
          </p>
          {(connexion.synchro.etat === "erreur" || connexion.synchro.etat === "expiree") && onReconnecter && (
            <button
              type="button"
              onClick={onReconnecter}
              disabled={occupe}
              className="w-full rounded-lg bg-encre px-3 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50 sm:w-auto"
            >
              {occupe
                ? "Connexion en cours…"
                : connexion.synchro.etat === "expiree"
                  ? "Reconnecter mon WhatsApp"
                  : "Réessayer la synchronisation"}
            </button>
          )}
        </div>
      )}

      {assistants.length > 0 && connexion.statut !== "deconnecte" && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor={`assistant-${connexion.id}`} className="mb-1 block text-xs text-texte-secondaire">
              Assistant qui répond
            </label>
            <select
              id={`assistant-${connexion.id}`}
              value={assistant}
              onChange={(e) => setAssistant(e.target.value)}
              className="w-full rounded-lg border border-bordure bg-white px-3 py-2 text-base outline-none focus:border-bleu sm:text-sm"
            >
              {!assistant && <option value="">Choisir…</option>}
              {assistants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nom}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={changerAssistant}
            disabled={!assistant || assistant === connexion.automatisationId || chargement !== null}
            className="rounded-lg border border-bordure px-3 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50"
          >
            {chargement === "assistant" ? "Enregistrement…" : "Changer"}
          </button>
        </div>
      )}

      {connexion.autorisationMeta && connexion.autorisationMeta !== "valide" && connexion.statut !== "deconnecte" && !connexion.aReconnecter && (
        // Numéro déjà inscrit : relancer l'inscription complète ne renouvelle
        // rien (Meta le déclare « inéligible »). Explication seulement.
        <div className="rounded-lg bg-bleu-pale px-3 py-2">
          <p className="text-sm text-encre">{texteAutorisationMeta(connexion.autorisationMeta, connexion.mode)}</p>
        </div>
      )}

      {connexion.profilModifiable && <ProfilWhatsappBouton channelId={connexion.id} numero={connexion.numero} />}

      {(connexion.statut === "erreur" || connexion.statut === "hors_ligne") && !connexion.aReconnecter && (
        <button
          type="button"
          onClick={relancer}
          disabled={chargement !== null}
          className="w-full rounded-lg border border-bordure px-3 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50 sm:w-auto"
        >
          {chargement === "relance" ? "Nouvel essai…" : "Réessayer"}
        </button>
      )}

      {message && (
        <p className={`text-sm ${message.type === "erreur" ? "text-erreur" : "text-succes"}`}>{message.texte}</p>
      )}
    </div>
  );
}
