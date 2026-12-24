"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Camera, ChevronLeft, Lock, Trash2, X } from "lucide-react";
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
import {
  ALLERGENES,
  formaterPrix,
  legendeProduit,
  lirePrix,
  MENTIONS,
  SERVICES,
  STATUTS_VENTE,
  TAUX_TVA,
  type Allergene,
  type Mention,
  type Produit,
  type Service,
  type StatutVente,
} from "@/lib/restaurant/menu-commun";
import type { MenuClient } from "../../../donnees";
import { envoyerPhoto, Vignette } from "../../commun";
import { resumeGroupe } from "../../GroupesOptions";
import { MENTION_CAISSE } from "@/lib/restaurant/hubrise/hubrise-commun";

// Mention affichée près d'un champ fourni par la caisse (HubRise).
export function GereParCaisse({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-normal text-texte-secondaire ${className}`}>
      <Lock className="h-3 w-3" aria-hidden="true" />
      {MENTION_CAISSE}
    </span>
  );
}

type Saisie = {
  nom: string;
  description: string;
  categorie_id: string;
  prix: string;
  taux_tva: string;
  mentions: Mention[];
  allergenes: Allergene[];
  service: Service;
  jours: number[];
  statut: StatutVente;
  groupes_options: string[];
  suggestions: string[];
  ref_caisse: string;
};

function depuis(p: Produit | null, categorie: string): Saisie {
  return {
    nom: p?.nom ?? "",
    description: p?.description ?? "",
    categorie_id: p?.categorie_id ?? categorie,
    prix: p ? String(p.prix).replace(".", ",") : "",
    taux_tva: p?.taux_tva === null || p?.taux_tva === undefined ? "" : String(p.taux_tva),
    ref_caisse: p?.ref_caisse ?? "",
    mentions: p?.mentions ?? [],
    allergenes: p?.allergenes ?? [],
    service: p?.service ?? "journee",
    jours: p?.jours ?? [1, 2, 3, 4, 5, 6, 7],
    statut: p?.statut ?? "en_vente",
    groupes_options: p?.groupes_options ?? [],
    suggestions: p?.suggestions ?? [],
  };
}

const CHAMP = `${CLASSES_CHAMP} h-11 lg:h-10`;

function Puce({ actif, onClick, children, label }: { actif: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={actif}
      aria-label={label}
      onClick={onClick}
      className={`min-h-10 rounded-full border px-3 text-sm transition-colors ${actif ? "border-encre bg-encre text-white" : "border-bordure-forte bg-carte text-encre hover:bg-brume"}`}
    >
      {children}
    </button>
  );
}

// Fiche d'un plat : informations, prix et TVA, disponibilité (service, jours,
// statut), options, mentions, 14 allergènes, suggestions et photo, avec
// l'aperçu WhatsApp de la fiche.
export function FichePlat({ menu, produit, categorieInitiale }: { menu: MenuClient; produit: Produit | null; categorieInitiale?: string }) {
  const router = useRouter();
  const e = menu.etablissement;
  const categories = [...menu.categories].sort((a, b) => a.position - b.position);
  const [s, setS] = useState<Saisie>(() => depuis(produit, categories.find((c) => c.id === categorieInitiale)?.id ?? categories[0].id));
  const [photo, setPhoto] = useState<string | null>(produit?.photo_chemin ? menu.photos[produit.photo_chemin] ?? null : null);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [erreurs, setErreurs] = useState<{ nom?: string; prix?: string; jours?: string }>({});
  const action = useAction();
  const { marquerEnregistre } = useModificationsNonEnregistrees(s);
  const [ajoutSuggestion, setAjoutSuggestion] = useState("");
  const entreePhoto = useRef<HTMLInputElement>(null);
  const retour = `/dashboard/restaurant/menu?e=${e.id}`;
  // Menu importé de la caisse : champs fournis par la caisse verrouillés.
  const caisse = menu.source === "hubrise";
  const geres = new Set(caisse ? (produit?.geres_par_caisse ?? []) : []);
  const verrou = (champ: string) => geres.has(champ);
  const maj = (p: Partial<Saisie>) => {
    setErreurs((x) => (Object.keys(x).length ? Object.fromEntries(Object.entries(x).filter(([k]) => !(k in p))) : x));
    setS((x) => ({ ...x, ...p }));
  };

  const prixLu = lirePrix(s.prix, e.devise);
  const autres = menu.produits.filter((p) => p.id !== produit?.id).sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  const apercu: Produit = {
    id: produit?.id ?? "nouveau",
    categorie_id: s.categorie_id,
    nom: s.nom || "Nom du plat",
    description: s.description || null,
    photo_chemin: null,
    prix: prixLu ?? 0,
    taux_tva: null,
    position: 0,
    mentions: s.mentions,
    allergenes: s.allergenes,
    service: s.service,
    jours: s.jours,
    statut: s.statut,
    groupes_options: s.groupes_options,
    suggestions: s.suggestions,
  };

  async function enregistrer(): Promise<string | null> {
    const fautes: typeof erreurs = {};
    if (!s.nom.trim()) fautes.nom = "Donnez un nom au plat.";
    if (prixLu === null) fautes.prix = s.prix.trim() ? "Prix illisible : écrivez un nombre, par exemple 3 500." : "Indiquez le prix.";
    if (s.jours.length === 0) fautes.jours = "Choisissez au moins un jour.";
    setErreurs(fautes);
    if (Object.keys(fautes).length) {
      notifier.erreur("Le plat n'est pas enregistré : corrigez les champs en rouge.");
      allerAuPremierChampEnErreur();
      return null;
    }
    const r = await action.executer(
      () =>
        ecrireDashboard<{ id: string }>("restaurant.produit.enregistrer", {
          etablissementId: e.id,
          ...(produit ? { id: produit.id } : {}),
          produit: { ...s, taux_tva: s.taux_tva === "" ? null : s.taux_tva },
        }),
      { succes: "Plat enregistré" }
    );
    if (!r?.ok) return null;
    marquerEnregistre();
    if (!produit) router.replace(`/dashboard/restaurant/menu/plat/${r.data.id}?e=${e.id}`);
    else router.refresh();
    return r.data.id;
  }

  async function choisirPhoto(f: File | undefined) {
    if (!f) return;
    if (!produit) return void notifier.erreur("Enregistrez d'abord le plat, puis ajoutez sa photo.");
    setOccupe("photo");
    const r = await envoyerPhoto(f, "produit", produit.id);
    setOccupe(null);
    if ("erreur" in r) return void notifier.erreur(r.erreur);
    setPhoto(r.url);
    notifier.succes("Photo ajoutée");
    router.refresh();
  }

  // Photo retirée tout de suite à l'écran, effacée au bout de 6 s sauf « Annuler ».
  function retirerPhoto() {
    if (!produit) return;
    const avant = photo;
    supprimerAvecAnnulation({
      message: "Photo retirée",
      masquer: () => setPhoto(null),
      restaurer: () => setPhoto(avant),
      executer: () => ecrireDashboard("restaurant.photo.retirer", { cible: "produit", id: produit.id }),
      envoiDeSecours: secoursDashboard("restaurant.photo.retirer", { cible: "produit", id: produit.id }),
      apres: () => router.refresh(),
    });
  }

  // Plat masqué du menu tout de suite, supprimé au bout de 6 s sauf « Annuler ».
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
      executer: () => ecrireDashboard("restaurant.produit.supprimer", { id: produit.id }),
      envoiDeSecours: secoursDashboard("restaurant.produit.supprimer", { id: produit.id }),
      apres: () => {
        router.refresh();
        setTimeout(() => demasquerElement(produit.id), 1500);
      },
    });
  }

  function deplacerGroupe(i: number, sens: number) {
    const l = [...s.groupes_options];
    const [x] = l.splice(i, 1);
    l.splice(i + sens, 0, x);
    maj({ groupes_options: l });
  }

  const basculer = <T,>(liste: T[], v: T) => (liste.includes(v) ? liste.filter((x) => x !== v) : [...liste, v]);

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-4 flex items-center gap-2">
        <BoutonLien href={retour} variante="discret" taille="petit" icone={<ChevronLeft className="h-4 w-4" aria-hidden="true" />}>
          Menu
        </BoutonLien>
      </div>
      <h1 className="mb-5 font-display text-2xl font-semibold text-encre">{produit ? produit.nom : "Nouveau plat"}</h1>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-5">
          <Carte>
            <EnTeteCarte titre="Le plat" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-encre sm:col-span-2">
                <span className="flex flex-wrap items-center justify-between gap-2">Nom {verrou("nom") && <GereParCaisse />}</span>
                <input value={s.nom} maxLength={80} disabled={verrou("nom")} onChange={(ev) => maj({ nom: ev.target.value })} placeholder="Poulet yassa" aria-invalid={erreurs.nom ? true : undefined} className={`${CHAMP} mt-1.5 disabled:bg-brume disabled:text-texte-secondaire`} />
                {erreurs.nom && <span className="mt-1 block text-xs font-medium text-erreur">{erreurs.nom}</span>}
              </label>
              <label className="block text-sm font-medium text-encre sm:col-span-2">
                <span className="flex flex-wrap items-center justify-between gap-2">Description {verrou("description") && <GereParCaisse />}</span>
                <textarea value={s.description} maxLength={500} rows={3} disabled={verrou("description")} onChange={(ev) => maj({ description: ev.target.value })} placeholder="Ce que vos clients doivent savoir : ingrédients, quantité, accompagnement…" className={`${CLASSES_CHAMP} mt-1.5 py-2 disabled:bg-brume disabled:text-texte-secondaire`} />
              </label>
              <label className="block text-sm font-medium text-encre">
                <span className="flex flex-wrap items-center justify-between gap-2">Catégorie {verrou("categorie") && <GereParCaisse />}</span>
                <select value={s.categorie_id} disabled={verrou("categorie")} onChange={(ev) => maj({ categorie_id: ev.target.value })} className={`${CHAMP} mt-1.5 disabled:bg-brume disabled:text-texte-secondaire`}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nom}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-sm font-medium text-encre">
                  Prix TTC
                  <input value={s.prix} inputMode="decimal" disabled={verrou("prix")} onChange={(ev) => maj({ prix: ev.target.value })} placeholder={e.devise === "XOF" ? "3 500" : "12,50"} aria-invalid={(s.prix !== "" && prixLu === null) || Boolean(erreurs.prix) || undefined} className={`${CHAMP} mt-1.5 text-right tabular-nums disabled:bg-brume disabled:text-texte-secondaire`} />
                  {erreurs.prix ? <span className="mt-1 block text-xs font-medium text-erreur">{erreurs.prix}</span> : verrou("prix") ? <GereParCaisse className="mt-1" /> : <span className="mt-1 block text-xs font-normal text-texte-secondaire">En {e.devise === "XOF" ? "francs CFA" : "euros"}</span>}
                </label>
                <label className="block text-sm font-medium text-encre">
                  TVA
                  <select value={s.taux_tva} disabled={verrou("tva")} onChange={(ev) => maj({ taux_tva: ev.target.value })} className={`${CHAMP} mt-1.5 disabled:bg-brume disabled:text-texte-secondaire`}>
                    <option value="">—</option>
                    {TAUX_TVA.map((t) => (
                      <option key={t} value={String(t)}>
                        {String(t).replace(".", ",")} %
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {!caisse && (
                <label className="block text-sm font-medium text-encre">
                  Référence caisse <span className="font-normal text-texte-secondaire">(facultatif)</span>
                  <input value={s.ref_caisse} maxLength={100} onChange={(ev) => maj({ ref_caisse: ev.target.value })} placeholder="Ex. BURG-ROY" className={`${CHAMP} mt-1.5 font-mono`} />
                  <span className="mt-1 block text-xs font-normal text-texte-secondaire">Code de ce plat dans votre caisse, envoyé avec les commandes (HubRise). Une caisse peut refuser un produit sans référence.</span>
                </label>
              )}
            </div>
          </Carte>

          <Carte>
            <EnTeteCarte titre="Disponibilité" description="Quand ce plat est proposé à vos clients." />
            <div className="mt-4 space-y-4">
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-encre">Statut</legend>
                <div className="flex flex-wrap gap-2">
                  {STATUTS_VENTE.map((st) => (
                    <Puce key={st.code} actif={s.statut === st.code} onClick={() => maj({ statut: st.code })}>
                      {st.libelle}
                    </Puce>
                  ))}
                </div>
                <p className="mt-1 text-xs text-texte-secondaire">« Rupture » : visible mais plus commandable aujourd&apos;hui. « Masqué » : retiré du menu.</p>
              </fieldset>
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-encre">Service</legend>
                <div className="flex flex-wrap gap-2">
                  {SERVICES.map((sv) => (
                    <Puce key={sv.code} actif={s.service === sv.code} onClick={() => maj({ service: sv.code })}>
                      {sv.libelle}
                    </Puce>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-encre">Jours</legend>
                <div className="flex flex-wrap gap-2 rounded-lg aria-[invalid=true]:outline aria-[invalid=true]:outline-2 aria-[invalid=true]:outline-offset-2 aria-[invalid=true]:outline-erreur" aria-invalid={erreurs.jours ? true : undefined} tabIndex={erreurs.jours ? -1 : undefined}>
                  {JOURS.map((j) => (
                    <Puce key={j.valeur} label={j.label} actif={s.jours.includes(j.valeur)} onClick={() => maj({ jours: basculer(s.jours, j.valeur).sort() })}>
                      {j.abrege}
                    </Puce>
                  ))}
                </div>
                {s.jours.length === 0 && <p className="mt-1 text-xs font-medium text-erreur">Choisissez au moins un jour.</p>}
              </fieldset>
            </div>
          </Carte>

          <Carte>
            <EnTeteCarte
              titre="Options"
              description={verrou("options") ? "Options et suppléments de ce plat, tels que définis dans votre caisse." : "Groupes d'options proposés avec ce plat, dans cet ordre. Ils se créent dans l'onglet Options du menu."}
              action={verrou("options") ? <GereParCaisse /> : undefined}
            />
            <div className="mt-4 space-y-2">
              {s.groupes_options.map((id, i) => {
                const g = menu.groupes.find((x) => x.id === id);
                if (!g) return null;
                return (
                  <div key={id} className="flex items-center gap-2 rounded-lg border border-bordure px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-encre">{g.nom}</span>
                      <span className="block truncate text-xs text-texte-secondaire">
                        {resumeGroupe(g)} · {g.options.map((o) => o.nom).join(", ")}
                      </span>
                    </span>
                    {!verrou("options") && (<>
                    <button type="button" className="rounded p-1.5 text-texte-secondaire hover:bg-brume disabled:opacity-30" aria-label={`Monter ${g.nom}`} disabled={i === 0} onClick={() => deplacerGroupe(i, -1)}>
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button type="button" className="rounded p-1.5 text-texte-secondaire hover:bg-brume disabled:opacity-30" aria-label={`Descendre ${g.nom}`} disabled={i === s.groupes_options.length - 1} onClick={() => deplacerGroupe(i, 1)}>
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button type="button" className="rounded p-1.5 text-texte-secondaire hover:bg-brume" aria-label={`Retirer ${g.nom}`} onClick={() => maj({ groupes_options: s.groupes_options.filter((x) => x !== id) })}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                    </>)}
                  </div>
                );
              })}
              {verrou("options") ? (
                s.groupes_options.length === 0 && <p className="text-sm text-texte-secondaire">Aucune option pour ce plat dans la caisse.</p>
              ) : menu.groupes.filter((g) => !s.groupes_options.includes(g.id)).length > 0 ? (
                <select
                  value=""
                  aria-label="Ajouter un groupe d'options"
                  onChange={(ev) => ev.target.value && maj({ groupes_options: [...s.groupes_options, ev.target.value].slice(0, 10) })}
                  className={CHAMP}
                >
                  <option value="">Ajouter un groupe d&apos;options…</option>
                  {menu.groupes
                    .filter((g) => !s.groupes_options.includes(g.id))
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.nom} ({resumeGroupe(g)})
                      </option>
                    ))}
                </select>
              ) : (
                menu.groupes.length === 0 && <p className="text-sm text-texte-secondaire">Aucun groupe d&apos;options pour l&apos;instant.</p>
              )}
            </div>
          </Carte>

          <Carte>
            <EnTeteCarte titre="Mentions et allergènes" description="Les 14 allergènes à déclaration obligatoire (règlement européen). L'assistant les donnera à vos clients qui les demandent." />
            <div className="mt-4 space-y-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Mentions">
                {MENTIONS.map((m) => (
                  <Puce key={m.code} actif={s.mentions.includes(m.code)} onClick={() => maj({ mentions: basculer(s.mentions, m.code) })}>
                    {m.libelle}
                  </Puce>
                ))}
              </div>
              <fieldset>
                <legend className="mb-2 flex w-full flex-wrap items-center justify-between gap-2 text-sm font-medium text-encre">Allergènes présents {verrou("allergenes") && <GereParCaisse />}</legend>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                  {ALLERGENES.map((a) => (
                    <label key={a.code} className="flex min-h-10 items-center gap-2 text-sm text-encre">
                      <input type="checkbox" checked={s.allergenes.includes(a.code)} disabled={verrou("allergenes")} onChange={() => maj({ allergenes: basculer(s.allergenes, a.code) })} className="h-4 w-4 accent-encre" />
                      {a.libelle}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </Carte>

          <Carte>
            <EnTeteCarte titre="Suggestions" description="Plats à proposer avec celui-ci (une boisson, un dessert…). L'assistant s'en servira pour suggérer un complément, sans insister." />
            <div className="mt-4 space-y-2">
              <div className="flex flex-wrap gap-2">
                {s.suggestions.map((id) => {
                  const p = menu.produits.find((x) => x.id === id);
                  return (
                    p && (
                      <span key={id} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-bordure-forte bg-brume pl-3 pr-1 text-sm text-encre">
                        {p.nom}
                        <button type="button" className="rounded-full p-1 hover:bg-bordure" aria-label={`Retirer ${p.nom} des suggestions`} onClick={() => maj({ suggestions: s.suggestions.filter((x) => x !== id) })}>
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </span>
                    )
                  );
                })}
                {s.suggestions.length === 0 && <p className="text-sm text-texte-secondaire">Aucune suggestion.</p>}
              </div>
              {s.suggestions.length < 6 && autres.length > 0 && (
                <select
                  value={ajoutSuggestion}
                  aria-label="Ajouter une suggestion"
                  onChange={(ev) => {
                    if (ev.target.value) maj({ suggestions: [...s.suggestions, ev.target.value] });
                    setAjoutSuggestion("");
                  }}
                  className={CHAMP}
                >
                  <option value="">Ajouter un plat à suggérer…</option>
                  {autres
                    .filter((p) => !s.suggestions.includes(p.id))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nom} — {formaterPrix(p.prix, e.devise)}
                      </option>
                    ))}
                </select>
              )}
            </div>
          </Carte>
        </div>

        <aside className="grid min-w-0 gap-5 md:grid-cols-2 xl:sticky xl:top-4 xl:grid-cols-1 xl:self-start">
          <Carte>
            <EnTeteCarte titre="Photo" description="Recadrée au carré automatiquement." />
            <div className="mt-4 flex items-center gap-4 xl:flex-col xl:items-stretch">
              <Vignette url={photo} nom={s.nom || "Plat"} taille="h-28 w-28 shrink-0 xl:h-auto xl:w-full xl:aspect-square" />
              <div className="flex flex-col gap-2">
                <input ref={entreePhoto} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(ev) => choisirPhoto(ev.target.files?.[0])} />
                <Bouton variante="secondaire" icone={<Camera className="h-4 w-4" aria-hidden="true" />} onClick={() => entreePhoto.current?.click()} disabled={occupe === "photo" || !produit} title={produit ? undefined : "Enregistrez d'abord le plat"}>
                  {occupe === "photo" ? "Envoi…" : photo ? "Changer la photo" : "Ajouter une photo"}
                </Bouton>
                {photo && (
                  <Bouton variante="discret" onClick={retirerPhoto} disabled={occupe === "photo"}>
                    Retirer la photo
                  </Bouton>
                )}
                {!produit && <p className="text-xs text-texte-secondaire">Enregistrez le plat pour ajouter sa photo.</p>}
              </div>
            </div>
          </Carte>
          <Carte>
            <EnTeteCarte titre="Sur WhatsApp" description="La fiche telle que vos clients la verront." />
            <div className="mt-4 rounded-xl bg-[#efeae2] p-3">
              <div className="max-w-[260px] rounded-lg rounded-tl-none bg-white px-2.5 py-1.5 text-[13px] leading-snug text-[#111b21] shadow-sm">
                {photo && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photo} alt="" className="-mx-1 -mt-0.5 mb-1.5 aspect-square w-[calc(100%+0.5rem)] max-w-none rounded-md object-cover" />
                )}
                {legendeProduit(apercu, e.devise, menu.groupes)
                  .split("\n")
                  .map((l, i) => (
                    <span key={i} className="block">
                      {l.split(/(\*[^*]+\*)/g).map((m, j) => (m.startsWith("*") ? <strong key={j}>{m.slice(1, -1)}</strong> : m))}
                    </span>
                  ))}
              </div>
            </div>
          </Carte>
        </aside>
      </div>

      <div className="sticky -bottom-5 z-20 -mx-4 mt-5 border-t border-bordure bg-carte/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border sm:shadow-[var(--shadow-flottant)] lg:-bottom-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {produit && !caisse && (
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
