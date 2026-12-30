"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, X } from "lucide-react";
import {
  allerAuPremierChampEnErreur,
  Bouton,
  Carte,
  Champ,
  CLASSES_CHAMP,
  demasquerElement,
  EnTeteCarte,
  ListeDeroulante,
  masquerElement,
  notifier,
  Pastille,
  secoursDashboard,
  supprimerAvecAnnulation,
  useAction,
  useModificationsNonEnregistrees,
} from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { formaterPrix, type Devise } from "@/lib/commandes/prix-commun";
import {
  AXES_PROPOSES,
  estAxePropose,
  exempleValeurs,
  combinaisons,
  combinaisonsManquantes,
  etatPromotion,
  libelleVariante,
  LIMITES_CATALOGUE,
  lirePrixCatalogue,
  memeTexte,
  nouvelleLigne,
  prixVariante,
  regenererVariantes,
  validerProduit,
  validerPromotion,
  type AxeSaisi,
  type ErreurProduit,
  type LigneVariante,
  type Produit,
  type Rayon,
} from "@/lib/commerce/catalogue-commun";
import { CHAMP } from "../../../commun";

type Saisie = {
  nom: string;
  description: string;
  marque: string;
  matiere: string;
  guide_tailles: string;
  rayon_id: string;
  prix: string;
  prix_barre: string;
  promo: { type: "" | "pourcentage" | "montant"; valeur: string; debut: string; fin: string };
  statut: "en_vente" | "masque";
  suivi_stock: boolean;
  seuil_stock_bas: string;
  axes: AxeSaisi[];
  variantes: LigneVariante[];
};

const montant = (v: number | null) => (v === null ? "" : String(v).replace(".", ","));

function depuis(p: Produit | null): Saisie {
  return {
    nom: p?.nom ?? "",
    description: p?.description ?? "",
    marque: p?.marque ?? "",
    matiere: p?.matiere ?? "",
    guide_tailles: p?.guide_tailles ?? "",
    rayon_id: p?.rayon_id ?? "",
    prix: montant(p?.prix ?? null),
    prix_barre: montant(p?.prix_barre ?? null),
    promo: { type: p?.promotion?.type ?? "", valeur: montant(p?.promotion?.valeur ?? null), debut: p?.promotion?.debut ?? "", fin: p?.promotion?.fin ?? "" },
    statut: p?.statut ?? "en_vente",
    suivi_stock: p?.suivi_stock ?? true,
    seuil_stock_bas: String(p?.seuil_stock_bas ?? 3),
    axes: (p?.axes ?? []).map((a, i) => ({ id: `a${i}`, ...a, libre: !estAxePropose(a.nom) })),
    variantes: p ? p.variantes.map((v) => ({ id: v.id, valeurs: v.valeurs, sku: v.sku ?? "", code_barres: v.code_barres ?? "", prix: montant(v.prix), stock: String(v.stock), stockInitial: String(v.stock), reserve: v.reserve, actif: v.actif })) : [nouvelleLigne([])],
  };
}

function versPayload(s: Saisie, id: string | undefined) {
  return {
    ...s,
    id,
    rayon_id: s.rayon_id || null,
    promotion: s.promo.type ? { ...s.promo } : null,
    axes: s.axes.filter((a) => a.valeurs.length || a.nom.trim()).map(({ nom, valeurs }) => ({ nom, valeurs })),
    // Stock envoyé seulement s'il a été changé ici : une vente faite entre-temps n'est pas effacée.
    variantes: s.variantes.map((v) => ({ id: v.id, valeurs: v.valeurs, sku: v.sku, code_barres: v.code_barres, prix: v.prix, actif: v.actif, stock: v.stockInitial !== null && v.stock.trim() === v.stockInitial ? null : v.stock || (v.stockInitial !== null ? "0" : null) })),
  };
}

