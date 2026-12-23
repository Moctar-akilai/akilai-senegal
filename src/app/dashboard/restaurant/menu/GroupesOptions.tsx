"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Lock, Pencil, Plus, SlidersHorizontal, Trash2, X } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, CLASSES_CHAMP, Modale, PageVide, Pastille } from "@/components/ui";
import { formaterPrix, type GroupeOptions as Groupe } from "@/lib/restaurant/menu-commun";
import type { MenuClient } from "../donnees";

type OptionSaisie = { id?: string; nom: string; prix: string; rupture: boolean; ref?: string };
type Saisie = { id?: string; nom: string; choix: "unique" | "multiple"; obligatoire: boolean; minimum: number; maximum: number; options: OptionSaisie[] };

const VIDE: Saisie = { nom: "", choix: "unique", obligatoire: true, minimum: 1, maximum: 1, options: [{ nom: "", prix: "", rupture: false }] };

export function resumeGroupe(g: Pick<Groupe, "choix" | "obligatoire" | "minimum" | "maximum">) {
  if (g.choix === "unique") return g.obligatoire ? "1 choix obligatoire" : "1 choix facultatif";
  const bornes = g.minimum === g.maximum ? `${g.maximum} choix` : `${g.minimum} à ${g.maximum} choix`;
  return `${bornes}${g.obligatoire ? ", obligatoire" : ", facultatif"}`;
}

