"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  LIBELLE_RAISON_PAUSE,
  LIBELLE_STATUT_CAMPAGNE,
  libelleCodeErreur,
  type Correspondances,
  type RaisonPause,
  type StatistiquesCampagne,
  type StatutCampagne,
} from "@/lib/campagnes/campagnes-commun";
import { LIBELLE_MOTIF_EXCLUSION, type MotifExclusion } from "@/lib/campagnes/segments-commun";
import { LIBELLE_CATEGORIE, type Categorie } from "@/lib/whatsapp/modeles-commun";
import { libelleCredits, libelleMontant } from "@/lib/credits/credits-commun";
import { formaterDateHeure } from "@/lib/fuseau";
import type { Recapitulatif } from "@/lib/campagnes/campagnes";
import { FormulaireCampagne } from "../FormulaireCampagne";
import type { lireDonneesFormulaire } from "../donnees";
import { afficherErreur, afficherSucces, demasquerElement, masquerElement, secoursDashboard, supprimerAvecAnnulation } from "@/components/ui";

type CampagneVue = {
  id: string;
  nom: string;
  statut: StatutCampagne;
  channelAccountId: string | null;
  modeleId: string | null;
  segmentId: string | null;
  variables: Correspondances;
  programmeeLe: string | null;
  demarreeLe: string | null;
  termineeLe: string | null;
  pauseRaison: RaisonPause | null;
  pauseDetail: string | null;
  testEnvoyeLe: string | null;
  testNumero: string | null;
  creditsEstimes: number | null;
  coutEstime: number | null;
  devise: string | null;
};

const champ = "w-full rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-bleu";
const boutonPrincipal = "rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-50";
const boutonSecondaire = "rounded-lg border border-bordure px-4 py-2 text-sm font-medium text-encre hover:bg-bordure/60 disabled:opacity-50";

export function DetailCampagne({
  campagne,
  statistiques,
  numeroProfil,
  formulaire,
  fuseau,
}: {
  campagne: CampagneVue;
  statistiques: StatistiquesCampagne | null;
  numeroProfil: string;
  formulaire: Awaited<ReturnType<typeof lireDonneesFormulaire>>;
  fuseau: string;
}) {
  return campagne.statut === "brouillon" ? (
    <Brouillon campagne={campagne} numeroProfil={numeroProfil} formulaire={formulaire} fuseau={fuseau} />
  ) : (
    <Suivi campagne={campagne} statistiques={statistiques} fuseau={fuseau} />
  );
}

