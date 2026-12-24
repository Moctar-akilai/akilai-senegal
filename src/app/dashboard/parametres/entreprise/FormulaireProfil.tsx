"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Bouton, Champ, ListeDeroulante } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { SelecteurFuseau, useFuseauAppareil } from "@/components/SelecteurFuseau";
import { fuseauProposeCompte, PAYS_COMPTE } from "@/lib/fuseaux-iana";
import { SecteurVerrouille } from "./DemandeChangementSecteur";
import {
  LANGUES,
  libelleSecteur,
  MAX_LANGUE_AUTRE,
  MAX_SECTEUR_AUTRE,
  MAX_SITE_WEB,
  OBJECTIFS,
  SECTEURS,
  TAILLES,
  type ProfilEntreprise,
} from "@/lib/entreprise/profil-commun";

// ============================================================================
// Formulaire du profil de l'entreprise, en deux usages :
// - « accueil » : questionnaire de première connexion, deux écrans
//   (l'entreprise, puis les objectifs et les langues), bouton « Passer » ;
// - « parametres » : Paramètres → Profil de l'entreprise, un seul écran.
// ============================================================================

type Etat = {
  secteur_code: string;
  secteur_autre: string;
  taille: string;
  site_web: string;
  objectifs: string[];
  langues: string[];
  langue_autre: string;
  pays: string;
  // Fuseau du compte (questionnaire d'accueil seulement) ; vide = proposé.
  fuseau: string;
};

function etatInitial(p: ProfilEntreprise): Etat {
  return {
    secteur_code: p.secteur_code ?? "",
    secteur_autre: p.secteur_code === "autre" ? (p.secteur_libelle ?? "") : "",
    taille: p.taille ?? "",
    site_web: p.site_web ?? "",
    objectifs: [...p.objectifs],
    langues: [...p.langues],
    langue_autre: p.langue_autre ?? "",
    pays: p.pays ?? "",
    fuseau: "",
  };
}

// Choix sous forme de pastilles cliquables (plusieurs ou un seul).
function Choix({ actif, onClick, children }: { actif: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={actif}
      className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors lg:min-h-10 ${
        actif ? "border-encre bg-encre text-white" : "border-bordure-forte bg-carte text-encre hover:bg-brume"
      }`}
    >
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${actif ? "border-white bg-white text-encre" : "border-bordure-forte"}`}
        aria-hidden="true"
      >
        {actif && <Check className="h-3 w-3" strokeWidth={3} />}
      </span>
      {children}
    </button>
  );
}

