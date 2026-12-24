"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Camera, ChevronLeft, Plus, Trash2, X } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  allerAuPremierChampEnErreur,
  Bouton,
  BoutonLien,
  Carte,
  CLASSES_CHAMP,
  demasquerElement,
  EnTeteCarte,
  masquerElement,
  notifier,
  secoursDashboard,
  supprimerAvecAnnulation,
  useAction,
  useModificationsNonEnregistrees,
} from "@/components/ui";
import { JOURS } from "@/lib/horaires/horaires-commun";
import { formaterPrix, lirePrix, SERVICES, STATUTS_VENTE, TAUX_TVA, type Formule, type Service, type StatutVente } from "@/lib/restaurant/menu-commun";
import type { MenuClient } from "../../../donnees";
import { envoyerPhoto, Vignette } from "../../commun";

type EtapeSaisie = { cle: string; id?: string; nom: string; quantite: number; produits: { produit_id: string; supplement: string }[] };
type Saisie = { nom: string; description: string; prix: string; taux_tva: string; ref_caisse: string; service: Service; jours: number[]; statut: StatutVente; etapes: EtapeSaisie[] };

const CHAMP = `${CLASSES_CHAMP} h-11 lg:h-10`;
let compteur = 0;
const nouvelleCle = () => `e${++compteur}`;

function depuis(f: Formule | null): Saisie {
  return {
    nom: f?.nom ?? "",
    description: f?.description ?? "",
    prix: f ? String(f.prix).replace(".", ",") : "",
    taux_tva: f?.taux_tva === null || f?.taux_tva === undefined ? "" : String(f.taux_tva),
    ref_caisse: f?.ref_caisse ?? "",
    service: f?.service ?? "journee",
    jours: f?.jours ?? [1, 2, 3, 4, 5, 6, 7],
    statut: f?.statut ?? "en_vente",
    etapes: f
      ? f.etapes.map((e) => ({ cle: nouvelleCle(), id: e.id, nom: e.nom, quantite: e.quantite, produits: e.produits.map((c) => ({ produit_id: c.produit_id, supplement: c.supplement ? String(c.supplement).replace(".", ",") : "" })) }))
      : [
          { cle: nouvelleCle(), nom: "Plat", quantite: 1, produits: [] },
          { cle: nouvelleCle(), nom: "Boisson", quantite: 1, produits: [] },
        ],
  };
}