// Groupes d'options réutilisables (Cuisson, Sauce, Suppléments…) : choix
// unique ou multiple, obligatoire ou non, bornes, prix et rupture par option.
export function GroupesOptions({ menu }: { menu: MenuClient }) {
  const router = useRouter();
  const devise = menu.etablissement.devise;
  const [groupes, setGroupes] = useState(menu.groupes);
  const [source, setSource] = useState(menu);
  if (source !== menu) {
    setSource(menu);
    setGroupes(menu.groupes);
  }
  const [saisie, setSaisie] = useState<Saisie | null>(null);
  const [suppression, setSuppression] = useState<Groupe | null>(null);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const utilisations = (id: string) => menu.produits.filter((p) => p.groupes_options.includes(id)).length;

  async function enregistrer() {
    if (!saisie) return;
    setOccupe("saisie");
    setErreur(null);
    const { id, ...groupe } = saisie;
    const r = await ecrireDashboard("restaurant.groupe.enregistrer", { ...(id ? { id } : {}), etablissementId: menu.etablissement.id, groupe });
    setOccupe(null);
    if (!r.ok) return setErreur(r.error);
    setSaisie(null);
    router.refresh();
  }

  async function basculerOption(g: Groupe, optionId: string, rupture: boolean) {
    setOccupe(optionId);
    setGroupes((l) => l.map((x) => (x.id === g.id ? { ...x, options: x.options.map((o) => (o.id === optionId ? { ...o, rupture } : o)) } : x)));
    const r = await ecrireDashboard("restaurant.statut", { type: "option", groupeId: g.id, optionId, rupture });
    setOccupe(null);
    if (!r.ok) {
      setErreur(r.error);
      router.refresh();
    }
  }

  async function supprimer() {
    if (!suppression) return;
    setOccupe("suppression");
    const r = await ecrireDashboard("restaurant.groupe.supprimer", { id: suppression.id });
    setOccupe(null);
    setSuppression(null);
    if (!r.ok) return setErreur(r.error);
    router.refresh();
  }

  async function deplacer(i: number, sens: number) {
    const liste = [...groupes];
    const [x] = liste.splice(i, 1);
    liste.splice(i + sens, 0, x);
    setGroupes(liste);
    const r = await ecrireDashboard("restaurant.groupe.ordonner", { ids: liste.map((g) => g.id) });
    if (!r.ok) setErreur(r.error);
  }

  function ouvrir(g?: Groupe) {
    setErreur(null);
    setSaisie(
      g
        ? { id: g.id, nom: g.nom, choix: g.choix, obligatoire: g.obligatoire, minimum: g.minimum, maximum: g.maximum, options: g.options.map((o) => ({ id: o.id, nom: o.nom, prix: o.prix ? String(o.prix) : "", rupture: o.rupture, ref: o.ref ?? "" })) }
        : { ...VIDE, options: [{ nom: "", prix: "", rupture: false }] }
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-texte-secondaire">
          Un groupe se crée une fois et s&apos;ajoute à autant de plats que vous voulez, dans tous vos établissements. Une option en rupture n&apos;est plus proposée à vos clients.
        </p>
        {menu.source !== "hubrise" && (
          <Bouton icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => ouvrir()}>
            Nouveau groupe
          </Bouton>
        )}
      </div>
      {erreur && !saisie && <p role="alert" className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{erreur}</p>}
      {groupes.length === 0 ? (
        <PageVide
          icone={<SlidersHorizontal className="h-6 w-6" aria-hidden="true" />}
          titre="Aucun groupe d'options"
          aide="Exemples : « Cuisson » (saignant, à point, bien cuit), « Sauce » (yassa, mafé), « Suppléments » (œuf, fromage, +500 F)."
          action={<Bouton onClick={() => ouvrir()}>Créer un groupe</Bouton>}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {groupes.map((g, i) => {
            const n = utilisations(g.id);
            return (
              <Carte key={g.id} padding={false}>
                <div className="flex items-start gap-2 border-b border-bordure px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-display text-base font-semibold text-encre">{g.nom}</h3>
                    <p className="text-xs text-texte-secondaire">
                      {resumeGroupe(g)} · {n ? `${n} plat${n > 1 ? "s" : ""}` : "aucun plat"}
                    </p>
                  </div>
                  {g.caisse ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-texte-secondaire">
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      Géré par votre caisse
                    </span>
                  ) : (<>
                  <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Monter ${g.nom}`} disabled={i === 0} onClick={() => deplacer(i, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                  <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Descendre ${g.nom}`} disabled={i === groupes.length - 1} onClick={() => deplacer(i, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                  <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Modifier ${g.nom}`} onClick={() => ouvrir(g)}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                  <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Supprimer ${g.nom}`} onClick={() => setSuppression(g)}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                  </>)}
                </div>
                <ul className="divide-y divide-bordure">
                  {g.options.map((o) => (
                    <li key={o.id} className="flex items-center gap-3 px-4 py-2">
                      <span className={`min-w-0 flex-1 truncate text-sm ${o.rupture ? "text-texte-secondaire line-through" : "text-encre"}`}>{o.nom}</span>
                      <span className="text-sm text-texte-secondaire tabular-nums">{o.prix ? `+${formaterPrix(o.prix, devise)}` : "inclus"}</span>
                      <button
                        type="button"
                        aria-pressed={o.rupture}
                        disabled={occupe === o.id}
                        onClick={() => basculerOption(g, o.id, !o.rupture)}
                        className={`min-h-10 w-28 shrink-0 rounded-lg border px-2 text-xs font-semibold ${o.rupture ? "border-attention bg-attention-pastel text-attention-pastel-texte" : "border-bordure-forte bg-carte text-encre hover:bg-brume"}`}
                        aria-label={o.rupture ? `Remettre ${o.nom} en vente` : `Marquer ${o.nom} en rupture`}
                      >
                        {o.rupture ? "Remettre" : "Rupture"}
                      </button>
                    </li>
                  ))}
                </ul>
              </Carte>
            );
          })}
        </div>
      )}

      <Modale
        ouvert={!!saisie}
        largeur="lg"
        titre={saisie?.id ? "Modifier le groupe d'options" : "Nouveau groupe d'options"}
        onFermer={() => setSaisie(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setSaisie(null)}>
              Annuler
            </Bouton>
            <Bouton onClick={enregistrer} disabled={occupe === "saisie"}>
              Enregistrer
            </Bouton>
          </>
        }
      >
        {saisie && (
          <div className="space-y-4">
            <label className="block text-sm font-medium text-encre">
              Nom du groupe
              <input value={saisie.nom} maxLength={60} placeholder="Cuisson, Sauce, Suppléments…" onChange={(ev) => setSaisie({ ...saisie, nom: ev.target.value })} className={`${CLASSES_CHAMP} mt-1.5 h-11 lg:h-10`} />
            </label>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-encre">Le client choisit</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ["unique", "Une seule option", "Cuisson, taille, sauce…"],
                    ["multiple", "Plusieurs options", "Suppléments, garnitures…"],
                  ] as const
                ).map(([v, titre, aide]) => (
                  <label key={v} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 ${saisie.choix === v ? "border-encre bg-brume" : "border-bordure-forte"}`}>
                    <input
                      type="radio"
                      name="choix"
                      checked={saisie.choix === v}
                      onChange={() => setSaisie({ ...saisie, choix: v, minimum: saisie.obligatoire ? 1 : 0, maximum: v === "unique" ? 1 : Math.max(2, saisie.options.length) })}
                      className="mt-0.5 accent-encre"
                    />
                    <span>
                      <span className="block text-sm font-medium text-encre">{titre}</span>
                      <span className="block text-xs text-texte-secondaire">{aide}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-wrap items-end gap-4">
              <label className="flex min-h-11 items-center gap-2 text-sm text-encre">
                <input type="checkbox" checked={saisie.obligatoire} onChange={(ev) => setSaisie({ ...saisie, obligatoire: ev.target.checked, minimum: ev.target.checked ? Math.max(1, saisie.minimum) : 0 })} className="h-4 w-4 accent-encre" />
                Choix obligatoire
              </label>
              {saisie.choix === "multiple" && (
                <>
                  <label className="text-sm text-encre">
                    Minimum
                    <input type="number" min={saisie.obligatoire ? 1 : 0} max={20} value={saisie.minimum} disabled={!saisie.obligatoire} onChange={(ev) => setSaisie({ ...saisie, minimum: Number(ev.target.value) })} className={`${CLASSES_CHAMP} mt-1 h-11 w-24 lg:h-10`} />
                  </label>
                  <label className="text-sm text-encre">
                    Maximum
                    <input type="number" min={1} max={20} value={saisie.maximum} onChange={(ev) => setSaisie({ ...saisie, maximum: Number(ev.target.value) })} className={`${CLASSES_CHAMP} mt-1 h-11 w-24 lg:h-10`} />
                  </label>
                </>
              )}
            </div>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-encre">Options</legend>
              <ul className="space-y-2">
                {saisie.options.map((o, i) => (
                  <li key={o.id ?? i} className="flex flex-wrap items-center gap-2">
                    <input
                      value={o.nom}
                      maxLength={60}
                      placeholder={i === 0 ? "Saignant" : "Option"}
                      aria-label={`Nom de l'option ${i + 1}`}
                      onChange={(ev) => setSaisie({ ...saisie, options: saisie.options.map((x, j) => (j === i ? { ...x, nom: ev.target.value } : x)) })}
                      className={`${CLASSES_CHAMP} h-11 min-w-0 flex-1 lg:h-10`}
                    />
                    <input
                      value={o.prix}
                      inputMode="decimal"
                      placeholder="+ 0"
                      aria-label={`Supplément de l'option ${i + 1} (${devise})`}
                      onChange={(ev) => setSaisie({ ...saisie, options: saisie.options.map((x, j) => (j === i ? { ...x, prix: ev.target.value } : x)) })}
                      className={`${CLASSES_CHAMP} h-11 w-24 text-right lg:h-10`}
                    />
                    <input
                      value={o.ref ?? ""}
                      maxLength={100}
                      placeholder="Réf. caisse"
                      aria-label={`Référence caisse de l'option ${i + 1} (facultatif)`}
                      title="Référence caisse (facultatif) : code du produit dans votre caisse, envoyé avec les commandes"
                      onChange={(ev) => setSaisie({ ...saisie, options: saisie.options.map((x, j) => (j === i ? { ...x, ref: ev.target.value } : x)) })}
                      className={`${CLASSES_CHAMP} order-last h-11 w-full font-mono text-xs sm:order-none sm:w-28 lg:h-10`}
                    />
                    <label className="flex shrink-0 items-center gap-1 text-xs text-texte-secondaire">
                      <input type="checkbox" checked={o.rupture} onChange={(ev) => setSaisie({ ...saisie, options: saisie.options.map((x, j) => (j === i ? { ...x, rupture: ev.target.checked } : x)) })} className="accent-encre" />
                      Rupture
                    </label>
                    <button type="button" className="rounded p-2 text-texte-secondaire hover:bg-brume disabled:opacity-30" aria-label={`Retirer l'option ${i + 1}`} disabled={saisie.options.length === 1} onClick={() => setSaisie({ ...saisie, options: saisie.options.filter((_, j) => j !== i) })}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <Bouton variante="discret" taille="petit" className="mt-2" icone={<Plus className="h-3.5 w-3.5" aria-hidden="true" />} disabled={saisie.options.length >= 30} onClick={() => setSaisie({ ...saisie, options: [...saisie.options, { nom: "", prix: "", rupture: false }] })}>
                Ajouter une option
              </Bouton>
              <p className="mt-1 text-xs text-texte-secondaire">Supplément en {devise === "XOF" ? "F CFA" : "euros"}, laissé vide si l&apos;option est incluse.</p>
            </fieldset>
            <p className="text-xs text-texte-secondaire">
              Résumé : <Pastille>{resumeGroupe(saisie)}</Pastille>
            </p>
            {erreur && <p role="alert" className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{erreur}</p>}
          </div>
        )}
      </Modale>
      <Modale
        ouvert={!!suppression}
        largeur="sm"
        titre="Supprimer ce groupe ?"
        description={suppression ? `« ${suppression.nom} » sera retiré de ${utilisations(suppression.id)} plat(s).` : undefined}
        onFermer={() => setSuppression(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setSuppression(null)}>
              Annuler
            </Bouton>
            <Bouton variante="danger" onClick={supprimer} disabled={occupe === "suppression"}>
              Supprimer
            </Bouton>
          </>
        }
      />
    </div>
  );
}
