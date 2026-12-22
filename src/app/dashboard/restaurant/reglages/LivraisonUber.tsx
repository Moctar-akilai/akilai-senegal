"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, Champ, EnTeteCarte, Modale, Pastille } from "@/components/ui";
import { GUIDE_UBER } from "@/lib/restaurant/uber/uber-commun";
import { BoutonCopier } from "./PaiementEnLigne";

// Connexion du compte Uber Direct d'un établissement (migration 048). Les
// identifiants partent une seule fois vers le serveur, qui les vérifie en
// demandant un jeton à Uber puis les chiffre ; ils ne reviennent jamais au
// navigateur (seul un aperçu masqué est affiché).

export type CompteUberAffiche = {
  customer_apercu: string;
  client_id_apercu: string | null;
  telephone_retrait: string;
  mode_test: boolean;
  signature_configuree: boolean;
  statut: "connecte" | "erreur";
  derniere_erreur: string | null;
  verifie_le: string | null;
  dernier_webhook_le: string | null;
};

function BandeauTestUber() {
  return (
    <div role="note" className="rounded-lg border border-attention bg-attention-pastel px-3 py-2 text-sm text-attention-pastel-texte">
      <strong className="font-semibold">Mode test.</strong> Les courses sont simulées par Uber (livreur robot) : aucun livreur ne se déplace et rien n&apos;est facturé. Connectez vos identifiants de production pour de vraies livraisons.
    </div>
  );
}

function AdresseWebhook({ url }: { url: string }) {
  return (
    <div className="rounded-lg border border-bordure bg-carte p-3">
      <p className="text-xs text-texte-secondaire">Adresse du webhook à déclarer chez Uber (événement « Delivery Status ») :</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all text-xs text-encre">{url}</code>
        <BoutonCopier texte={url} />
      </div>
    </div>
  );
}

