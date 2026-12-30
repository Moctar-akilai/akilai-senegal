"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherMessage, Bouton, Carte, Champ, EnTeteCarte, Modale, Pastille, useEtatAction } from "@/components/ui";
import { DEFINITIONS_PAIEMENT, FOURNISSEURS_PAIEMENT, LIBELLE_NOTIFICATION, type Fournisseur, type ModeNotification } from "@/lib/restaurant/paiements/paiements-commun";

// Connexion du compte de paiement d'un établissement (R1-c) : Stripe
// (clé restreinte), Flutterwave (clé secrète + hash), PayDunya (trois clés).
// Les clés partent une seule fois vers le serveur, qui les vérifie auprès du
// fournisseur puis les chiffre ; elles ne reviennent jamais au navigateur
// (seul un aperçu masqué est affiché).

export type CompteAffiche = {
  fournisseur: Fournisseur;
  mode_test: boolean;
  cle_apercu: string | null;
  notification: ModeNotification;
  statut: "connecte" | "erreur";
  derniere_erreur: string | null;
  verifie_le: string | null;
  url_notification: string;
  publiable_apercu?: string | null;
};

export function BoutonCopier({ texte }: { texte: string }) {
  const [copie, setCopie] = useState(false);
  return (
    <Bouton
      variante="secondaire"
      taille="petit"
      icone={copie ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      onClick={async () => {
        await navigator.clipboard.writeText(texte).catch(() => undefined);
        setCopie(true);
        setTimeout(() => setCopie(false), 2000);
      }}
    >
      {copie ? "Copiée" : "Copier"}
    </Bouton>
  );
}

function BandeauTest() {
  return (
    <div role="note" className="rounded-lg border border-attention bg-attention-pastel px-3 py-2 text-sm text-attention-pastel-texte">
      <strong className="font-semibold">Mode test.</strong> Les clients voient une page de paiement d&apos;essai : aucun vrai paiement n&apos;est encaissé. Connectez vos clés de production pour encaisser réellement.
    </div>
  );
}

export function ConnexionPaiement({ etablissementId, devise, compte, urlsNotification, module = "restaurant" }: { module?: "restaurant" | "commerce"; etablissementId: string; devise: "XOF" | "EUR"; compte: CompteAffiche | null; urlsNotification: Record<Fournisseur, string> }) {
  const router = useRouter();
  const possibles = FOURNISSEURS_PAIEMENT.filter((f) => DEFINITIONS_PAIEMENT[f].devises.includes(devise));
  const [choix, setChoix] = useState<Fournisseur>(possibles.includes(devise === "EUR" ? "stripe" : "paydunya") ? (devise === "EUR" ? "stripe" : "paydunya") : possibles[0]);
  const [cles, setCles] = useState<Record<string, string>>({});
  const [occupe, setOccupe] = useState(false);
  const etatOccupe = useEtatAction(occupe);
  const setMessage = afficherMessage;
  const [confirmer, setConfirmer] = useState(false);
  const def = DEFINITIONS_PAIEMENT[choix];

  async function connecter() {
    setOccupe(true);
    setMessage(null);
    const r = await ecrireDashboard<{ notification: ModeNotification }>(`${module}.paiement.connecter`, { etablissement_id: etablissementId, fournisseur: choix, cles });
    setOccupe(false);
    if (!r.ok) return setMessage({ ok: false, texte: r.error });
    setCles({});
    setMessage({ ok: true, texte: `${def.nom} est connecté.` });
    router.refresh();
  }

  async function deconnecter() {
    setOccupe(true);
    const r = await ecrireDashboard(`${module}.paiement.deconnecter`, { etablissement_id: etablissementId });
    setOccupe(false);
    setConfirmer(false);
    setMessage(r.ok ? { ok: true, texte: "Compte déconnecté : les clés ont été effacées." } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  if (compte) {
    const d = DEFINITIONS_PAIEMENT[compte.fournisseur];
    return (
      <Carte>
        <EnTeteCarte
          titre="Paiement en ligne"
          description="L'argent est encaissé directement sur votre compte : il ne passe jamais par AkilAI."
          action={
            <Bouton variante="danger" taille="petit" onClick={() => setConfirmer(true)} disabled={occupe}>
              Déconnecter
            </Bouton>
          }
        />
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-lg font-semibold text-encre">{d.nom}</span>
            <Pastille ton={compte.statut === "erreur" ? "erreur" : "succes"}>{compte.statut === "erreur" ? "À vérifier" : "Connecté"}</Pastille>
            {compte.mode_test && <Pastille ton="attention">Mode test</Pastille>}
          </div>
          {compte.mode_test && <BandeauTest />}
          {compte.statut === "erreur" && compte.derniere_erreur && (
            <p role="alert" className="rounded-lg border border-erreur bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte">
              {compte.derniere_erreur} Reconnectez le compte avec une nouvelle clé si besoin.
            </p>
          )}
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-texte-secondaire">Clé</dt>
              <dd className="font-mono text-encre">{compte.cle_apercu ?? "••••"}</dd>
            </div>
            <div>
              <dt className="text-xs text-texte-secondaire">Moyens proposés au client</dt>
              <dd className="text-encre">{d.moyens}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-texte-secondaire">Confirmation des paiements</dt>
              <dd className="text-encre">{LIBELLE_NOTIFICATION[compte.notification]}</dd>
            </div>
          </dl>
          {compte.fournisseur === "flutterwave" && (
            <div className="rounded-lg bg-brume p-3 text-sm">
              <p className="text-texte-secondaire">Adresse de notification à garder dans Flutterwave (Settings → Webhooks) :</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="min-w-0 break-all text-xs text-encre">{compte.url_notification}</code>
                <BoutonCopier texte={compte.url_notification} />
              </div>
            </div>
          )}
          {compte.fournisseur === "stripe" && <ClePubliable etablissementId={etablissementId} apercu={compte.publiable_apercu ?? null} test={compte.mode_test} />}
          <a href={d.tableau} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
            Ouvrir le tableau de bord {d.nom} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
        <Modale
          ouvert={confirmer}
          titre={`Déconnecter ${d.nom} ?`}
          description="Les clés sont effacées et l'assistant n'enverra plus de lien de paiement. Les liens déjà envoyés ne seront plus vérifiés : les commandes concernées seront annulées à l'expiration de leur lien. L'historique des paiements est gardé."
          onFermer={() => setConfirmer(false)}
          actions={
            <>
              <Bouton variante="secondaire" onClick={() => setConfirmer(false)}>
                Annuler
              </Bouton>
              <Bouton variante="danger" onClick={deconnecter} etat={etatOccupe} libelleEncours="Déconnexion…" libelleSucces="Déconnecté">
                Déconnecter
              </Bouton>
            </>
          }
        />
      </Carte>
    );
  }

  const complet = def.champs.every((c) => c.facultatif || (cles[c.cle] ?? "").trim());
  const test = choix === "stripe" ? /^rk_test_/.test(cles.cle ?? "") : choix === "flutterwave" ? /^FLWSECK_TEST-/.test(cles.cle ?? "") : /^test_/.test(cles.prive ?? "");
  return (
    <Carte>
      <EnTeteCarte titre="Paiement en ligne" description="Connectez le compte de paiement de cet établissement : l'assistant enverra au client un lien au montant exact de sa commande. L'argent est encaissé directement sur votre compte, il ne passe jamais par AkilAI." />
      <div className="space-y-5">
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-encre">Votre prestataire</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {FOURNISSEURS_PAIEMENT.map((f) => {
              const x = DEFINITIONS_PAIEMENT[f];
              const ok = possibles.includes(f);
              return (
                <label
                  key={f}
                  className={`flex flex-col gap-1 rounded-lg border p-3 ${choix === f ? "border-encre bg-brume" : "border-bordure"} ${ok ? "cursor-pointer hover:border-bordure-forte" : "opacity-50"}`}
                  title={ok ? undefined : `${x.nom} n'accepte pas la devise de cet établissement.`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="fournisseur"
                      className="h-4 w-4 accent-encre"
                      checked={choix === f}
                      disabled={!ok}
                      onChange={() => {
                        setChoix(f);
                        setCles({});
                        setMessage(null);
                      }}
                    />
                    <span className="text-sm font-medium text-encre">{x.nom}</span>
                  </span>
                  <span className="text-xs text-texte-secondaire">{x.zone}</span>
                  <span className="text-xs text-texte-secondaire">{x.moyens}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <section aria-labelledby="guide-paiement" className="rounded-lg border border-bordure bg-brume p-4">
          <h3 id="guide-paiement" className="text-sm font-semibold text-encre">
            {def.guide.titre}
          </h3>
          <ol className="mt-3 space-y-2">
            {def.guide.etapes.map((etape, i) => (
              <li key={i} className="flex gap-3 text-sm text-encre">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-bordure-forte bg-carte text-xs font-semibold tabular-nums">{i + 1}</span>
                <span className="min-w-0 pt-0.5">{etape}</span>
              </li>
            ))}
          </ol>
          {choix === "flutterwave" && (
            <div className="mt-4 rounded-lg border border-bordure bg-carte p-3">
              <p className="text-xs text-texte-secondaire">Adresse de notification à coller dans Flutterwave :</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="min-w-0 break-all text-xs text-encre">{urlsNotification.flutterwave}</code>
                <BoutonCopier texte={urlsNotification.flutterwave} />
              </div>
            </div>
          )}
          <a href={def.tableau} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
            Ouvrir {def.nom} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </section>

        <form
          className="space-y-3"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            if (complet && !occupe) connecter();
          }}
        >
          {def.champs.map((c) => (
            <Champ
              key={c.cle}
              label={c.facultatif ? `${c.libelle} (recommandée)` : c.libelle}
              aide={c.aide}
              type={c.secret ? "password" : "text"}
              autoComplete="off"
              spellCheck={false}
              placeholder={c.placeholder}
              value={cles[c.cle] ?? ""}
              onChange={(e) => setCles({ ...cles, [c.cle]: e.target.value })}
            />
          ))}
          {test && <BandeauTest />}
          <p className="text-xs text-texte-secondaire">Vos clés sont vérifiées auprès de {def.nom}, puis chiffrées. Elles ne seront plus jamais affichées en entier.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Bouton type="submit" disabled={!complet || occupe} etat={etatOccupe} libelleEncours="Vérification…" libelleSucces="Connecté">
              Vérifier et connecter
            </Bouton>
          </div>
        </form>
      </div>
    </Carte>
  );
}

// Page de paiement AkilAI (migration 075) : avec la clé publiable, le client
// paie dans la page AkilAI (formulaire Stripe intégré) ; sans elle, sur la
// page Stripe. La clé publiable n'est pas secrète, mais elle est vérifiée
// (même compte, même mode que la clé restreinte).
function ClePubliable({ etablissementId, apercu, test }: { etablissementId: string; apercu: string | null; test: boolean }) {
  const router = useRouter();
  const [valeur, setValeur] = useState("");
  const [occupe, setOccupe] = useState(false);
  const etatOccupe = useEtatAction(occupe);
  const [remplacer, setRemplacer] = useState(false);

  async function enregistrer(publiable: string) {
    setOccupe(true);
    const r = await ecrireDashboard<{ wallets: "ok" | "autorisation" | "erreur" | "aucun" }>(`${module}.paiement.clePubliable`, { etablissement_id: etablissementId, publiable });
    setOccupe(false);
    if (!r.ok) return afficherMessage({ ok: false, texte: r.error });
    setValeur("");
    setRemplacer(false);
    const w = r.data.wallets;
    afficherMessage({
      ok: true,
      texte:
        w === "aucun"
          ? "Clé publiable retirée : vos clients paieront sur la page Stripe"
          : w === "ok"
            ? "Clé publiable enregistrée : formulaire de paiement intégré, avec Apple Pay et Google Pay"
            : "Clé publiable enregistrée. Apple Pay et Google Pay : ajoutez l'autorisation « Payment Method Domains : Écriture » à la clé restreinte, puis enregistrez de nouveau la clé publiable",
    });
    router.refresh();
  }

  const formulaire = (
    <form
      className="mt-2 space-y-2"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (valeur.trim() && !occupe) enregistrer(valeur.trim());
      }}
    >
      <Champ
        label={apercu ? "Nouvelle clé publiable" : "Clé publiable"}
        aide="Vérifiée avec la clé restreinte déjà enregistrée : même compte Stripe, même mode. Inutile de ressaisir la clé restreinte."
        type="text"
        spellCheck={false}
        placeholder={test ? "pk_test_…" : "pk_live_…"}
        value={valeur}
        onChange={(e) => setValeur(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Bouton type="submit" taille="petit" disabled={!valeur.trim() || occupe} etat={etatOccupe} libelleEncours="Vérification…" libelleSucces="Enregistrée">
          {apercu ? "Remplacer la clé publiable" : "Enregistrer la clé publiable"}
        </Bouton>
        {apercu && (
          <Bouton
            type="button"
            variante="discret"
            taille="petit"
            onClick={() => {
              setRemplacer(false);
              setValeur("");
            }}
          >
            Annuler
          </Bouton>
        )}
      </div>
    </form>
  );

  return (
    <div className="rounded-lg border border-bordure p-3">
      <p className="text-sm font-medium text-encre">Page de paiement AkilAI</p>
      {apercu ? (
        <>
          <p className="mt-1 text-sm text-texte-secondaire">
            Vos clients paient sans quitter la page AkilAI (carte, Apple Pay, Google Pay). Clé publiable : <span className="font-mono text-encre">{apercu}</span>
          </p>
          {remplacer ? (
            formulaire
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              <Bouton variante="secondaire" taille="petit" onClick={() => setRemplacer(true)} disabled={occupe}>
                Remplacer la clé publiable
              </Bouton>
              <Bouton variante="discret" taille="petit" onClick={() => enregistrer("")} disabled={occupe}>
                Retirer la clé publiable
              </Bouton>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-texte-secondaire">
            Ajoutez votre clé publiable pour que vos clients paient directement sur la page AkilAI, sans passer par la page Stripe. Stripe → Développeurs → Clés API → « Clé publiable » ({test ? "pk_test_…" : "pk_live_…"}).
          </p>
          {formulaire}
        </>
      )}
    </div>
  );
}
