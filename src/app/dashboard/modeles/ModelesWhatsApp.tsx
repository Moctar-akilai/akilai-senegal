"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Plus, Reply, Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  aBoutonDesinscription,
  BOUTON_DESINSCRIPTION,
  LIBELLE_CATEGORIE,
  LIBELLE_STATUT,
  MODELES_DE_DEPART,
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

const CLASSE_STATUT: Record<StatutModele, string> = {
  brouillon: "bg-neutre-pastel text-neutre-pastel-texte",
  soumis: "bg-neutre-pastel text-neutre-pastel-texte",
  en_attente: "bg-attention-pastel text-attention-pastel-texte",
  approuve: "bg-succes-pastel text-succes-pastel-texte",
  refuse: "bg-erreur-pastel text-erreur-pastel-texte",
  en_pause: "bg-attention-pastel text-attention-pastel-texte",
  desactive: "bg-erreur-pastel text-erreur-pastel-texte",
  erreur: "bg-erreur-pastel text-erreur-pastel-texte",
};

const champ = "w-full rounded-lg border border-bordure bg-white px-3 py-2 text-sm outline-none focus:border-argile-forte";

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
            Variables : écrivez-les ainsi <code className="rounded bg-sable px-1">{"{{prenom}}"}</code>, jamais au tout début ni à la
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
                  className={`cursor-pointer rounded-lg border p-3 text-sm ${b.categorie === c ? "border-argile-forte bg-attention-pastel/40" : "border-bordure"}`}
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
                className="font-medium text-argile-forte hover:underline"
              >
                Insérer {"{{prenom}}"}
              </button>
            </div>
          </div>

          {noms.length > 0 && (
            <div className="space-y-2 rounded-lg bg-sable p-3">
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
          className="rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile disabled:opacity-60"
        >
          {envoi ? "Envoi à Meta…" : "Soumettre à l'approbation de Meta"}
        </button>
      </div>
    </form>
  );
}

function CarteModele({ modele }: { modele: ModeleVue }) {
  const router = useRouter();
  const [action, setAction] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const exemples = Object.fromEntries(modele.variables.map((v) => [v.nom, v.exemple]));

  async function agir(nom: "modele.supprimer" | "modele.resoumettre") {
    if (nom === "modele.supprimer" && !window.confirm(`Supprimer le modèle « ${modele.nom} » ?`)) return;
    setAction(nom);
    setMessage(null);
    const resultat = await ecrireDashboard(nom, { id: modele.id });
    setAction(null);
    if (!resultat.ok) setMessage(resultat.error);
    router.refresh();
  }

  const recategorise = modele.categorieMeta && modele.categorieMeta !== modele.categorie;

  return (
    <li className="rounded-lg border border-bordure bg-carte p-4 shadow-[var(--shadow-carte)]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium text-encre">{modele.nom}</p>
          <p className="text-xs text-texte-secondaire">
            {modele.langue === "fr" ? "Français" : "Anglais"} · {LIBELLE_CATEGORIE[modele.categorieMeta ?? modele.categorie]}
            {recategorise && ` (demandé : ${LIBELLE_CATEGORIE[modele.categorie]})`}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${CLASSE_STATUT[modele.statut]}`}>
          {LIBELLE_STATUT[modele.statut]}
        </span>
      </div>
      <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm text-encre">{remplirCorps(modele.corps, exemples)}</p>
      {recategorise && modele.categorieMeta === "marketing" && (
        <p className="mt-2 text-xs text-attention-pastel-texte">Classé Marketing par Meta : envoi possible seulement aux contacts qui ont donné leur accord.</p>
      )}
      {modele.motifRefus && <p className="mt-2 text-xs text-erreur">{modele.motifRefus}</p>}
      {modele.erreur && <p className="mt-2 text-xs text-erreur">{modele.erreur}</p>}
      {(modele.statut === "soumis" || modele.statut === "en_attente") && (
        <p className="mt-2 text-xs text-texte-secondaire">Examen par Meta en cours : vous serez prévenu dès la décision.</p>
      )}
      {message && <p className="mt-2 text-xs text-erreur">{message}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {modele.statut === "erreur" && (
          <button
            type="button"
            disabled={!!action}
            onClick={() => agir("modele.resoumettre")}
            className="rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-encre hover:bg-bordure/60 disabled:opacity-60"
          >
            {action === "modele.resoumettre" ? "Envoi…" : "Réessayer"}
          </button>
        )}
        <button
          type="button"
          disabled={!!action}
          onClick={() => agir("modele.supprimer")}
          className="rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-erreur hover:bg-erreur-pastel/50 disabled:opacity-60"
        >
          {action === "modele.supprimer" ? "Suppression…" : "Supprimer"}
        </button>
      </div>
    </li>
  );
}

export function ModelesWhatsApp({ numeros, modeles }: { numeros: NumeroVue[]; modeles: ModeleVue[] }) {
  const [numeroId, setNumeroId] = useState(numeros[0].id);
  const [formulaire, setFormulaire] = useState<Brouillon | null>(null);
  const numero = numeros.find((n) => n.id === numeroId) ?? numeros[0];
  const liste = modeles.filter((m) => m.numeroId === numero.id);
  const suggestions = MODELES_DE_DEPART.filter((d) => !liste.some((m) => m.nom === d.nom));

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
        <Formulaire key={`${numero.id}-${formulaire.nom}`} numeroId={numero.id} initial={formulaire} onFermer={() => setFormulaire(null)} />
      ) : (
        <button
          type="button"
          onClick={() => setFormulaire(VIDE)}
          className="inline-flex items-center gap-2 rounded-lg bg-argile-forte px-4 py-2 text-sm font-medium text-white hover:bg-argile"
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Nouveau modèle
        </button>
      )}

      {numero.pret && !formulaire && suggestions.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-encre">Modèles proposés pour démarrer</h2>
          <ul className="grid gap-3 md:grid-cols-3">
            {suggestions.map((d) => (
              <li key={d.nom} className="flex flex-col rounded-lg border border-dashed border-bordure p-4">
                <p className="font-medium text-encre">{d.titre}</p>
                <p className="mt-1 flex-1 text-xs text-texte-secondaire">{d.description}</p>
                <p className="mt-2 line-clamp-3 text-xs italic text-texte-secondaire">{d.corps}</p>
                <button
                  type="button"
                  onClick={() =>
                    setFormulaire({
                      nom: d.nom,
                      langue: d.langue,
                      categorie: "utilitaire",
                      corps: d.corps,
                      exemples: Object.fromEntries(d.variables.map((v) => [v.nom, v.exemple])),
                      entete: "",
                      pied: "",
                      boutons: [],
                      origine: "depart",
                    })
                  }
                  className="mt-3 self-start rounded-lg border border-bordure px-3 py-1.5 text-xs font-medium text-encre hover:bg-bordure/60"
                >
                  Utiliser ce modèle
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-encre">Vos modèles</h2>
        {liste.length === 0 ? (
          <p className="text-sm text-texte-secondaire">Aucun modèle pour ce numéro.</p>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {liste.map((m) => (
              <CarteModele key={m.id} modele={m} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
