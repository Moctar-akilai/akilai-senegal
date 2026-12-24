"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { MapPin, Pencil, Plus, Store, Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, CLASSES_CHAMP, Modale, Pastille } from "@/components/ui";
import { JOURS } from "@/lib/horaires/horaires-commun";
import { fuseauPropose, libelleFuseauIana } from "@/lib/fuseaux-iana";
import { SelecteurFuseau } from "@/components/SelecteurFuseau";
import { DEVISES, HORAIRES_COMMANDE_DEFAUT, type Etablissement, type HorairesCommande, type PlageService } from "@/lib/restaurant/menu-commun";

type AdresseVue = { id: string; nom: string; adresse: string; latitude?: number | null; longitude?: number | null };
type Saisie = Omit<Etablissement, "id" | "position"> & { id?: string };

const CHAMP = `${CLASSES_CHAMP} h-11 lg:h-10`;

function horairesComplets(h: HorairesCommande): HorairesCommande {
  return Object.fromEntries(JOURS.map((j) => [String(j.valeur), h[String(j.valeur)] ?? { midi: null, soir: null }]));
}

function resumePlage(p: PlageService) {
  return p ? `${p.debut} – ${p.fin}` : "—";
}

// Établissements : nom, adresse du Profil de l'entreprise, devise, horaires
// de commande (ceux d'ouverture, ou spécifiques par service midi / soir).
export function ReglagesRestaurant({ etablissements, adresses, horairesOuverture }: { etablissements: Etablissement[]; adresses: AdresseVue[]; horairesOuverture: string[] | null }) {
  const router = useRouter();
  const [saisie, setSaisie] = useState<Saisie | null>(null);
  const [suppression, setSuppression] = useState<Etablissement | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  function ouvrir(e?: Etablissement) {
    setErreur(null);
    setSaisie(
      e
        ? { ...e, horaires_commande: horairesComplets(Object.keys(e.horaires_commande).length ? e.horaires_commande : HORAIRES_COMMANDE_DEFAUT) }
        : (() => {
            const a = adresses[0];
            const devise = etablissements[0]?.devise ?? "XOF";
            return { nom: "", adresse_id: a?.id ?? null, devise, horaires_mode: "ouverture" as const, horaires_commande: horairesComplets(HORAIRES_COMMANDE_DEFAUT), debut_service_soir: "16:00", fuseau_horaire: fuseauPropose({ ...a, devise }) };
          })()
    );
  }

  async function enregistrer() {
    if (!saisie) return;
    setOccupe(true);
    setErreur(null);
    const r = await ecrireDashboard("restaurant.etablissement.enregistrer", { ...saisie });
    setOccupe(false);
    if (!r.ok) return setErreur(r.error);
    setSaisie(null);
    router.refresh();
  }

  async function supprimer() {
    if (!suppression) return;
    setOccupe(true);
    const r = await ecrireDashboard("restaurant.etablissement.supprimer", { id: suppression.id });
    setOccupe(false);
    setSuppression(null);
    if (!r.ok) return setErreur(r.error);
    router.refresh();
  }

  function majPlage(jour: number, service: "midi" | "soir", plage: PlageService) {
    if (!saisie) return;
    const h = { ...saisie.horaires_commande };
    h[String(jour)] = { ...h[String(jour)], [service]: plage };
    setSaisie({ ...saisie, horaires_commande: h });
  }

  return (
    <div className="space-y-5">
      {erreur && !saisie && <p role="alert" className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{erreur}</p>}
      <div className="grid gap-4 md:grid-cols-2 [&>*]:min-w-0">
        {etablissements.map((e) => {
          const adresse = adresses.find((a) => a.id === e.adresse_id);
          return (
            <Carte key={e.id}>
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brume text-encre">
                  <Store className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-display text-base font-semibold text-encre">{e.nom}</h2>
                  <p className="mt-0.5 flex items-center gap-1 truncate text-sm text-texte-secondaire">
                    <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {adresse ? `${adresse.nom} · ${adresse.adresse}` : "Aucune adresse"}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Pastille>{e.devise === "XOF" ? "F CFA" : "Euro"}</Pastille>
                    <Pastille>{libelleFuseauIana(e.fuseau_horaire)}</Pastille>
                    <Pastille ton="info">{e.horaires_mode === "specifiques" ? "Horaires de commande spécifiques" : "Horaires d'ouverture"}</Pastille>
                  </div>
                </div>
                <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Modifier ${e.nom}`} onClick={() => ouvrir(e)}>
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </Bouton>
                {etablissements.length > 1 && (
                  <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Supprimer ${e.nom}`} onClick={() => setSuppression(e)}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                )}
              </div>
              {e.horaires_mode === "specifiques" && (
                <table className="mt-4 w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-texte-secondaire">
                      <th className="py-1 font-medium">Jour</th>
                      <th className="py-1 font-medium">Midi</th>
                      <th className="py-1 font-medium">Soir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {JOURS.map((j) => (
                      <tr key={j.valeur} className="border-t border-bordure">
                        <td className="py-1.5 text-encre">{j.abrege}</td>
                        <td className="py-1.5 tabular-nums text-texte-secondaire">{resumePlage(e.horaires_commande[String(j.valeur)]?.midi ?? null)}</td>
                        <td className="py-1.5 tabular-nums text-texte-secondaire">{resumePlage(e.horaires_commande[String(j.valeur)]?.soir ?? null)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {e.horaires_mode === "ouverture" && (
                <p className="mt-4 text-sm text-texte-secondaire">
                  Commandes pendant les horaires d&apos;ouverture{horairesOuverture ? "" : " (non réglés : à toute heure)"}. Service du soir à partir de {e.debut_service_soir}.
                </p>
              )}
            </Carte>
          );
        })}
      </div>
      <Bouton variante="secondaire" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => ouvrir()}>
        Ajouter un établissement
      </Bouton>

      <Modale
        ouvert={!!saisie}
        largeur="lg"
        titre={saisie?.id ? "Modifier l'établissement" : "Nouvel établissement"}
        onFermer={() => setSaisie(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setSaisie(null)}>
              Annuler
            </Bouton>
            <Bouton onClick={enregistrer} disabled={occupe || !saisie?.nom.trim()}>
              Enregistrer
            </Bouton>
          </>
        }
      >
        {saisie && (
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-medium text-encre sm:col-span-2">
                Nom
                <input value={saisie.nom} maxLength={80} onChange={(ev) => setSaisie({ ...saisie, nom: ev.target.value })} placeholder="Chez Fatou — Plateau" className={`${CHAMP} mt-1.5`} />
              </label>
              <label className="block text-sm font-medium text-encre">
                Adresse
                <select value={saisie.adresse_id ?? ""} onChange={(ev) => {
                    const id = ev.target.value || null;
                    const a = adresses.find((x) => x.id === id);
                    // Nouvel établissement : fuseau proposé d'après la nouvelle adresse.
                    setSaisie({ ...saisie, adresse_id: id, ...(!saisie.id && a ? { fuseau_horaire: fuseauPropose({ ...a, devise: saisie.devise }) } : {}) });
                  }} className={`${CHAMP} mt-1.5`}>
                  <option value="">Aucune</option>
                  {adresses.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.nom}
                    </option>
                  ))}
                </select>
                <Link href="/dashboard/parametres/entreprise#adresses" className="mt-1 block text-xs font-normal text-bleu-texte underline-offset-2 hover:underline">
                  Gérer les adresses dans le Profil de l&apos;entreprise
                </Link>
              </label>
              <label className="block text-sm font-medium text-encre">
                Devise
                <select value={saisie.devise} onChange={(ev) => setSaisie({ ...saisie, devise: ev.target.value as Etablissement["devise"] })} className={`${CHAMP} mt-1.5`}>
                  {DEVISES.map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.libelle}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-xs font-normal text-texte-secondaire">Ne change plus une fois des plats ajoutés.</span>
              </label>
            </div>

            <div>
              <p className="mb-1.5 text-sm font-medium text-encre">Fuseau horaire</p>
              <SelecteurFuseau
                valeur={saisie.fuseau_horaire}
                propose={(() => {
                  const a = adresses.find((x) => x.id === saisie.adresse_id);
                  return a ? fuseauPropose({ ...a, devise: saisie.devise }) : null;
                })()}
                onChange={(f) => setSaisie({ ...saisie, fuseau_horaire: f })}
              />
              <p className="mt-1 text-xs text-texte-secondaire">Toutes les heures de l&apos;établissement (messages aux clients, créneaux, écran Commandes, caisse, livraison) sont calculées dans ce fuseau, heure d&apos;été comprise.</p>
            </div>

            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-encre">Horaires de commande</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ["ouverture", "Mes horaires d'ouverture", "Ceux réglés dans Assistant IA → Horaires."],
                    ["specifiques", "Des horaires spécifiques", "Par jour, pour le service du midi et du soir."],
                  ] as const
                ).map(([v, titre, aide]) => (
                  <label key={v} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 ${saisie.horaires_mode === v ? "border-encre bg-brume" : "border-bordure-forte"}`}>
                    <input type="radio" name="mode" checked={saisie.horaires_mode === v} onChange={() => setSaisie({ ...saisie, horaires_mode: v })} className="mt-0.5 accent-encre" />
                    <span>
                      <span className="block text-sm font-medium text-encre">{titre}</span>
                      <span className="block text-xs text-texte-secondaire">{aide}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {saisie.horaires_mode === "ouverture" ? (
              <div className="space-y-3">
                <label className="block text-sm font-medium text-encre">
                  Le service du soir commence à
                  <input type="time" value={saisie.debut_service_soir} onChange={(ev) => setSaisie({ ...saisie, debut_service_soir: ev.target.value })} className={`${CHAMP} mt-1.5 !w-36 shrink-0`} />
                  <span className="mt-1 block text-xs font-normal text-texte-secondaire">Sert à proposer les plats « midi » ou « soir ».</span>
                </label>
                <div className="rounded-lg bg-brume p-3 text-sm text-texte-secondaire">
                  {horairesOuverture ? (
                    <ul className="space-y-0.5">
                      {horairesOuverture.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  ) : (
                    "Vos horaires d'ouverture ne sont pas activés : les commandes seraient acceptées à toute heure."
                  )}
                  <Link href="/dashboard/assistants/horaires" className="mt-2 block font-medium text-bleu-texte underline-offset-2 hover:underline">
                    Modifier les horaires d&apos;ouverture
                  </Link>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[30rem] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-texte-secondaire">
                      <th className="py-1 pr-2 font-medium">Jour</th>
                      <th className="py-1 pr-2 font-medium">Midi</th>
                      <th className="py-1 font-medium">Soir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {JOURS.map((j) => (
                      <tr key={j.valeur} className="border-t border-bordure">
                        <td className="py-2 pr-2 font-medium text-encre">{j.label}</td>
                        {(["midi", "soir"] as const).map((service) => {
                          const plage = saisie.horaires_commande[String(j.valeur)]?.[service] ?? null;
                          const defaut = service === "midi" ? { debut: "11:30", fin: "14:30" } : { debut: "18:30", fin: "22:30" };
                          return (
                            <td key={service} className="py-2 pr-2">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="checkbox"
                                  checked={!!plage}
                                  onChange={(ev) => majPlage(j.valeur, service, ev.target.checked ? defaut : null)}
                                  className="h-4 w-4 accent-encre"
                                  aria-label={`${j.label} : commandes le ${service}`}
                                />
                                {plage ? (
                                  <>
                                    <input type="time" value={plage.debut} aria-label={`${j.label} ${service} : début`} onChange={(ev) => majPlage(j.valeur, service, { ...plage, debut: ev.target.value })} className={`${CLASSES_CHAMP} h-10 !w-[6.5rem] shrink-0 px-2`} />
                                    <span className="text-texte-secondaire">–</span>
                                    <input type="time" value={plage.fin} aria-label={`${j.label} ${service} : fin`} onChange={(ev) => majPlage(j.valeur, service, { ...plage, fin: ev.target.value })} className={`${CLASSES_CHAMP} h-10 !w-[6.5rem] shrink-0 px-2`} />
                                  </>
                                ) : (
                                  <span className="text-xs text-texte-secondaire">Pas de commande</span>
                                )}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-texte-secondaire">Les jours fériés et fermetures exceptionnelles réglés dans les horaires s&apos;appliquent aussi.</p>
              </div>
            )}
            {erreur && <p role="alert" className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{erreur}</p>}
          </div>
        )}
      </Modale>
      <Modale
        ouvert={!!suppression}
        largeur="sm"
        titre="Supprimer cet établissement ?"
        description={suppression ? `Le menu de « ${suppression.nom} » (plats, catégories, formules et photos) sera supprimé définitivement.` : undefined}
        onFermer={() => setSuppression(null)}
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setSuppression(null)}>
              Annuler
            </Bouton>
            <Bouton variante="danger" onClick={supprimer} disabled={occupe}>
              Supprimer
            </Bouton>
          </>
        }
      />
    </div>
  );
}