function Groupe({ titre, aide, children }: { titre: string; aide?: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-1.5 block text-sm font-medium text-encre">{titre}</legend>
      {aide && <p className="-mt-0.5 mb-2 text-xs text-texte-secondaire">{aide}</p>}
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
}

function basculer(liste: string[], code: string) {
  return liste.includes(code) ? liste.filter((c) => c !== code) : [...liste, code];
}

export function FormulaireProfil({ profil, mode, telephone = null }: { profil: ProfilEntreprise; mode: "accueil" | "parametres"; telephone?: string | null }) {
  const router = useRouter();
  const [etat, setEtat] = useState<Etat>(() => etatInitial(profil));
  // Secteur déjà choisi : verrouillé (seul AkilAI peut le changer).
  const secteurVerrouille = !!profil.secteur_code;
  const appareil = useFuseauAppareil();
  // Fuseau proposé d'après le pays (puis le téléphone, puis l'appareil) ;
  // remplacé par le choix du client s'il en fait un.
  const fuseauPropose = fuseauProposeCompte({ pays: etat.pays || null, telephone, navigateur: appareil });
  const fuseau = etat.fuseau || fuseauPropose;
  const [ecran, setEcran] = useState<1 | 2>(1);
  const [envoi, setEnvoi] = useState<"enregistrer" | "passer" | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enregistre, setEnregistre] = useState(false);

  const maj = (partiel: Partial<Etat>) => {
    setEtat((e) => ({ ...e, ...partiel }));
    setEnregistre(false);
  };

  async function enregistrer() {
    setErreur(null);
    setEnvoi("enregistrer");
    const res = await ecrireDashboard("entreprise.enregistrerProfil", { ...etat, fuseau: mode === "accueil" ? fuseau : undefined });
    setEnvoi(null);
    if (!res.ok) {
      setErreur(res.error);
      // Le secteur ou le site sont sur le premier écran.
      if (mode === "accueil") setEcran(1);
      return;
    }
    if (mode === "accueil") {
      router.replace("/dashboard");
      router.refresh();
    } else {
      setEnregistre(true);
      router.refresh();
    }
  }

  async function passer() {
    setErreur(null);
    setEnvoi("passer");
    const res = await ecrireDashboard("entreprise.passerQuestionnaire");
    setEnvoi(null);
    if (!res.ok) {
      setErreur(res.error);
      return;
    }
    router.replace("/dashboard");
    router.refresh();
  }

  const champsPays = (
    <div className="space-y-5">
      <ListeDeroulante label="Pays de votre entreprise" value={etat.pays} onChange={(e) => maj({ pays: e.target.value, fuseau: "" })}>
        <option value="">Choisir un pays</option>
        {PAYS_COMPTE.map((p) => (
          <option key={p.code} value={p.code}>
            {p.nom}
          </option>
        ))}
      </ListeDeroulante>
      {mode === "accueil" && (
        <div>
          <p className="mb-1.5 text-sm font-medium text-encre">Fuseau horaire</p>
          <SelecteurFuseau valeur={fuseau} propose={null} onChange={(f) => maj({ fuseau: f })} />
          <p className="mt-1 text-xs text-texte-secondaire">Proposé d&apos;après votre pays. Il sert à l&apos;agenda, aux campagnes, aux rappels et aux publications programmées.</p>
        </div>
      )}
    </div>
  );

  const champsEntreprise = (
    <div className="space-y-5">
      {champsPays}
      {secteurVerrouille ? (
        <SecteurVerrouille code={profil.secteur_code!} libelle={profil.secteur_libelle || libelleSecteur(profil.secteur_code) || ""} />
      ) : (
        <div>
          <ListeDeroulante label="Secteur d'activité" value={etat.secteur_code} onChange={(e) => maj({ secteur_code: e.target.value })}>
            <option value="">Choisir un secteur</option>
            {SECTEURS.map((s) => (
              <option key={s.code} value={s.code}>
                {s.libelle}
              </option>
            ))}
          </ListeDeroulante>
          <p className="mt-1 text-xs text-texte-secondaire">Il se choisit une seule fois : il prépare vos assistants selon votre métier.</p>
        </div>
      )}
      {!secteurVerrouille && etat.secteur_code === "autre" && (
        <Champ
          label="Votre secteur"
          value={etat.secteur_autre}
          maxLength={MAX_SECTEUR_AUTRE}
          onChange={(e) => maj({ secteur_autre: e.target.value })}
          placeholder="Exemple : librairie, agriculture…"
          required
        />
      )}
      <Groupe titre="Taille de l'entreprise">
        {TAILLES.map((t) => (
          <Choix key={t.code} actif={etat.taille === t.code} onClick={() => maj({ taille: etat.taille === t.code ? "" : t.code })}>
            {t.libelle}
          </Choix>
        ))}
      </Groupe>
      <Champ
        label="Site web ou page principale (facultatif)"
        value={etat.site_web}
        maxLength={MAX_SITE_WEB}
        inputMode="url"
        autoComplete="url"
        onChange={(e) => maj({ site_web: e.target.value })}
        placeholder="monentreprise.sn ou lien de votre page Facebook"
      />
    </div>
  );

  const champsObjectifs = (
    <div className="space-y-5">
      <Groupe titre="Vos objectifs" aide="Plusieurs choix possibles.">
        {OBJECTIFS.map((o) => (
          <Choix key={o.code} actif={etat.objectifs.includes(o.code)} onClick={() => maj({ objectifs: basculer(etat.objectifs, o.code) })}>
            {o.libelle}
          </Choix>
        ))}
      </Groupe>
      <Groupe titre="Langues de vos clients" aide="Plusieurs choix possibles.">
        {LANGUES.map((l) => (
          <Choix key={l.code} actif={etat.langues.includes(l.code)} onClick={() => maj({ langues: basculer(etat.langues, l.code) })}>
            {l.libelle}
          </Choix>
        ))}
      </Groupe>
      {etat.langues.includes("autre") && (
        <Champ
          label="Autre langue"
          value={etat.langue_autre}
          maxLength={MAX_LANGUE_AUTRE}
          onChange={(e) => maj({ langue_autre: e.target.value })}
          placeholder="Exemple : pulaar, sérère, arabe…"
        />
      )}
    </div>
  );

  const messageErreur = erreur && (
    <p role="alert" className="rounded-lg bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte">
      {erreur}
    </p>
  );

  if (mode === "parametres") {
    return (
      <form
        className="space-y-8"
        onSubmit={(e) => {
          e.preventDefault();
          void enregistrer();
        }}
      >
        {champsEntreprise}
        <div className="border-t border-bordure pt-6">{champsObjectifs}</div>
        {messageErreur}
        <div className="flex flex-wrap items-center gap-3">
          <Bouton type="submit" disabled={envoi !== null}>
            {envoi ? "Enregistrement…" : "Enregistrer"}
          </Bouton>
          {enregistre && (
            <p role="status" className="text-sm text-succes-pastel-texte">
              Profil enregistré.
            </p>
          )}
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ecran === 1) setEcran(2);
        else void enregistrer();
      }}
    >
      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-texte-secondaire">Étape {ecran} sur 2</p>
      <div className="mb-6 flex gap-1.5" aria-hidden="true">
        <span className="h-1 flex-1 rounded-full bg-encre" />
        <span className={`h-1 flex-1 rounded-full ${ecran === 2 ? "bg-encre" : "bg-bordure"}`} />
      </div>
      <h2 className="font-display text-xl font-semibold text-encre">{ecran === 1 ? "Votre entreprise" : "Vos objectifs"}</h2>
      <p className="mb-6 mt-1 text-sm text-texte-secondaire">
        {ecran === 1
          ? "Quelques informations pour adapter Akilai à votre activité."
          : "Dites-nous ce que vous attendez d'Akilai et dans quelles langues vos clients vous écrivent."}
      </p>

      {ecran === 1 ? champsEntreprise : champsObjectifs}

      {messageErreur && <div className="mt-5">{messageErreur}</div>}

      <div className="mt-8 flex flex-col-reverse gap-3 border-t border-bordure pt-5 sm:flex-row sm:items-center sm:justify-between">
        <Bouton variante="discret" onClick={() => void passer()} disabled={envoi !== null}>
          {envoi === "passer" ? "Un instant…" : "Passer"}
        </Bouton>
        <div className="flex flex-col-reverse gap-3 sm:flex-row">
          {ecran === 2 && (
            <Bouton variante="secondaire" onClick={() => setEcran(1)} disabled={envoi !== null}>
              Retour
            </Bouton>
          )}
          <Bouton type="submit" disabled={envoi !== null}>
            {ecran === 1 ? "Continuer" : envoi === "enregistrer" ? "Enregistrement…" : "Terminer"}
          </Bouton>
        </div>
      </div>
    </form>
  );
}