function Brouillon({
  campagne,
  numeroProfil,
  formulaire,
  fuseau,
}: {
  campagne: CampagneVue;
  numeroProfil: string;
  formulaire: Awaited<ReturnType<typeof lireDonneesFormulaire>>;
  fuseau: string;
}) {
  const router = useRouter();
  const [edition, setEdition] = useState(false);
  const [recap, setRecap] = useState<Recapitulatif | null>(null);
  const [numeroTest, setNumeroTest] = useState(campagne.testNumero ?? numeroProfil);
  const [confirme, setConfirme] = useState(false);
  const [chargement, setChargement] = useState<string | null>(null);
  const setErreur = afficherErreur;
  const setInfo = afficherSucces;

  const charger = useCallback(async () => {
    setChargement("recap");
    const r = await ecrireDashboard<Recapitulatif>("campagne.recapitulatif", { id: campagne.id });
    setChargement(null);
    if (r.ok) setRecap(r.data);
    else afficherErreur(r.error);
  }, [campagne.id]);

  useEffect(() => {
    // Le récapitulatif est recalculé à chaque visite (contacts, accords et
    // limite d'envoi ont pu changer).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void charger();
  }, [charger, campagne.testEnvoyeLe, campagne.programmeeLe, campagne.modeleId, campagne.segmentId]);

  async function tester() {
    setChargement("test");
    setErreur(null);
    setInfo(null);
    const r = await ecrireDashboard<{ numero: string }>("campagne.tester", { id: campagne.id, numero: numeroTest });
    setChargement(null);
    if (!r.ok) setErreur(r.error);
    else {
      setInfo(`Test envoyé au ${r.data.numero}. Vérifiez le message sur votre téléphone avant de lancer la campagne.`);
      router.refresh();
    }
  }

  async function lancer() {
    setChargement("lancer");
    setErreur(null);
    const r = await ecrireDashboard("campagne.confirmer", { id: campagne.id, confirmation: confirme });
    setChargement(null);
    if (!r.ok) setErreur(r.error);
    else router.refresh();
  }

  // Brouillon retiré de la liste tout de suite, supprimé au bout de 6 s sauf
  // « Annuler » (retour sur la liste des campagnes).
  function supprimer() {
    supprimerAvecAnnulation({
      message: `Brouillon « ${campagne.nom} » supprimé`,
      masquer: () => {
        masquerElement(campagne.id);
        router.push("/dashboard/campagnes");
      },
      restaurer: () => demasquerElement(campagne.id),
      executer: () => ecrireDashboard("campagne.supprimer", { id: campagne.id }),
      envoiDeSecours: secoursDashboard("campagne.supprimer", { id: campagne.id }),
      apres: () => {
        router.refresh();
        setTimeout(() => demasquerElement(campagne.id), 1500);
      },
    });
  }

  if (edition) {
    return <FormulaireCampagne {...formulaire} campagne={campagne} onFermer={() => setEdition(false)} />;
  }

  const motifs = recap ? (Object.keys(recap.exclus) as MotifExclusion[]) : [];
  const testFait = !!campagne.testEnvoyeLe;

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-encre">1. Récapitulatif</h2>
          <div className="flex gap-2">
            <button type="button" onClick={() => setEdition(true)} className={boutonSecondaire}>
              Modifier
            </button>
            <button type="button" onClick={supprimer} className="rounded-lg px-3 py-2 text-sm text-erreur hover:bg-erreur-pastel">
              Supprimer
            </button>
          </div>
        </div>
        <p className="text-sm text-texte-secondaire">
          Envoi : {campagne.programmeeLe ? `le ${formaterDateHeure(campagne.programmeeLe, fuseau)}` : "dès la confirmation"}
        </p>
        {!recap && chargement === "recap" && <p className="text-sm text-texte-secondaire">Calcul en cours…</p>}
        {recap && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Chiffre libelle="Contacts retenus" valeur={recap.retenus} />
              <Chiffre libelle="Contacts exclus" valeur={motifs.reduce((n, m) => n + recap.exclus[m], 0)} />
              <Chiffre libelle="Coût estimé" valeur={libelleMontant(recap.estimation.cout, recap.estimation.devise)} />
              <Chiffre libelle="Crédits" valeur={libelleCredits(recap.estimation.credits)} />
            </div>
            <ul className="text-texte-secondaire">
              {motifs.map((m) =>
                recap.exclus[m] > 0 ? (
                  <li key={m}>
                    Exclus — {LIBELLE_MOTIF_EXCLUSION[m]} : {recap.exclus[m]}
                  </li>
                ) : null
              )}
            </ul>
            <p className="text-encre">
              Catégorie retenue par Meta : <strong>{LIBELLE_CATEGORIE[recap.categorie as Categorie] ?? recap.categorie}</strong> (c&apos;est elle qui
              fixe le prix).
            </p>
            <p className="text-texte-secondaire">
              Limite d&apos;envoi du numéro : {recap.limite.limite.toLocaleString("fr-FR")} destinataires par 24 h
              {recap.limite.connue ? "" : " (non lue chez Twilio, valeur prudente)"} · déjà utilisés : {recap.limite.utilisee} · disponibles :{" "}
              {recap.limite.disponible}
              {recap.limite.qualite ? ` · note de qualité : ${recap.limite.qualite}` : ""}.
              {recap.joursEstimes > 1 ? ` L'envoi s'étalera sur environ ${recap.joursEstimes} jours.` : ""}
            </p>
            {recap.credits.mode === "actif" && !recap.credits.suffisant && (
              <p className="rounded-lg bg-erreur-pastel p-2 text-erreur-pastel-texte">
                Solde insuffisant ({libelleCredits(recap.credits.solde)}) : rechargez vos crédits avant de lancer la campagne.
              </p>
            )}
            {recap.estimation.sansTarif > 0 && (
              <p className="text-xs text-texte-secondaire">{recap.estimation.sansTarif} destinataire(s) dans un pays sans tarif : coût estimé avec le tarif par défaut.</p>
            )}
            {recap.apercu && (
              <div className="rounded-lg bg-brume p-3">
                <p className="mb-1 text-xs font-medium text-texte-secondaire">Aperçu pour le premier contact</p>
                <p className="whitespace-pre-wrap text-encre">{recap.apercu}</p>
              </div>
            )}
            <button type="button" onClick={charger} disabled={chargement !== null} className="text-xs text-texte-secondaire underline">
              Recalculer
            </button>
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4 sm:p-6">
        <h2 className="text-base font-semibold text-encre">2. Envoyer un test à mon numéro</h2>
        <p className="text-sm text-texte-secondaire">Obligatoire : vérifiez le message tel que vos contacts le recevront. Un test est facturé comme un message.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input value={numeroTest} onChange={(e) => setNumeroTest(e.target.value)} className={`${champ} sm:max-w-xs`} placeholder="+221771234567" inputMode="tel" />
          <button type="button" onClick={tester} disabled={chargement !== null || !numeroTest.trim()} className={boutonSecondaire}>
            {chargement === "test" ? "Envoi…" : testFait ? "Renvoyer un test" : "Envoyer le test"}
          </button>
        </div>
        {testFait && <p className="text-sm text-succes">Test envoyé le {formaterDateHeure(campagne.testEnvoyeLe!, fuseau)}.</p>}
      </section>

      <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4 sm:p-6">
        <h2 className="text-base font-semibold text-encre">3. Lancer la campagne</h2>
        <label className="flex items-start gap-2 text-sm text-encre">
          <input type="checkbox" checked={confirme} onChange={(e) => setConfirme(e.target.checked)} className="mt-0.5" disabled={!testFait} />
          <span>
            J&apos;ai vérifié le test et je confirme l&apos;envoi à {recap ? recap.retenus : "…"} contact(s) qui ont donné leur accord
            {recap ? `, pour un coût estimé de ${libelleMontant(recap.estimation.cout, recap.estimation.devise)} (${libelleCredits(recap.estimation.credits)})` : ""}.
          </span>
        </label>
        <button type="button" onClick={lancer} disabled={!testFait || !confirme || chargement !== null || !recap || recap.retenus === 0} className={boutonPrincipal}>
          {chargement === "lancer" ? "Lancement…" : campagne.programmeeLe ? "Programmer la campagne" : "Lancer la campagne"}
        </button>
        {!testFait && <p className="text-xs text-texte-secondaire">Envoyez d&apos;abord un test.</p>}
      </section>

    </div>
  );
}

