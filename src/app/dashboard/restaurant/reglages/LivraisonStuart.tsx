"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, Champ, EnTeteCarte, Modale, Pastille } from "@/components/ui";
import { GUIDE_STUART } from "@/lib/restaurant/stuart/stuart-commun";
import { BoutonCopier } from "./PaiementEnLigne";

// Connexion du compte Stuart d'un établissement (migration 049). Les
// identifiants partent une seule fois vers le serveur, qui les vérifie
// (jeton puis demande de tarif) et les chiffre ; ils ne reviennent jamais au
// navigateur (seul un aperçu masqué est affiché). L'adresse de notification
// est déclarée chez Stuart par AkilAI, avec une clé secrète vérifiée à
// chaque notification.

export type CompteStuartAffiche = {
  client_id_apercu: string | null;
  telephone_retrait: string;
  mode_test: boolean;
  webhook_configure: boolean;
  webhook_erreur: string | null;
  statut: "connecte" | "erreur";
  derniere_erreur: string | null;
  verifie_le: string | null;
  dernier_webhook_le: string | null;
};

function BandeauTestStuart() {
  return (
    <div role="note" className="rounded-lg border border-attention bg-attention-pastel px-3 py-2 text-sm text-attention-pastel-texte">
      <strong className="font-semibold">Environnement de test (sandbox).</strong> Les courses sont créées sur api.sandbox.stuart.com : les livreurs sont simulés, aucun ne se déplace et rien n&apos;est réellement facturé. Connectez vos identifiants de production (dashboard.stuart.com) pour de vraies livraisons.
    </div>
  );
}

function AdresseWebhook({ url }: { url: string }) {
  return (
    <div className="rounded-lg border border-bordure bg-carte p-3">
      <p className="text-xs text-texte-secondaire">Adresse de notification (webhook v3), déclarée automatiquement par AkilAI chez Stuart :</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="min-w-0 break-all text-xs text-encre">{url}</code>
        <BoutonCopier texte={url} />
      </div>
      <p className="mt-2 text-xs text-texte-secondaire">Si la déclaration automatique échoue, déclarez-la vous-même dans Settings → Webhooks (version v3) : les statuts sont relus chaque minute en attendant.</p>
    </div>
  );
}

