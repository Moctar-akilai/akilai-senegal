"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, Eye, Plus, Reply, Trash2 } from "lucide-react";
import { Bouton as BoutonUi, Modale, Pastille, type TonPastille } from "@/components/ui";
import { TelephoneWhatsApp } from "./TelephoneWhatsApp";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { BibliothequeModeles } from "./BibliothequeModeles";
import {
  aBoutonDesinscription,
  BOUTON_DESINSCRIPTION,
  LIBELLE_CATEGORIE,
  LIBELLE_STATUT,
  remplirCorps,
  variablesDuCorps,
  type Bouton,
  type Categorie,
  type StatutModele,
  type VariableModele,
} from "@/lib/whatsapp/modeles-commun";

export type NumeroVue = { id: string; numero: string | null; pret: boolean };

export type ModeleVue = {
  id: string;
  numeroId: string;
  nom: string;
  langue: "fr" | "en";
  categorie: Categorie;
  categorieMeta: Categorie | null;
  corps: string;
  variables: VariableModele[];
  entete: string | null;
  pied: string | null;
  boutons: Bouton[];
  statut: StatutModele;
  motifRefus: string | null;
  erreur: string | null;
  date: string | null;
};

type Brouillon = {
  nom: string;
  langue: "fr" | "en";
  categorie: "utilitaire" | "marketing";
  corps: string;
  exemples: Record<string, string>;
  entete: string;
  pied: string;
  boutons: Bouton[];
  origine: "client" | "depart";
};

const VIDE: Brouillon = {
  nom: "",
  langue: "fr",
  categorie: "utilitaire",
  corps: "",
  exemples: {},
  entete: "",
  pied: "",
  boutons: [],
  origine: "client",
};


const champ = "w-full rounded-lg border border-bordure bg-white px-3 py-2 text-sm outline-none focus:border-bleu";

function nomTechnique(texte: string) {
  return texte
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+/, "")
    .slice(0, 100);
}