export function FicheProduit({ produit, rayons, devise, jour, boutiqueId, retour, photos }: { produit: Produit | null; rayons: Rayon[]; devise: Devise; jour: string; boutiqueId: string; retour: string; photos: ReactNode }) {
  const router = useRouter();
  const action = useAction();
  const [s, setS] = useState<Saisie>(() => depuis(produit));
  const [faute, setFaute] = useState<ErreurProduit | null>(null);
  const [stockCommun, setStockCommun] = useState("");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees(s);
  const maj = (p: Partial<Saisie>) => {
    setFaute(null);
    setS((x) => ({ ...x, ...p }));
  };
  const err = (c: ErreurProduit["champ"]) => (faute?.champ === c ? faute!.erreur : null);
  const avecAxes = s.axes.some((a) => a.valeurs.length);
  const manquantes = combinaisonsManquantes(s.axes.filter((a) => a.valeurs.length), s.variantes);
  const retirees = produit?.variantes.filter((v) => v.stock > 0 && !s.variantes.some((x) => x.id === v.id)) ?? [];

  const prixLu = lirePrixCatalogue(s.prix, devise);
  const promo = s.promo.type ? validerPromotion(s.promo, devise) : { ok: null };
  const promotion = "ok" in promo ? promo.ok : null;
  const etatPromo = etatPromotion(promotion, jour);
  const apercu = prixLu !== null && promotion ? prixVariante({ prix: prixLu, prix_barre: null, promotion: { ...promotion, debut: null, fin: null } }, null, jour, devise) : null;

  function majAxes(axes: AxeSaisi[]) {
    if (combinaisons(axes.filter((a) => a.valeurs.length)).length > LIMITES_CATALOGUE.variantes) return void notifier.erreur(`${LIMITES_CATALOGUE.variantes} variantes au plus par produit : retirez des valeurs.`);
    maj({ axes, variantes: regenererVariantes(s.axes, axes, s.variantes) });
  }
  const majVariante = (i: number, p: Partial<LigneVariante>) => maj({ variantes: s.variantes.map((v, k) => (k === i ? { ...v, ...p } : v)) });

  async function enregistrer() {
    const payload = versPayload(s, produit?.id);
    const v = validerProduit(payload, devise);
    const signaler = (f: ErreurProduit) => {
      setFaute(f);
      notifier.erreur(f.erreur);
      allerAuPremierChampEnErreur();
    };
    if ("erreur" in v) return signaler(v);
    const r = await action.executer(() => ecrireDashboard<{ id: string; stockLimite: boolean; produit: Produit }>("commerce.produit.enregistrer", { boutiqueId, produit: payload }), { succes: "Produit enregistré", sansNotificationErreur: true });
    if (!r) return;
    if (!r.ok) return signaler({ erreur: r.error, champ: (r.details as { champ?: ErreurProduit["champ"] } | undefined)?.champ });
    if (r.data.stockLimite) notifier.info("Stock gardé au nombre de pièces réservées par des commandes");
    const enregistre = depuis(r.data.produit);
    setS(enregistre);
    marquerEnregistre(enregistre);
    if (!produit) router.replace(`/dashboard/commerce/catalogue/produit/${r.data.id}?e=${boutiqueId}`);
    else router.refresh();
  }

  function supprimer() {
    if (!produit) return;
    supprimerAvecAnnulation({
      message: `« ${produit.nom} » supprimé`,
      masquer: () => {
        masquerElement(produit.id);
        marquerEnregistre(s);
        router.push(retour);
      },
      restaurer: () => demasquerElement(produit.id),
      executer: () => ecrireDashboard("commerce.produit.supprimer", { id: produit.id }),
      envoiDeSecours: secoursDashboard("commerce.produit.supprimer", { id: produit.id }),
      apres: () => {
        router.refresh();
        setTimeout(() => demasquerElement(produit.id), 1500);
      },
    });
  }

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 break-words font-display text-2xl font-semibold text-encre">{produit ? produit.nom : "Nouveau produit"}</h1>
        {s.statut === "masque" && <Pastille>Masqué</Pastille>}
      </div>
      <div className="space-y-5">
        <Carte>
          <EnTeteCarte titre="Le produit" />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Champ className="sm:col-span-2" label="Nom" value={s.nom} maxLength={120} placeholder="Robe Awa" erreur={err("nom")} onChange={(e) => maj({ nom: e.target.value })} />
            <label className="block text-sm font-medium text-encre sm:col-span-2">
              Description
              <textarea value={s.description} maxLength={1500} rows={3} onChange={(e) => maj({ description: e.target.value })} placeholder="Ce que vos clients doivent savoir : coupe, usage, entretien…" className={`${CLASSES_CHAMP} mt-1.5 py-2`} />
            </label>
            <ListeDeroulante label="Rayon" value={s.rayon_id} onChange={(e) => maj({ rayon_id: e.target.value })}>
              <option value="">Sans rayon</option>
              {rayons.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nom}
                </option>
              ))}
            </ListeDeroulante>
            <ListeDeroulante label="Statut" value={s.statut} onChange={(e) => maj({ statut: e.target.value as Saisie["statut"] })}>
              <option value="en_vente">En vente</option>
              <option value="masque">Masqué : jamais proposé aux clients</option>
            </ListeDeroulante>
            <Champ label="Marque (facultatif)" value={s.marque} maxLength={60} onChange={(e) => maj({ marque: e.target.value })} />
            <Champ label="Matière (facultatif)" value={s.matiere} maxLength={200} placeholder="100 % coton" onChange={(e) => maj({ matiere: e.target.value })} />
          </div>
        </Carte>

        <Carte>
          <EnTeteCarte titre="Prix" />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Champ label={`Prix de vente (${devise === "XOF" ? "F CFA" : "€"})`} value={s.prix} inputMode="decimal" placeholder={devise === "XOF" ? "15 000" : "29,90"} erreur={err("prix")} onChange={(e) => maj({ prix: e.target.value })} />
            <Champ label="Prix barré (facultatif)" value={s.prix_barre} inputMode="decimal" aide="Ancien prix affiché barré à côté du prix de vente." erreur={err("prix_barre")} onChange={(e) => maj({ prix_barre: e.target.value })} />
            <ListeDeroulante label="Promotion" value={s.promo.type} erreur={err("promotion")} onChange={(e) => maj({ promo: { ...s.promo, type: e.target.value as Saisie["promo"]["type"] } })}>
              <option value="">Aucune</option>
              <option value="pourcentage">Remise en pourcentage</option>
              <option value="montant">Remise en montant</option>
            </ListeDeroulante>
            {s.promo.type && (
              <>
                <Champ label={s.promo.type === "pourcentage" ? "Remise (%)" : `Remise (${devise === "XOF" ? "F CFA" : "€"})`} value={s.promo.valeur} inputMode="decimal" onChange={(e) => maj({ promo: { ...s.promo, valeur: e.target.value } })} />
                <Champ label="Du (facultatif)" type="date" value={s.promo.debut} onChange={(e) => maj({ promo: { ...s.promo, debut: e.target.value } })} />
                <Champ label="Au, jour compris (facultatif)" type="date" value={s.promo.fin} onChange={(e) => maj({ promo: { ...s.promo, fin: e.target.value } })} />
                {apercu && (
                  <p className="text-sm text-texte-secondaire sm:col-span-2">
                    {etatPromo === "active" ? "En cours : " : etatPromo === "a_venir" ? "À venir : " : "Terminée : "}
                    <strong className="font-medium text-encre">{formaterPrix(apercu.prix, devise)}</strong>
                    {apercu.barre !== null ? <> au lieu de <s>{formaterPrix(apercu.barre, devise)}</s></> : ". La remise dépasse le prix : elle ne s'applique pas."}
                  </p>
                )}
              </>
            )}
          </div>
        </Carte>

        {photos ?? (
          <Carte>
            <EnTeteCarte titre="Photos" description="Enregistrez le produit pour ajouter ses photos." />
          </Carte>
        )}

        <Carte>
          <EnTeteCarte titre="Caractéristiques" description="Taille, couleur, pointure… Chaque combinaison devient une variante avec son stock. Laissez vide pour un article unique." />
          <div className="mt-4 space-y-4">
            {err("axes") && (
              <p aria-invalid="true" tabIndex={-1} className="text-sm font-medium text-erreur">
                {err("axes")}
              </p>
            )}
            {s.axes.map((a) => (
              <Caracteristique key={a.id} axe={a} onChanger={(x) => majAxes(s.axes.map((y) => (y.id === a.id ? x : y)))} onRetirer={() => majAxes(s.axes.filter((y) => y.id !== a.id))} />
            ))}
            {s.axes.length < LIMITES_CATALOGUE.axes && (
              <div className="flex flex-wrap gap-2">
                {AXES_PROPOSES.filter((n) => !s.axes.some((a) => memeTexte(a.nom, n))).map((n) => (
                  <Bouton key={n} variante="secondaire" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => maj({ axes: [...s.axes, { id: crypto.randomUUID(), nom: n, valeurs: [] }] })}>
                    {n}
                  </Bouton>
                ))}
                <Bouton variante="discret" onClick={() => maj({ axes: [...s.axes, { id: crypto.randomUUID(), nom: "", valeurs: [], libre: true }] })}>
                  Autre…
                </Bouton>
              </div>
            )}
          </div>
        </Carte>

        <Carte>
          <EnTeteCarte titre={avecAxes ? `Variantes et stock (${s.variantes.length})` : "Stock et référence"} description={avecAxes ? "Laissez le prix vide pour utiliser le prix de vente du produit." : undefined} />
          <div className="mt-4 space-y-4">
            <label className="flex min-h-11 items-center gap-3 text-sm text-encre">
              <input type="checkbox" checked={s.suivi_stock} onChange={(e) => maj({ suivi_stock: e.target.checked })} className="h-5 w-5 shrink-0 accent-encre" />
              <span>
                Suivre le stock
                <span className="block text-xs text-texte-secondaire">Sans suivi, le produit est toujours disponible (fait sur commande, par exemple).</span>
              </span>
            </label>
            {err("variantes") && (
              <p aria-invalid="true" tabIndex={-1} className="text-sm font-medium text-erreur">
                {err("variantes")}
              </p>
            )}
            {s.suivi_stock && (
              <div className="flex flex-wrap items-end gap-3">
                <Champ className="w-full sm:w-48" label="Alerte stock bas à partir de" value={s.seuil_stock_bas} inputMode="numeric" onChange={(e) => maj({ seuil_stock_bas: e.target.value })} />
                {s.variantes.length > 1 && (
                  <div className="flex w-full items-end gap-2 sm:w-auto">
                    <Champ className="flex-1 sm:w-40 sm:flex-none" label="Même stock partout" value={stockCommun} inputMode="numeric" onChange={(e) => setStockCommun(e.target.value)} />
                    <Bouton variante="secondaire" disabled={!stockCommun.trim()} onClick={() => maj({ variantes: s.variantes.map((v) => ({ ...v, stock: stockCommun.trim() })) })}>
                      Appliquer
                    </Bouton>
                  </div>
                )}
              </div>
            )}
            <ul className="divide-y divide-bordure rounded-lg border border-bordure">
              {s.variantes.map((v, i) => {
                const nom = libelleVariante(v.valeurs) || "Article";
                return (
                  <li key={v.id ?? `n-${v.valeurs.join("|")}`} className={`grid grid-cols-2 items-end gap-3 px-3 py-3 sm:grid-cols-12 ${v.actif ? "" : "bg-brume"}`}>
                    {avecAxes && (
                      <label className="col-span-2 flex min-h-11 items-center gap-2 text-sm font-medium text-encre sm:col-span-3 lg:min-h-10">
                        <input type="checkbox" checked={v.actif} onChange={(e) => majVariante(i, { actif: e.target.checked })} className="h-5 w-5 shrink-0 accent-encre" aria-label={`Proposer ${nom}`} />
                        <span className="min-w-0 break-words">{nom}</span>
                      </label>
                    )}
                    {s.suivi_stock && (
                      <Champ className="sm:col-span-2" label="Stock" value={v.stock} placeholder="0" inputMode="numeric" aide={v.reserve > 0 ? `dont ${v.reserve} réservé${v.reserve > 1 ? "s" : ""}` : undefined} onChange={(e) => majVariante(i, { stock: e.target.value })} />
                    )}
                    {avecAxes && <Champ className="sm:col-span-2" label="Prix" value={v.prix} placeholder={s.prix || "—"} inputMode="decimal" onChange={(e) => majVariante(i, { prix: e.target.value })} />}
                    <Champ className={avecAxes ? "sm:col-span-3" : "sm:col-span-5"} label="Référence" value={v.sku} maxLength={60} onChange={(e) => majVariante(i, { sku: e.target.value })} />
                    <Champ className={avecAxes ? "sm:col-span-2" : "sm:col-span-5"} label="Code-barres" value={v.code_barres} maxLength={60} inputMode="numeric" onChange={(e) => majVariante(i, { code_barres: e.target.value })} />
                  </li>
                );
              })}
            </ul>
            {avecAxes && manquantes.length > 0 && (
              <Bouton
                variante="secondaire"
                onClick={() => {
                  if (s.variantes.length + manquantes.length > LIMITES_CATALOGUE.variantes) return void notifier.erreur(`${LIMITES_CATALOGUE.variantes} variantes au plus par produit.`);
                  maj({ variantes: [...s.variantes, ...manquantes.map(nouvelleLigne)] });
                }}
              >
                {manquantes.length > 1 ? `Ajouter les ${manquantes.length} combinaisons absentes` : `Ajouter « ${libelleVariante(manquantes[0])} »`}
              </Bouton>
            )}
            {retirees.length > 0 && (
              <p className="rounded-lg bg-attention-pastel px-3 py-2 text-sm text-attention-pastel-texte">
                {`À l'enregistrement, ${retirees.length > 1 ? "ces variantes seront supprimées avec leur stock" : "cette variante sera supprimée avec son stock"} : ${retirees.map((v) => `${libelleVariante(v.valeurs) || "article unique"} (${v.stock})`).join(", ")}.`}
              </p>
            )}
          </div>
        </Carte>

        <Carte>
          <EnTeteCarte titre="Guide des tailles" description="L'assistant s'en servira pour conseiller vos clients." />
          <textarea aria-label="Guide des tailles" value={s.guide_tailles} maxLength={1500} rows={4} onChange={(e) => maj({ guide_tailles: e.target.value })} placeholder={"S : poitrine 84-88 cm, taille 66-70 cm\nM : poitrine 88-94 cm, taille 70-76 cm"} className={`${CLASSES_CHAMP} mt-4 py-2`} />
        </Carte>

        <div className="sticky -bottom-5 z-10 -mx-4 flex flex-wrap items-center justify-between gap-2 border-t border-bordure bg-carte px-4 py-3 lg:-bottom-4 lg:mx-0 lg:rounded-lg lg:border">
          {produit ? (
            <Bouton variante="danger" icone={<Trash2 className="h-4 w-4" aria-hidden="true" />} onClick={supprimer}>
              Supprimer
            </Bouton>
          ) : (
            <span />
          )}
          <Bouton onClick={enregistrer} etat={action.etat} disabled={!modifie && !!produit}>
            {produit ? "Enregistrer" : "Créer le produit"}
          </Bouton>
        </div>
      </div>
    </>
  );
}