function Chiffre({ libelle, valeur }: { libelle: string; valeur: string | number }) {
  return (
    <div className="rounded-lg bg-brume p-3">
      <p className="text-xs text-texte-secondaire">{libelle}</p>
      <p className="text-lg font-semibold text-encre">{valeur}</p>
    </div>
  );
}

function Suivi({ campagne, statistiques: s, fuseau }: { campagne: CampagneVue; statistiques: StatistiquesCampagne | null; fuseau: string }) {
  const router = useRouter();
  const [chargement, setChargement] = useState(false);
  const setErreur = afficherErreur;

  // Actualisation pendant l'envoi.
  useEffect(() => {
    if (campagne.statut !== "en_cours" && campagne.statut !== "programmee") return;
    const t = setInterval(() => router.refresh(), 30_000);
    return () => clearInterval(t);
  }, [campagne.statut, router]);

  async function agir(action: string, confirmation?: string) {
    if (confirmation && !window.confirm(confirmation)) return;
    setChargement(true);
    setErreur(null);
    const r = await ecrireDashboard(action, { id: campagne.id });
    setChargement(false);
    if (!r.ok) setErreur(r.error);
    else router.refresh();
  }

  const codes = s ? Object.entries(s.codes_erreur) : [];
  const motifs = s ? Object.entries(s.motifs_exclusion) : [];

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full bg-bordure px-3 py-1 text-xs font-medium text-encre">{LIBELLE_STATUT_CAMPAGNE[campagne.statut]}</span>
          <div className="flex flex-wrap gap-2">
            {(campagne.statut === "en_cours" || campagne.statut === "programmee") && (
              <button type="button" disabled={chargement} onClick={() => agir("campagne.pause")} className={boutonSecondaire}>
                Pause
              </button>
            )}
            {campagne.statut === "en_pause" && (
              <button type="button" disabled={chargement} onClick={() => agir("campagne.reprendre")} className={boutonPrincipal}>
                Reprendre
              </button>
            )}
            {["programmee", "en_cours", "en_pause"].includes(campagne.statut) && (
              <button
                type="button"
                disabled={chargement}
                onClick={() => agir("campagne.annuler", "Annuler la campagne ? Les messages déjà partis ne sont pas rappelés.")}
                className="rounded-lg px-3 py-2 text-sm text-erreur hover:bg-erreur-pastel"
              >
                Annuler
              </button>
            )}
          </div>
        </div>
        {campagne.statut === "en_pause" && campagne.pauseRaison && (
          <p className="rounded-lg bg-attention-pastel p-2 text-sm text-attention-pastel-texte">
            {LIBELLE_RAISON_PAUSE[campagne.pauseRaison]}
            {campagne.pauseDetail ? ` — ${campagne.pauseDetail}` : ""}
          </p>
        )}
        <p className="text-sm text-texte-secondaire">
          {campagne.programmeeLe && campagne.statut === "programmee" ? `Départ prévu le ${formaterDateHeure(campagne.programmeeLe, fuseau)}. ` : ""}
          {campagne.demarreeLe ? `Démarrée le ${formaterDateHeure(campagne.demarreeLe, fuseau)}. ` : ""}
          {campagne.termineeLe ? `Terminée le ${formaterDateHeure(campagne.termineeLe, fuseau)}.` : ""}
        </p>
      </section>

      {s && (
        <section className="space-y-3 rounded-lg border border-bordure bg-carte p-4 sm:p-6">
          <h2 className="text-base font-semibold text-encre">Statistiques</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Chiffre libelle="Ciblés" valeur={s.cibles} />
            <Chiffre libelle="Exclus" valeur={s.exclus} />
            <Chiffre libelle="Envoyés" valeur={s.envoyes} />
            <Chiffre libelle="En attente" valeur={s.en_attente} />
            <Chiffre libelle="Délivrés" valeur={s.livres} />
            <Chiffre libelle="Lus" valeur={s.lus} />
            <Chiffre libelle="Échecs" valeur={s.echecs} />
            <Chiffre libelle="Réponses" valeur={s.reponses} />
            <Chiffre libelle="Désinscriptions (STOP)" valeur={s.desinscriptions} />
            <Chiffre libelle="Exclus pendant l'envoi" valeur={s.exclus_a_l_envoi} />
            <Chiffre
              libelle={s.cout_definitif ? "Coût réel" : "Coût (estimation en cours)"}
              valeur={libelleMontant(s.cout_reel ?? campagne.coutEstime ?? 0, campagne.devise ?? "USD")}
            />
            <Chiffre libelle="Crédits estimés" valeur={libelleCredits(campagne.creditsEstimes ?? 0)} />
          </div>
          {motifs.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-encre">Motifs d&apos;exclusion</h3>
              <ul className="text-sm text-texte-secondaire">
                {motifs.map(([m, n]) => (
                  <li key={m}>
                    {LIBELLE_MOTIF_EXCLUSION[m as MotifExclusion] ?? m} : {n}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {codes.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-encre">Motifs d&apos;échec</h3>
              <ul className="text-sm text-texte-secondaire">
                {codes.map(([c, n]) => (
                  <li key={c}>
                    {libelleCodeErreur(c)} : {n}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-texte-secondaire">Les réponses arrivent dans la boîte de réception avec l&apos;étiquette de la campagne.</p>
        </section>
      )}
    </div>
  );
}