// Aperçu façon WhatsApp : bulle blanche sur fond beige, boutons dessous.
export function ApercuWhatsApp({
  entete,
  corps,
  pied,
  boutons,
}: {
  entete?: string | null;
  corps: string;
  pied?: string | null;
  boutons?: Bouton[];
}) {
  return (
    <div className="rounded-lg bg-[#efeae2] p-3">
      <div className="max-w-[280px] rounded-lg rounded-tl-none bg-white px-3 py-2 text-sm text-[#111b21] shadow-sm">
        {entete && <p className="mb-1 font-semibold">{entete}</p>}
        <p className="whitespace-pre-wrap break-words">{corps || "Votre message apparaîtra ici."}</p>
        {pied && <p className="mt-1 text-xs text-[#667781]">{pied}</p>}
        <p className="mt-1 text-right text-[10px] text-[#667781]">10:42</p>
      </div>
      {boutons && boutons.length > 0 && (
        <div className="mt-1 max-w-[280px] space-y-1">
          {boutons.map((b, i) => (
            <div key={i} className="flex items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-sm font-medium text-[#027eb5] shadow-sm">
              {b.type === "url" ? <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> : <Reply className="h-3.5 w-3.5" aria-hidden="true" />}
              {b.titre || "Bouton"}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ExplicationsMeta() {
  return (
    <details className="rounded-lg border border-bordure bg-carte p-4 text-sm shadow-[var(--shadow-carte)]">
      <summary className="cursor-pointer font-medium text-encre">Catégories et règles de Meta</summary>
      <div className="mt-3 space-y-3 text-texte-secondaire">
        <p>
          <strong className="text-encre">Utilitaire</strong> : suite d&apos;une demande ou d&apos;une action du client (confirmation de
          rendez-vous, commande prête, relance d&apos;une demande en cours). Aucune promotion, aucune offre.
        </p>
        <p>
          <strong className="text-encre">Marketing</strong> : tout le reste (offres, nouveautés, invitations, relances commerciales). Ne
          part qu&apos;aux contacts qui ont donné leur accord ; plus cher qu&apos;un message utilitaire.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Meta examine chaque modèle, en général en quelques minutes, parfois jusqu&apos;à 24 h.</li>
          <li>
            Si le texte contient une promotion, Meta peut le classer en Marketing même si vous avez choisi Utilitaire. AkilAI
            vous prévient et applique alors les règles du marketing.
          </li>
          <li>Un modèle trop souvent bloqué ou signalé par vos contacts est mis en pause quelques heures, puis désactivé.</li>
          <li>
            Variables : écrivez-les ainsi <code className="rounded bg-brume px-1">{"{{prenom}}"}</code>, jamais au tout début ni à la
            toute fin du message, et jamais deux à la suite. Donnez un exemple pour chacune.
          </li>
          <li>Langues acceptées par Meta : français et anglais (le wolof n&apos;est pas proposé par Meta).</li>
          <li>Un modèle soumis ne peut plus être modifié : supprimez-le et créez-en un nouveau.</li>
          <li>Meta facture chaque modèle livré, selon sa catégorie.</li>
        </ul>
      </div>
    </details>
  );
}

function Formulaire({ numeroId, initial, onFermer }: { numeroId: string; initial: Brouillon; onFermer: () => void }) {
  const router = useRouter();
  const [b, setB] = useState<Brouillon>(initial);
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const noms = useMemo(() => variablesDuCorps(b.corps), [b.corps]);
  const apercu = remplirCorps(b.corps, Object.fromEntries(noms.map((n) => [n, b.exemples[n] || `[${n}]`])));

  function set<K extends keyof Brouillon>(cle: K, valeur: Brouillon[K]) {
    setB((p) => ({ ...p, [cle]: valeur }));
  }

  function majBouton(i: number, bouton: Bouton) {
    set("boutons", b.boutons.map((x, j) => (j === i ? bouton : x)));
  }

  async function soumettre(e: React.FormEvent) {
    e.preventDefault();
    setEnvoi(true);
    setMessage(null);
    const resultat = await ecrireDashboard<{ statut: string }>("modele.creer", {
      channelAccountId: numeroId,
      nom: b.nom,
      langue: b.langue,
      categorie: b.categorie,
      corps: b.corps,
      variables: noms.map((n) => ({ nom: n, exemple: b.exemples[n] ?? "" })),
      entete: b.entete || null,
      pied: b.pied || null,
      boutons: b.boutons,
      origine: b.origine,
    });
    setEnvoi(false);
    if (!resultat.ok) {
      setMessage(resultat.error);
      router.refresh();
      return;
    }
    onFermer();
    router.refresh();
  }

  return (
    <form onSubmit={soumettre} className="rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)] sm:p-5">
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium text-encre">Nom du modèle</label>
              <input required value={b.nom} onChange={(e) => set("nom", nomTechnique(e.target.value))} placeholder="relance_devis" className={champ} />
              <p className="mt-1 text-xs text-texte-secondaire">Minuscules, chiffres et « _ ». Visible par Meta, pas par vos clients.</p>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-encre">Langue</label>
              <select value={b.langue} onChange={(e) => set("langue", e.target.value as "fr" | "en")} className={champ}>
                <option value="fr">Français</option>
                <option value="en">Anglais</option>
              </select>
            </div>
          </div>

          <fieldset>
            <legend className="mb-1 text-sm font-medium text-encre">Catégorie</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["utilitaire", "marketing"] as const).map((c) => (
                <label
                  key={c}
                  className={`cursor-pointer rounded-lg border p-3 text-sm ${b.categorie === c ? "border-encre bg-attention-pastel/40" : "border-bordure"}`}
                >
                  <input type="radio" name="categorie" className="sr-only" checked={b.categorie === c} onChange={() => set("categorie", c)} />
                  <span className="font-medium text-encre">{LIBELLE_CATEGORIE[c]}</span>
                  <span className="mt-0.5 block text-xs text-texte-secondaire">
                    {c === "utilitaire"
                      ? "Suite d'une demande du client. Sans promotion."
                      : "Offres, nouveautés. Seulement aux contacts qui ont donné leur accord."}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <label className="mb-1 block text-sm font-medium text-encre">En-tête (facultatif)</label>
            <input value={b.entete} maxLength={60} onChange={(e) => set("entete", e.target.value)} className={champ} />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-encre">Message</label>
            <textarea
              required
              rows={5}
              maxLength={1024}
              value={b.corps}
              onChange={(e) => set("corps", e.target.value)}
              placeholder="Bonjour {{prenom}}, …"
              className={champ}
            />
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-texte-secondaire">
              <span>Variables : {"{{prenom}}"}, {"{{date}}"}… · {b.corps.length}/1024</span>
              <button
                type="button"
                onClick={() => set("corps", `${b.corps}${b.corps && !b.corps.endsWith(" ") ? " " : ""}{{prenom}}`)}
                className="font-medium text-encre hover:underline"
              >
                Insérer {"{{prenom}}"}
              </button>
            </div>
          </div>

          {noms.length > 0 && (
            <div className="space-y-2 rounded-lg bg-brume p-3">
              <p className="text-xs font-medium text-encre">Exemples pour l&apos;examen de Meta</p>
              {noms.map((n) => (
                <div key={n} className="flex items-center gap-2">
                  <code className="w-28 shrink-0 truncate text-xs text-texte-secondaire">{`{{${n}}}`}</code>
                  <input
                    required
                    maxLength={100}
                    value={b.exemples[n] ?? ""}
                    onChange={(e) => set("exemples", { ...b.exemples, [n]: e.target.value })}
                    placeholder={n === "prenom" ? "Awa" : "Exemple"}
                    className={champ}
                  />
                </div>
              ))}
            </div>
          )}

          <div>
            <label className="mb-1 block text-sm font-medium text-encre">Pied de message (facultatif)</label>
            <input value={b.pied} maxLength={60} onChange={(e) => set("pied", e.target.value)} className={champ} />
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-encre">Boutons (facultatif, 3 au plus)</p>
            {b.categorie === "marketing" && !aBoutonDesinscription(b.boutons) && (
              <div className="flex flex-col gap-2 rounded-lg bg-attention-pastel p-3 text-xs text-attention-pastel-texte sm:flex-row sm:items-center sm:justify-between">
                <span>
                  Conseillé pour un message marketing : un bouton « {BOUTON_DESINSCRIPTION.titre} ». Un appui désinscrit le contact (comme STOP), ce qui
                  limite les signalements et protège la note de qualité de votre numéro.
                </span>
                {b.boutons.length < 3 && (
                  <button
                    type="button"
                    onClick={() => set("boutons", [...b.boutons, BOUTON_DESINSCRIPTION])}
                    className="shrink-0 rounded-lg border border-attention-pastel-texte/30 bg-carte px-3 py-1.5 font-medium text-encre"
                  >
                    Ajouter le bouton
                  </button>
                )}
              </div>
            )}
            {b.boutons.map((bouton, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-lg border border-bordure p-2 sm:flex-row">
                <input
                  value={bouton.titre}
                  maxLength={20}
                  onChange={(e) => majBouton(i, { ...bouton, titre: e.target.value })}
                  placeholder={bouton.type === "url" ? "Voir le site" : "Oui, merci"}
                  className={champ}
                />
                {bouton.type === "url" && (
                  <input
                    value={bouton.url}
                    onChange={(e) => majBouton(i, { ...bouton, url: e.target.value })}
                    placeholder="https://…"
                    className={champ}
                  />
                )}
                <button
                  type="button"
                  onClick={() => set("boutons", b.boutons.filter((_, j) => j !== i))}
                  className="self-end rounded-lg p-2 text-texte-secondaire hover:bg-bordure/60 sm:self-center"
                  aria-label="Retirer le bouton"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            {b.boutons.length < 3 && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => set("boutons", [...b.boutons, { type: "reponse_rapide", titre: "" }])}
                  className="rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-encre hover:bg-bordure/60"
                >
                  + Réponse rapide
                </button>
                <button
                  type="button"
                  onClick={() => set("boutons", [...b.boutons, { type: "url", titre: "", url: "" }])}
                  className="rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-encre hover:bg-bordure/60"
                >
                  + Lien
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-encre">Aperçu</p>
          <ApercuWhatsApp entete={b.entete} corps={apercu} pied={b.pied} boutons={b.boutons} />
          <p className="text-xs text-texte-secondaire">
            Catégorie : {LIBELLE_CATEGORIE[b.categorie]}. Meta facture chaque message envoyé avec un modèle.
          </p>
        </div>
      </div>

      {message && <p className="mt-4 rounded-lg bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte">{message}</p>}

      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onFermer} className="rounded-lg border border-bordure px-4 py-2 text-sm font-medium text-encre hover:bg-bordure/60">
          Annuler
        </button>
        <button
          type="submit"
          disabled={envoi}
          className="rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol disabled:opacity-60"
        >
          {envoi ? "Envoi à Meta…" : "Soumettre à l'approbation de Meta"}
        </button>
      </div>
    </form>
  );
}

const TON_STATUT: Record<StatutModele, TonPastille> = {
  brouillon: "neutre",
  soumis: "attention",
  en_attente: "attention",
  approuve: "succes",
  refuse: "erreur",
  en_pause: "attention",
  desactive: "erreur",
  erreur: "erreur",
};

function dateCourte(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" }) : "—";
}

function ActionsModele({ modele, onApercu, onDupliquer, onSupprimer, peutDupliquer }: { modele: ModeleVue; onApercu: () => void; onDupliquer: () => void; onSupprimer: () => void; peutDupliquer: boolean }) {
  const router = useRouter();
  const [envoi, setEnvoi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div>
      <div className="flex flex-wrap justify-end gap-1">
        <BoutonUi variante="discret" taille="petit" icone={<Eye className="h-3.5 w-3.5" />} onClick={onApercu}>
          Aperçu
        </BoutonUi>
        {peutDupliquer && (
          <BoutonUi variante="discret" taille="petit" icone={<Copy className="h-3.5 w-3.5" />} onClick={onDupliquer}>
            Dupliquer
          </BoutonUi>
        )}
        {modele.statut === "erreur" && (
          <BoutonUi
            variante="discret"
            taille="petit"
            disabled={envoi}
            onClick={async () => {
              setEnvoi(true);
              const r = await ecrireDashboard("modele.resoumettre", { id: modele.id });
              setEnvoi(false);
              if (!r.ok) setMessage(r.error);
              router.refresh();
            }}
          >
            Réessayer
          </BoutonUi>
        )}
        <BoutonUi variante="discret" taille="petit" aria-label={`Supprimer ${modele.nom}`} onClick={onSupprimer}>
          <Trash2 className="h-4 w-4 text-erreur" aria-hidden="true" />
        </BoutonUi>
      </div>
      {message && <p className="mt-1 text-right text-xs text-erreur">{message}</p>}
    </div>
  );
}

function StatutModeleVue({ modele }: { modele: ModeleVue }) {
  const recategorise = modele.categorieMeta && modele.categorieMeta !== modele.categorie;
  return (
    <div className="space-y-1">
      <Pastille ton={TON_STATUT[modele.statut]} point>
        {LIBELLE_STATUT[modele.statut]}
      </Pastille>
      {modele.motifRefus && <p className="max-w-xs text-xs text-erreur">{modele.motifRefus.replace(/^Motif( donné par Meta)? : /, "Motif de Meta : ")}</p>}
      {modele.erreur && <p className="max-w-xs text-xs text-erreur">{modele.erreur}</p>}
      {recategorise && modele.categorieMeta === "marketing" && <p className="max-w-xs text-xs text-attention-pastel-texte">Classé Marketing par Meta : seulement aux contacts ayant donné leur accord.</p>}
    </div>
  );
}

function ListeModeles({ modeles, expediteur, peutCreer, onDupliquer }: { modeles: ModeleVue[]; expediteur: string; peutCreer: boolean; onDupliquer: (m: ModeleVue) => void }) {
  const router = useRouter();
  const [apercu, setApercu] = useState<ModeleVue | null>(null);
  const [suppression, setSuppression] = useState<ModeleVue | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const exemples = (m: ModeleVue) => Object.fromEntries(m.variables.map((v) => [v.nom, v.exemple]));

  return (
    <>
      <div className="hidden overflow-x-auto rounded-lg border border-bordure bg-carte md:block">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="bg-brume/60">
            <tr className="border-b border-bordure text-xs font-medium text-texte-secondaire">
              <th scope="col" className="px-4 py-2.5">Modèle</th>
              <th scope="col" className="px-3 py-2.5">Catégorie</th>
              <th scope="col" className="px-3 py-2.5">Statut</th>
              <th scope="col" className="px-3 py-2.5">Mis à jour</th>
              <th scope="col" className="px-4 py-2.5">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {modeles.map((m) => (
              <tr key={m.id} className="border-b border-bordure align-top last:border-0 hover:bg-brume/50">
                <td className="max-w-sm px-4 py-3">
                  <p className="truncate font-medium text-encre">{m.nom}</p>
                  <p className="line-clamp-2 text-xs text-texte-secondaire">{remplirCorps(m.corps, exemples(m))}</p>
                  <p className="text-xs text-texte-secondaire">{m.langue === "fr" ? "Français" : "Anglais"}</p>
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-texte-secondaire">{LIBELLE_CATEGORIE[m.categorieMeta ?? m.categorie]}</td>
                <td className="px-3 py-3">
                  <StatutModeleVue modele={m} />
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-texte-secondaire">{dateCourte(m.date)}</td>
                <td className="px-4 py-3">
                  <ActionsModele modele={m} peutDupliquer={peutCreer} onApercu={() => setApercu(m)} onDupliquer={() => onDupliquer(m)} onSupprimer={() => setSuppression(m)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden">
        {modeles.map((m) => (
          <li key={m.id} className="rounded-lg border border-bordure bg-carte p-3">
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 truncate font-medium text-encre">{m.nom}</p>
              <span className="shrink-0 text-xs text-texte-secondaire">{LIBELLE_CATEGORIE[m.categorieMeta ?? m.categorie]}</span>
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-texte-secondaire">{remplirCorps(m.corps, exemples(m))}</p>
            <div className="mt-2">
              <StatutModeleVue modele={m} />
            </div>
            <div className="mt-2">
              <ActionsModele modele={m} peutDupliquer={peutCreer} onApercu={() => setApercu(m)} onDupliquer={() => onDupliquer(m)} onSupprimer={() => setSuppression(m)} />
            </div>
          </li>
        ))}
      </ul>

      <Modale ouvert={!!apercu} titre={apercu?.nom ?? ""} description={apercu ? `${LIBELLE_CATEGORIE[apercu.categorieMeta ?? apercu.categorie]} · ${LIBELLE_STATUT[apercu.statut]}` : undefined} onFermer={() => setApercu(null)} largeur="sm">
        {apercu && <TelephoneWhatsApp expediteur={expediteur} entete={apercu.entete} corps={remplirCorps(apercu.corps, exemples(apercu))} pied={apercu.pied} boutons={apercu.boutons} />}
      </Modale>

      <Modale
        ouvert={!!suppression}
        titre="Supprimer ce modèle ?"
        description={suppression ? `« ${suppression.nom} » sera retiré chez Twilio et dans AkilAI. Les messages déjà envoyés restent dans l'historique.` : undefined}
        largeur="sm"
        onFermer={() => {
          setSuppression(null);
          setErreur(null);
        }}
        actions={
          <>
            <BoutonUi
              variante="secondaire"
              onClick={() => {
                setSuppression(null);
                setErreur(null);
              }}
            >
              Annuler
            </BoutonUi>
            <BoutonUi
              variante="danger"
              disabled={envoi}
              onClick={async () => {
                setEnvoi(true);
                const r = await ecrireDashboard("modele.supprimer", { id: suppression!.id });
                setEnvoi(false);
                if (!r.ok) return setErreur(r.error);
                setSuppression(null);
                router.refresh();
              }}
            >
              {envoi ? "Suppression…" : "Supprimer"}
            </BoutonUi>
          </>
        }
      >
        {erreur && <p className="text-sm text-erreur">{erreur}</p>}
      </Modale>
    </>
  );
}

export function ModelesWhatsApp({ numeros, modeles, metierCompte, expediteur }: { numeros: NumeroVue[]; modeles: ModeleVue[]; metierCompte: string | null; expediteur: string }) {
  const [numeroId, setNumeroId] = useState(numeros[0].id);
  const [formulaire, setFormulaire] = useState<Brouillon | null>(null);
  const numero = numeros.find((n) => n.id === numeroId) ?? numeros[0];
  const liste = modeles.filter((m) => m.numeroId === numero.id);

  return (
    <div className="space-y-6">
      {numeros.length > 1 && (
        <div>
          <label className="mb-1 block text-sm font-medium text-encre">Numéro WhatsApp</label>
          <select
            value={numero.id}
            onChange={(e) => {
              setNumeroId(e.target.value);
              setFormulaire(null);
            }}
            className="w-full max-w-xs rounded-lg border border-bordure bg-white px-3 py-2 text-sm"
          >
            {numeros.map((n) => (
              <option key={n.id} value={n.id}>
                {n.numero ?? "Numéro en cours de connexion"}
              </option>
            ))}
          </select>
        </div>
      )}

      <ExplicationsMeta />

      {!numero.pret ? (
        <p className="rounded-lg border border-dashed border-bordure p-6 text-center text-sm text-texte-secondaire">
          Ce numéro termine sa connexion : les modèles seront disponibles dès qu&apos;il sera en ligne.
        </p>
      ) : formulaire ? (
        <div id="formulaire-modele" className="scroll-mt-20">
          <Formulaire key={`${numero.id}-${formulaire.nom}`} numeroId={numero.id} initial={formulaire} onFermer={() => setFormulaire(null)} />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setFormulaire(VIDE)}
          className="inline-flex items-center gap-2 rounded-lg bg-encre px-4 py-2 text-sm font-medium text-white hover:bg-encre-survol"
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Nouveau modèle
        </button>
      )}

      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-encre">Mes modèles</h2>
        {liste.length === 0 ? (
          <p className="text-sm text-texte-secondaire">Aucun modèle pour ce numéro.</p>
        ) : (
          <ListeModeles
            modeles={liste}
            expediteur={expediteur}
            peutCreer={numero.pret}
            onDupliquer={(m) => {
              setFormulaire({
                nom: nomTechnique(`${m.nom}_copie`),
                langue: m.langue,
                categorie: (m.categorieMeta ?? m.categorie) === "marketing" ? "marketing" : "utilitaire",
                corps: m.corps,
                exemples: Object.fromEntries(m.variables.map((v) => [v.nom, v.exemple])),
                entete: m.entete ?? "",
                pied: m.pied ?? "",
                boutons: m.boutons.map((x) => ({ ...x })),
                origine: "client",
              });
              requestAnimationFrame(() => document.getElementById("formulaire-modele")?.scrollIntoView({ behavior: "smooth", block: "start" }));
            }}
          />
        )}
      </section>

      {!formulaire && (
        <BibliothequeModeles
          metierCompte={metierCompte}
          nomsExistants={liste.map((m) => m.nom)}
          onUtiliser={
            numero.pret
              ? (m) => {
                  setFormulaire({
                    nom: m.nom,
                    langue: m.langue,
                    categorie: m.categorie === "marketing" ? "marketing" : "utilitaire",
                    corps: m.corps,
                    exemples: Object.fromEntries(m.variables.map((v) => [v.nom, v.exemple])),
                    entete: m.entete ?? "",
                    pied: m.pied ?? "",
                    boutons: m.boutons.map((x) => ({ ...x })),
                    origine: "depart",
                  });
                  requestAnimationFrame(() => document.getElementById("formulaire-modele")?.scrollIntoView({ behavior: "smooth", block: "start" }));
                }
              : undefined
          }
        />
      )}
    </div>
  );
}