export function ConnexionStuart({ etablissementId, compte, urlWebhook }: { etablissementId: string; compte: CompteStuartAffiche | null; urlWebhook: string }) {
  const router = useRouter();
  const [v, setV] = useState({ client_id: "", client_secret: "", telephone: "", mode_test: true });
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [confirmer, setConfirmer] = useState(false);

  async function envoyer(action: string, payload: Record<string, unknown>, succes: (data: Record<string, unknown> | undefined) => string) {
    setOccupe(true);
    setMessage(null);
    const r = await ecrireDashboard<Record<string, unknown> | undefined>(action, { etablissement_id: etablissementId, ...payload });
    setOccupe(false);
    setConfirmer(false);
    if (!r.ok) return setMessage({ ok: false, texte: r.error });
    setMessage({ ok: true, texte: succes(r.data) });
    router.refresh();
    return true;
  }

  const retour = message && (
    <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-succes-pastel-texte" : "text-erreur"}`}>
      {message.texte}
    </p>
  );
  const dashboard = compte?.mode_test === false ? "https://dashboard.stuart.com" : "https://dashboard.sandbox.stuart.com";

  if (compte) {
    return (
      <Carte>
        <EnTeteCarte
          titre="Compte Stuart"
          description="Les courses sont commandées sur le compte Stuart de cet établissement : c'est lui que Stuart facture."
          action={
            <Bouton variante="danger" taille="petit" onClick={() => setConfirmer(true)} disabled={occupe}>
              Déconnecter
            </Bouton>
          }
        />
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-lg font-semibold text-encre">Stuart</span>
            <Pastille ton={compte.statut === "erreur" ? "erreur" : "succes"}>{compte.statut === "erreur" ? "À vérifier" : "Connecté"}</Pastille>
            {compte.mode_test && <Pastille ton="attention">Sandbox</Pastille>}
          </div>
          {compte.mode_test && <BandeauTestStuart />}
          {compte.statut === "erreur" && compte.derniere_erreur && (
            <p role="alert" className="rounded-lg border border-erreur bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte">
              {compte.derniere_erreur} Reconnectez le compte avec de nouveaux identifiants.
            </p>
          )}
          {compte.statut === "connecte" && compte.derniere_erreur && <p className="rounded-lg bg-attention-pastel px-3 py-2 text-sm text-attention-pastel-texte">{compte.derniere_erreur}</p>}
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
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
          {compte.webhook_configure ? (
            <p className="text-sm text-texte-secondaire">
              Statuts des courses reçus par notification (clé secrète vérifiée)
              {compte.dernier_webhook_le ? `, dernière reçue le ${new Date(compte.dernier_webhook_le).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : ", aucune reçue pour l'instant"}. Ils sont aussi relus chez Stuart toutes les 10 minutes.
            </p>
          ) : (
            <div className="space-y-2 rounded-lg border border-attention bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
              <p>{compte.webhook_erreur ?? "Adresse de notification non déclarée chez Stuart : les statuts sont relus chaque minute."}</p>
              <Bouton
                taille="petit"
                variante="secondaire"
                disabled={occupe}
                onClick={() => envoyer("restaurant.stuart.modifier", { declarer_webhook: true }, (d) => (d?.webhook ? "Adresse de notification déclarée chez Stuart." : "Stuart refuse encore la déclaration : les statuts restent relus chaque minute."))}
              >
                {occupe ? "Déclaration…" : "Déclarer de nouveau"}
              </Bouton>
            </div>
          )}
          <a href={dashboard} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
            Ouvrir le tableau de bord Stuart <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          {retour}
        </div>
        <Modale
          ouvert={confirmer}
          titre="Déconnecter Stuart ?"
          description="L'adresse de notification est retirée chez Stuart, les identifiants sont effacés et les nouvelles courses ne seront plus commandées chez Stuart (Uber Direct prend le relais s'il est connecté, sinon l'expédition repasse en « prestataire »). Les courses déjà en cours continuent chez Stuart : suivez-les depuis votre tableau de bord Stuart."
          onFermer={() => setConfirmer(false)}
          actions={
            <>
              <Bouton variante="secondaire" onClick={() => setConfirmer(false)}>
                Annuler
              </Bouton>
              <Bouton variante="danger" disabled={occupe} onClick={() => envoyer("restaurant.stuart.deconnecter", {}, () => "Stuart est déconnecté : les identifiants ont été effacés.")}>
                {occupe ? "Déconnexion…" : "Déconnecter"}
              </Bouton>
            </>
          }
        />
      </Carte>
    );
  }

  const complet = v.client_id.trim() && v.client_secret.trim() && v.telephone.trim();
  return (
    <Carte>
      <EnTeteCarte titre="Connecter Stuart" description="Utilisez le compte Stuart de cet établissement : les courses y sont commandées et facturées par Stuart, AkilAI ne prend aucune commission." />
      <div className="space-y-5">
        <section aria-labelledby="guide-stuart" className="rounded-lg border border-bordure bg-brume p-4">
          <h3 id="guide-stuart" className="text-sm font-semibold text-encre">
            Où trouver vos identifiants
          </h3>
          <ol className="mt-3 space-y-2">
            {GUIDE_STUART.map((etape, i) => (
              <li key={i} className="flex gap-3 text-sm text-encre">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-bordure-forte bg-carte text-xs font-semibold tabular-nums">{i + 1}</span>
                <span className="min-w-0 pt-0.5">{etape}</span>
              </li>
            ))}
          </ol>
          <div className="mt-4">
            <AdresseWebhook url={urlWebhook} />
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            <a href="https://dashboard.sandbox.stuart.com/settings/api" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
              Identifiants de test <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            <a href="https://dashboard.stuart.com/settings/api" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-bleu-texte hover:underline">
              Identifiants de production <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </section>

        <form
          className="space-y-3"
          autoComplete="off"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              complet &&
              !occupe &&
              (await envoyer("restaurant.stuart.connecter", v, (d) =>
                d?.avertissement ? `Stuart est connecté. ${String(d.avertissement)}` : d?.webhook ? "Stuart est connecté : identifiants vérifiés et adresse de notification déclarée." : "Stuart est connecté. L'adresse de notification n'a pas pu être déclarée : les statuts seront relus chaque minute."
              ))
            )
              setV({ client_id: "", client_secret: "", telephone: "", mode_test: true });
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
            <Champ label="Client ID" autoComplete="off" spellCheck={false} value={v.client_id} onChange={(e) => setV({ ...v, client_id: e.target.value })} />
            <Champ label="Client Secret" type="password" autoComplete="off" spellCheck={false} value={v.client_secret} onChange={(e) => setV({ ...v, client_secret: e.target.value })} />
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
              <span className="block text-sm font-medium text-encre">Identifiants de test (dashboard.sandbox.stuart.com)</span>
              <span className="block text-xs text-texte-secondaire">Les courses sont alors simulées par Stuart. Décochez pour des identifiants de production (dashboard.stuart.com).</span>
            </span>
          </label>
          {v.mode_test && <BandeauTestStuart />}
          <p className="text-xs text-texte-secondaire">Vos identifiants sont vérifiés auprès de Stuart (jeton puis demande de tarif), puis chiffrés. Ils ne seront plus jamais affichés en entier.</p>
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