// Fiche d'une formule : prix fixe, étapes (« 1 plat parmi… ») avec un
// supplément éventuel par plat, disponibilité.
export function FicheFormule({ menu, formule }: { menu: MenuClient; formule: Formule | null }) {
  const router = useRouter();
  const e = menu.etablissement;
  const [s, setS] = useState<Saisie>(() => depuis(formule));
  const [photo, setPhoto] = useState<string | null>(formule?.photo_chemin ? menu.photos[formule.photo_chemin] ?? null : null);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [erreurs, setErreurs] = useState<{ nom?: string; prix?: string }>({});
  const action = useAction();
  const { marquerEnregistre } = useModificationsNonEnregistrees(s);
  const entreePhoto = useRef<HTMLInputElement>(null);
  const retour = `/dashboard/restaurant/menu?vue=formules&e=${e.id}`;
  const categories = [...menu.categories].sort((a, b) => a.position - b.position);
  const prixLu = lirePrix(s.prix, e.devise);
  const maj = (p: Partial<Saisie>) => {
    setErreurs((x) => (Object.keys(x).length ? Object.fromEntries(Object.entries(x).filter(([k]) => !(k in p))) : x));
    setS((x) => ({ ...x, ...p }));
  };
  const majEtape = (cle: string, p: Partial<EtapeSaisie>) => maj({ etapes: s.etapes.map((x) => (x.cle === cle ? { ...x, ...p } : x)) });

  function basculerProduit(etape: EtapeSaisie, produitId: string) {
    const present = etape.produits.some((c) => c.produit_id === produitId);
    majEtape(etape.cle, { produits: present ? etape.produits.filter((c) => c.produit_id !== produitId) : [...etape.produits, { produit_id: produitId, supplement: "" }] });
  }

  function deplacer(i: number, sens: number) {
    const l = [...s.etapes];
    const [x] = l.splice(i, 1);
    l.splice(i + sens, 0, x);
    maj({ etapes: l });
  }

  async function enregistrer() {
    const fautes: typeof erreurs = {};
    if (!s.nom.trim()) fautes.nom = "Donnez un nom à la formule.";
    if (prixLu === null) fautes.prix = s.prix.trim() ? "Prix illisible : écrivez un nombre, par exemple 5 000." : "Indiquez le prix.";
    setErreurs(fautes);
    if (Object.keys(fautes).length) {
      notifier.erreur("La formule n'est pas enregistrée : corrigez les champs en rouge.");
      allerAuPremierChampEnErreur();
      return;
    }
    const r = await action.executer(
      () =>
        ecrireDashboard<{ id: string }>("restaurant.formule.enregistrer", {
          etablissementId: e.id,
          ...(formule ? { id: formule.id } : {}),
          formule: {
            ...s,
            taux_tva: s.taux_tva === "" ? null : s.taux_tva,
            etapes: s.etapes.map((x) => ({ id: x.id, nom: x.nom, quantite: x.quantite, produits: x.produits })),
          },
        }),
      { succes: "Formule enregistrée" }
    );
    if (!r?.ok) return;
    marquerEnregistre();
    if (!formule) router.replace(`/dashboard/restaurant/menu/formule/${r.data.id}?e=${e.id}`);
    else router.refresh();
  }

  async function choisirPhoto(f: File | undefined) {
    if (!f || !formule) return;
    setOccupe("photo");
    const r = await envoyerPhoto(f, "formule", formule.id);
    setOccupe(null);
    if ("erreur" in r) return void notifier.erreur(r.erreur);
    setPhoto(r.url);
    notifier.succes("Photo ajoutée");
    router.refresh();
  }

  // Formule masquée du menu tout de suite, supprimée au bout de 6 s sauf « Annuler ».
  function supprimer() {
    if (!formule) return;
    supprimerAvecAnnulation({
      message: `« ${formule.nom} » supprimée`,
      masquer: () => {
        masquerElement(formule.id);
        marquerEnregistre(s);
        router.push(retour);
      },
      restaurer: () => demasquerElement(formule.id),
      executer: () => ecrireDashboard("restaurant.formule.supprimer", { id: formule.id }),
      envoiDeSecours: secoursDashboard("restaurant.formule.supprimer", { id: formule.id }),
      apres: () => {
        router.refresh();
        setTimeout(() => demasquerElement(formule.id), 1500);
      },
    });
  }

  const valeurMin = s.etapes.reduce((t, etape) => {
    const prix = etape.produits.map((c) => menu.produits.find((p) => p.id === c.produit_id)?.prix ?? 0).sort((a, b) => a - b);
    return t + prix.slice(0, etape.quantite).reduce((a, b) => a + b, 0);
  }, 0);

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4">
        <BoutonLien href={retour} variante="discret" taille="petit" icone={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}>
          Formules
        </BoutonLien>
      </div>
      <h1 className="mb-5 font-display text-2xl font-semibold text-encre">{formule ? formule.nom : "Nouvelle formule"}</h1>

      <div className="space-y-5">
        <Carte>
          <EnTeteCarte titre="La formule" />
          <div className="mt-4 grid gap-4 md:grid-cols-[1fr_auto]">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-encre sm:col-span-2">
                Nom
                <input value={s.nom} maxLength={80} onChange={(ev) => maj({ nom: ev.target.value })} placeholder="Menu du midi" aria-invalid={erreurs.nom ? true : undefined} className={`${CHAMP} mt-1.5`} />
                {erreurs.nom && <span className="mt-1 block text-xs font-medium text-erreur">{erreurs.nom}</span>}
              </label>
              <label className="block text-sm font-medium text-encre sm:col-span-2">
                Description (facultatif)
                <textarea value={s.description} maxLength={500} rows={2} onChange={(ev) => maj({ description: ev.target.value })} className={`${CLASSES_CHAMP} mt-1.5 py-2`} />
              </label>
              <label className="block text-sm font-medium text-encre">
                Prix TTC ({e.devise === "XOF" ? "F CFA" : "€"})
                <input value={s.prix} inputMode="decimal" onChange={(ev) => maj({ prix: ev.target.value })} aria-invalid={(s.prix !== "" && prixLu === null) || Boolean(erreurs.prix) || undefined} className={`${CHAMP} mt-1.5 text-right tabular-nums`} />
                {erreurs.prix && <span className="mt-1 block text-xs font-medium text-erreur">{erreurs.prix}</span>}
                {valeurMin > 0 && <span className="mt-1 block text-xs font-normal text-texte-secondaire">Les plats choisis séparément coûtent au moins {formaterPrix(valeurMin, e.devise)}.</span>}
              </label>
              <label className="block text-sm font-medium text-encre">
                TVA
                <select value={s.taux_tva} onChange={(ev) => maj({ taux_tva: ev.target.value })} className={`${CHAMP} mt-1.5`}>
                  <option value="">Non précisée</option>
                  {TAUX_TVA.map((t) => (
                    <option key={t} value={String(t)}>
                      {String(t).replace(".", ",")} %
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-medium text-encre">
                Référence caisse <span className="font-normal text-texte-secondaire">(facultatif)</span>
                <input value={s.ref_caisse} maxLength={100} onChange={(ev) => maj({ ref_caisse: ev.target.value })} placeholder="Ex. MENU-MIDI" className={`${CHAMP} mt-1.5 font-mono`} />
                <span className="mt-1 block text-xs font-normal text-texte-secondaire">Code de cette formule dans votre caisse, envoyé avec les commandes (HubRise).</span>
              </label>
            </div>
            <div className="flex items-center gap-3 md:w-40 md:flex-col md:items-stretch">
              <Vignette url={photo} nom={s.nom || "Formule"} taille="h-24 w-24 md:h-auto md:w-full md:aspect-square" />
              <input ref={entreePhoto} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(ev) => choisirPhoto(ev.target.files?.[0])} />
              <Bouton variante="secondaire" taille="petit" icone={<Camera className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => entreePhoto.current?.click()} disabled={!formule || occupe === "photo"} title={formule ? undefined : "Enregistrez d'abord la formule"}>
                {photo ? "Changer" : "Photo"}
              </Bouton>
            </div>
          </div>
        </Carte>

        <Carte>
          <EnTeteCarte titre="Étapes" description="À chaque étape, le client choisit parmi les plats cochés. Ajoutez un supplément pour un plat plus cher (laissez vide sinon)." />
          <ol className="mt-4 space-y-4">
            {s.etapes.map((etape, i) => (
              <li key={etape.cle} className="rounded-xl border border-bordure">
                <div className="flex flex-wrap items-end gap-3 border-b border-bordure bg-brume/60 px-3 py-3 sm:px-4">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center self-center rounded-full bg-encre text-xs font-semibold text-white">{i + 1}</span>
                  <label className="min-w-0 flex-1 basis-[11rem] text-sm font-medium text-encre">
                    Nom de l&apos;étape
                    <input value={etape.nom} maxLength={60} onChange={(ev) => majEtape(etape.cle, { nom: ev.target.value })} placeholder="Plat, Boisson, Dessert…" className={`${CHAMP} mt-1`} />
                  </label>
                  <label className="text-sm font-medium text-encre">
                    Quantité
                    <select value={etape.quantite} onChange={(ev) => majEtape(etape.cle, { quantite: Number(ev.target.value) })} className={`${CHAMP} mt-1 !w-20 shrink-0`}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <span className="flex gap-1">
                    <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Monter l'étape ${i + 1}`} disabled={i === 0} onClick={() => deplacer(i, -1)}>
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Bouton>
                    <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Descendre l'étape ${i + 1}`} disabled={i === s.etapes.length - 1} onClick={() => deplacer(i, 1)}>
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </Bouton>
                    <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Retirer l'étape ${i + 1}`} disabled={s.etapes.length === 1} onClick={() => maj({ etapes: s.etapes.filter((x) => x.cle !== etape.cle) })}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </Bouton>
                  </span>
                </div>
                <div className="space-y-3 px-3 py-3 sm:px-4">
                  <p className="text-sm text-texte-secondaire">
                    <span className="font-medium text-encre">
                      {etape.quantite} {etape.nom.toLowerCase() || "plat"}
                    </span>{" "}
                    parmi {etape.produits.length} plat{etape.produits.length > 1 ? "s" : ""} coché{etape.produits.length > 1 ? "s" : ""}
                  </p>
                  {categories.map((c) => {
                    const plats = menu.produits.filter((p) => p.categorie_id === c.id && p.statut !== "masque").sort((a, b) => a.position - b.position);
                    if (!plats.length) return null;
                    return (
                      <fieldset key={c.id}>
                        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-texte-secondaire">{c.nom}</legend>
                        <ul className="grid gap-x-4 sm:grid-cols-2">
                          {plats.map((p) => {
                            const choix = etape.produits.find((x) => x.produit_id === p.id);
                            return (
                              <li key={p.id} className="flex min-h-11 items-center gap-2">
                                <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-encre">
                                  <input type="checkbox" checked={!!choix} onChange={() => basculerProduit(etape, p.id)} className="h-4 w-4 shrink-0 accent-encre" />
                                  <span className="truncate">{p.nom}</span>
                                  <span className="shrink-0 text-xs text-texte-secondaire tabular-nums">{formaterPrix(p.prix, e.devise)}</span>
                                </label>
                                {choix && (
                                  <input
                                    value={choix.supplement}
                                    inputMode="decimal"
                                    placeholder="+ 0"
                                    aria-label={`Supplément pour ${p.nom}`}
                                    onChange={(ev) => majEtape(etape.cle, { produits: etape.produits.map((x) => (x.produit_id === p.id ? { ...x, supplement: ev.target.value } : x)) })}
                                    className={`${CLASSES_CHAMP} h-9 !w-20 shrink-0 text-right`}
                                  />
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </fieldset>
                    );
                  })}
                </div>
              </li>
            ))}
          </ol>
          <Bouton variante="secondaire" taille="petit" className="mt-3" icone={<Plus className="h-3.5 w-3.5" aria-hidden="true" />} disabled={s.etapes.length >= 8} onClick={() => maj({ etapes: [...s.etapes, { cle: nouvelleCle(), nom: "", quantite: 1, produits: [] }] })}>
            Ajouter une étape
          </Bouton>
        </Carte>

        <Carte>
          <EnTeteCarte titre="Disponibilité" />
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <label className="block text-sm font-medium text-encre">
              Statut
              <select value={s.statut} onChange={(ev) => maj({ statut: ev.target.value as StatutVente })} className={`${CHAMP} mt-1.5`}>
                {STATUTS_VENTE.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.libelle}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium text-encre">
              Service
              <select value={s.service} onChange={(ev) => maj({ service: ev.target.value as Service })} className={`${CHAMP} mt-1.5`}>
                {SERVICES.map((sv) => (
                  <option key={sv.code} value={sv.code}>
                    {sv.libelle}
                  </option>
                ))}
              </select>
            </label>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-encre">Jours</legend>
              <div className="flex flex-wrap gap-1.5">
                {JOURS.map((j) => {
                  const actif = s.jours.includes(j.valeur);
                  return (
                    <button
                      key={j.valeur}
                      type="button"
                      aria-pressed={actif}
                      aria-label={j.label}
                      onClick={() => maj({ jours: actif ? s.jours.filter((x) => x !== j.valeur) : [...s.jours, j.valeur].sort() })}
                      className={`min-h-10 rounded-full border px-2.5 text-sm ${actif ? "border-encre bg-encre text-white" : "border-bordure-forte bg-carte text-encre"}`}
                    >
                      {j.abrege}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          </div>
        </Carte>
      </div>

      <div className="sticky -bottom-5 z-20 -mx-4 mt-5 border-t border-bordure bg-carte/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border sm:shadow-[var(--shadow-flottant)] lg:-bottom-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {formule && (
            <Bouton variante="danger" icone={<Trash2 className="h-4 w-4" aria-hidden="true" />} onClick={supprimer}>
              <span className="hidden sm:inline">Supprimer</span>
            </Bouton>
          )}
          <BoutonLien href={retour} variante="secondaire">
            Fermer
          </BoutonLien>
          <Bouton onClick={enregistrer} etat={action.etat}>
            Enregistrer
          </Bouton>
        </div>
      </div>


    </div>
  );
}