export function ConnexionUberDirect({ etablissementId, compte, urlWebhook }: { etablissementId: string; compte: CompteUberAffiche | null; urlWebhook: string }) {
  const router = useRouter();
  const [v, setV] = useState({ customer_id: "", client_id: "", client_secret: "", signing_key: "", telephone: "", mode_test: true });
  const [cle, setCle] = useState("");
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [confirmer, setConfirmer] = useState(false);

  async function envoyer(action: string, payload: Record<string, unknown>, succes: string) {
    setOccupe(true);
    setMessage(null);
    const r = await ecrireDashboard(action, { etablissement_id: etablissementId, ...payload });
    setOccupe(false);
    setConfirmer(false);
    if (!r.ok) return setMessage({ ok: false, texte: r.error });
    setMessage({ ok: true, texte: succes });
    router.refresh();
    return true;
  }

  const retour = message && (
    <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-succes-pastel-texte" : "text-erreur"}`}>
      {message.texte}
    </p>
  );

  if (compte) {
    return (
      <Carte>
        <EnTeteCarte
          titre="Compte Uber Direct"
          description="Les courses sont commandées sur le compte Uber Direct de cet établissement : c'est lui qu'Uber facture."
          action={
            <Bouton variante="danger" taille="petit" onClick={() => setConfirmer(true)} disabled={occupe}>
              Déconnecter
            </Bouton>
          }
        />
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-lg font-semibold text-encre">Uber Direct</span>
            <Pastille ton={compte.statut === "erreur" ? "erreur" : "succes"}>{compte.statut === "erreur" ? "À vérifier" : "Connecté"}</Pastille>
            {compte.mode_test && <Pastille ton="attention">Mode test</Pastille>}
          </div>
          {compte.mode_test && <BandeauTestUber />}
          {compte.statut === "erreur" && compte.derniere_erreur && (
            <p role="alert" className="rounded-lg border border-erreur bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte">
              {compte.derniere_erreur} Reconnectez le compte avec de nouveaux identifiants.
            </p>
          )}
          <dl className="grid gap-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-texte-secondaire">Customer ID</dt>
              <dd className="font-mono text-encre">{compte.customer_apercu}</dd>
            </div>
            <div>
              <dt className="text-xs text-texte-secondaire">Client ID</dt>
              <dd className="font-mono text-encre">{compte.client_id_apercu ?? "••••"}</dd>
            </div>
            <div>
              <dt className="text-xs text-texte-secondaire">Téléphone donné au livreur</dt>
              <dd className="text-encre">{compte.telephone_retrait}</dd>
            </div>
          </dl>
          <AdresseWebhook url={urlWebhook} />
          {compte.signature_configuree ? (
            <p className="text-sm text-texte-secondaire">
              Statuts des courses reçus par webhook (signature vérifiée)
              {compte.dernier_webhook_le ? `, dernier reçu le ${new Date(compte.dernier_webhook_le).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : ", aucun reçu pour l'instant"}. Ils sont aussi relus chez Uber toutes les 10 minutes.
            </p>
          ) : (
            <div className="space-y-2 rounded-lg border border-attention bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
              <p>Clé de signature du webhook manquante : les statuts sont relus chez Uber chaque minute, sans webhook. Créez le webhook chez Uber puis collez sa clé ici.</p>
              <form
                className="flex flex-wrap items-end gap-2"
                autoComplete="off"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (cle.trim() && (await envoyer("restaurant.uber.modifier", { signing_key: cle }, "Clé de signature enregistrée."))) setCle("");
                }}
              >
                <div className="min-w-0 flex-1">
                  <Champ label="Webhook Signing Key" type="password" autoComplete="off" spellCheck={false} value={cle} onChange={(e) => setCle(e.target.value)} />
                </div>
                <Bouton type="submit" taille="petit" disabled={!cle.trim() || occupe}>
                  Enregistrer la clé
                </Bouton>
              </form>
            </div>
          )}
          <a href="https://direct.uber.com" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
            Ouvrir le tableau de bord Uber Direct <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          {retour}
        </div>
        <Modale
          ouvert={confirmer}
          titre="Déconnecter Uber Direct ?"
          description="Les identifiants sont effacés et les nouvelles courses ne seront plus commandées chez Uber (Stuart prend le relais s'il est connecté, sinon l'expédition repasse en « prestataire », course à commander vous-même). Les courses déjà en cours continuent chez Uber : suivez-les depuis direct.uber.com."
          onFermer={() => setConfirmer(false)}
          actions={
            <>
              <Bouton variante="secondaire" onClick={() => setConfirmer(false)}>
                Annuler
              </Bouton>
              <Bouton variante="danger" disabled={occupe} onClick={() => envoyer("restaurant.uber.deconnecter", {}, "Uber Direct est déconnecté : les identifiants ont été effacés.")}>
                {occupe ? "Déconnexion…" : "Déconnecter"}
              </Bouton>
            </>
          }
        />
      </Carte>
    );
  }

  const complet = v.customer_id.trim() && v.client_id.trim() && v.client_secret.trim() && v.telephone.trim();
  return (
    <Carte>
      <EnTeteCarte titre="Connecter Uber Direct" description="Utilisez le compte Uber Direct de cet établissement : les courses y sont commandées et facturées par Uber, AkilAI ne prend aucune commission." />
      <div className="space-y-5">
        <section aria-labelledby="guide-uber" className="rounded-lg border border-bordure bg-brume p-4">
          <h3 id="guide-uber" className="text-sm font-semibold text-encre">
            Où trouver vos identifiants
          </h3>
          <ol className="mt-3 space-y-2">
            {GUIDE_UBER.map((etape, i) => (
              <li key={i} className="flex gap-3 text-sm text-encre">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-bordure-forte bg-carte text-xs font-semibold tabular-nums">{i + 1}</span>
                <span className="min-w-0 pt-0.5">{etape}</span>
              </li>
            ))}
          </ol>
          <div className="mt-4">
            <AdresseWebhook url={urlWebhook} />
          </div>
          <a href="https://direct.uber.com" target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
            Ouvrir direct.uber.com <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </section>

        <form
          className="space-y-3"
          autoComplete="off"
          onSubmit={async (e) => {
            e.preventDefault();
            if (complet && !occupe && (await envoyer("restaurant.uber.connecter", v, "Uber Direct est connecté."))) setV({ customer_id: "", client_id: "", client_secret: "", signing_key: "", telephone: "", mode_test: true });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
            <Champ label="Customer ID" autoComplete="off" spellCheck={false} placeholder="a11e6f29-…" value={v.customer_id} onChange={(e) => setV({ ...v, customer_id: e.target.value })} />
            <Champ label="Client ID" autoComplete="off" spellCheck={false} value={v.client_id} onChange={(e) => setV({ ...v, client_id: e.target.value })} />
            <Champ label="Client Secret" type="password" autoComplete="off" spellCheck={false} value={v.client_secret} onChange={(e) => setV({ ...v, client_secret: e.target.value })} />
            <Champ
              label="Webhook Signing Key (conseillée)"
              aide="Sans elle, les statuts sont relus chez Uber chaque minute."
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={v.signing_key}
              onChange={(e) => setV({ ...v, signing_key: e.target.value })}
            />
            <Champ
              label="Téléphone de l'établissement"
              aide="Donné au livreur s'il ne trouve pas le restaurant."
              inputMode="tel"
              placeholder="+33 1 23 45 67 89"
              value={v.telephone}
              onChange={(e) => setV({ ...v, telephone: e.target.value })}
            />
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-encre" checked={v.mode_test} onChange={(e) => setV({ ...v, mode_test: e.target.checked })} />
            <span>
              <span className="block text-sm font-medium text-encre">Identifiants de test (bandeau bleu « Test mode » chez Uber)</span>
              <span className="block text-xs text-texte-secondaire">Les courses sont alors simulées par le livreur robot d&apos;Uber. Décochez pour des identifiants de production.</span>
            </span>
          </label>
          {v.mode_test && <BandeauTestUber />}
          <p className="text-xs text-texte-secondaire">Vos identifiants sont vérifiés auprès d&apos;Uber, puis chiffrés. Ils ne seront plus jamais affichés en entier.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Bouton type="submit" disabled={!complet || occupe}>
              {occupe ? "Vérification…" : "Vérifier et connecter"}
            </Bouton>
            {retour}
          </div>
        </form>
      </div>
    </Carte>
  );
}