// Une caractéristique et ses valeurs : Entrée, virgule ou « Ajouter » valide.
function Caracteristique({ axe, onChanger, onRetirer }: { axe: AxeSaisi; onChanger: (a: AxeSaisi) => void; onRetirer: () => void }) {
  const [texte, setTexte] = useState("");
  function ajouter(brut: string) {
    // « 42,5 » reste une seule valeur ; « 42, 43 » en donne deux.
    const valeurs = [...axe.valeurs];
    for (const v of brut.split(/[;|\n]|,(?!\d)/).map((x) => x.trim().slice(0, 40)).filter(Boolean)) if (!valeurs.some((x) => memeTexte(x, v))) valeurs.push(v);
    setTexte("");
    if (valeurs.length > LIMITES_CATALOGUE.valeursParAxe) return void notifier.erreur(`${LIMITES_CATALOGUE.valeursParAxe} valeurs au plus.`);
    if (valeurs.length !== axe.valeurs.length) onChanger({ ...axe, valeurs });
  }
  return (
    <div className="rounded-lg border border-bordure p-3">
      <div className={`flex gap-2 ${axe.libre ? "items-end" : "items-center justify-between"}`}>
        {axe.libre ? (
          <Champ className="min-w-0 flex-1 sm:max-w-60" label="Caractéristique" value={axe.nom} maxLength={30} placeholder="Longueur" onChange={(e) => onChanger({ ...axe, nom: e.target.value })} />
        ) : (
          <p className="text-sm font-semibold text-encre">{axe.nom}</p>
        )}
        <Bouton variante="discret" className="!px-2.5" onClick={onRetirer} aria-label={`Retirer ${axe.nom || "la caractéristique"}`}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Bouton>
      </div>
      {axe.valeurs.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {axe.valeurs.map((v) => (
            <li key={v} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-bordure-forte bg-brume pl-3 pr-1 text-sm text-encre">
              {v}
              <button type="button" className="rounded-full p-1.5 hover:bg-bordure" aria-label={`Retirer ${v}`} onClick={() => onChanger({ ...axe, valeurs: axe.valeurs.filter((x) => x !== v) })}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex gap-2">
        <input
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            ajouter(texte);
          }}
          onBlur={() => ajouter(texte)}
          placeholder={exempleValeurs(axe)}
          aria-label={`Valeurs de ${axe.nom || "la caractéristique"}, séparées par des virgules`}
          className={`${CHAMP} min-w-0 flex-1`}
        />
        <Bouton variante="secondaire" disabled={!texte.trim()} onClick={() => ajouter(texte)}>
          Ajouter
        </Bouton>
      </div>
    </div>
  );
}
