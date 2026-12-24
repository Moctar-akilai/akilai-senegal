"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Download, Search, SlidersHorizontal, Tag, Users, X } from "lucide-react";
import { Bouton, BoutonLien, CLASSES_CHAMP, Modale, PageVide, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  CANAUX_CONTACT,
  filtresActifs,
  INTERACTIONS,
  LIBELLE_ACCORD,
  LIBELLE_CANAL_CONTACT,
  LIBELLE_INTERACTION,
  LIBELLE_TRI,
  MAX_CONTACTS_AFFICHES,
  PAS_CONTACTS,
  TON_ACCORD,
  TRIS,
  urlContacts,
  type AccordAffiche,
  type CanalContact,
  type FiltresContacts,
} from "@/lib/crm/contacts-commun";
import { IconesCanaux } from "./IconesCanaux";

export type ContactVue = {
  id: string;
  nom: string | null;
  telephone: string | null;
  identifiant: string | null;
  email: string | null;
  canaux: CanalContact[];
  accord: AccordAffiche;
  etiquettes: string[];
  derniereInteraction: string | null;
  source: string;
};

type Segment = { id: string; nom: string; type: string };

function dateCourte(iso: string | null, fuseau: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric", timeZone: fuseau });
}

function Etiquettes({ liste, max = 3 }: { liste: string[]; max?: number }) {
  if (liste.length === 0) return <span className="text-texte-secondaire">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {liste.slice(0, max).map((e) => (
        <span key={e} className="rounded-full border border-bordure bg-brume px-2 py-0.5 text-xs text-encre">
          {e}
        </span>
      ))}
      {liste.length > max && <span className="text-xs text-texte-secondaire">+{liste.length - max}</span>}
    </span>
  );
}

function telecharger(csv: string, nom: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nom;
  a.click();
  URL.revokeObjectURL(url);
}

export function ListeContacts({
  contacts,
  total,
  filtres,
  etiquettes,
  segments,
  fuseau,
}: {
  contacts: ContactVue[];
  total: number;
  filtres: FiltresContacts;
  etiquettes: string[];
  segments: Segment[];
  fuseau: string;
}) {
  const router = useRouter();
  const [enCours, demarrer] = useTransition();
  const [recherche, setRecherche] = useState(filtres.q);
  const [filtresOuverts, setFiltresOuverts] = useState(false);
  // Sélection liée à la liste affichée : de nouveaux filtres la remettent à zéro.
  const cleListe = urlContacts(filtres, { n: filtres.n });
  const [choix, setChoix] = useState<{ cle: string; ids: Set<string> }>({ cle: cleListe, ids: new Set() });
  const selection = choix.cle === cleListe ? choix.ids : new Set<string>();
  const setSelection = (maj: Set<string> | ((s: Set<string>) => Set<string>)) =>
    setChoix((c) => {
      const avant = c.cle === cleListe ? c.ids : new Set<string>();
      return { cle: cleListe, ids: typeof maj === "function" ? maj(avant) : maj };
    });
  const [fenetre, setFenetre] = useState<null | "etiquette" | "segment">(null);
  const [message, setMessage] = useState<{ ton: "succes" | "erreur"; texte: string } | null>(null);
  const [exportEnCours, setExportEnCours] = useState(false);


  function aller(modif: Partial<FiltresContacts>) {
    demarrer(() => router.push(urlContacts(filtres, modif)));
  }

  function basculer(id: string) {
    setSelection((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  const tousCoches = contacts.length > 0 && contacts.every((c) => selection.has(c.id));

  async function exporter() {
    setExportEnCours(true);
    setMessage(null);
    const r = await ecrireDashboard<{ csv: string; nombre: number }>("contacts.exporter", {
      ids: selection.size ? [...selection] : null,
      filtres: Object.fromEntries(new URLSearchParams(urlContacts(filtres).split("?")[1] ?? "")),
    });
    setExportEnCours(false);
    if (!r.ok) return setMessage({ ton: "erreur", texte: r.error });
    telecharger(r.data.csv, `contacts-${new Date().toISOString().slice(0, 10)}.csv`);
    setMessage({ ton: "succes", texte: `${r.data.nombre} contact${r.data.nombre > 1 ? "s" : ""} exporté${r.data.nombre > 1 ? "s" : ""}.` });
  }

  const nbFiltres = [filtres.canal, filtres.accord, filtres.etiquette, filtres.segment, filtres.interaction].filter(Boolean).length;

  return (
    <div className="space-y-4">
      {/* Recherche, tri et filtres */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <form
            className="relative min-w-0 flex-1 basis-64"
            onSubmit={(e) => {
              e.preventDefault();
              aller({ q: recherche.trim() });
            }}
          >
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gris" aria-hidden="true" />
            <label htmlFor="recherche-contacts" className="sr-only">
              Rechercher un contact
            </label>
            <input
              id="recherche-contacts"
              type="search"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder="Nom, téléphone, e-mail ou pseudo"
              className={`${CLASSES_CHAMP} h-10 pl-9`}
            />
          </form>
          <label htmlFor="tri-contacts" className="sr-only">
            Trier
          </label>
          <select id="tri-contacts" value={filtres.tri} onChange={(e) => aller({ tri: e.target.value as FiltresContacts["tri"] })} className={`${CLASSES_CHAMP} h-10 w-auto max-w-[15rem]`}>
            {TRIS.map((t) => (
              <option key={t} value={t}>
                {LIBELLE_TRI[t]}
              </option>
            ))}
          </select>
          <Bouton variante="secondaire" className="lg:hidden" icone={<SlidersHorizontal className="h-4 w-4" />} onClick={() => setFiltresOuverts((v) => !v)} aria-expanded={filtresOuverts}>
            Filtres{nbFiltres ? ` (${nbFiltres})` : ""}
          </Bouton>
        </div>

        <div className={`${filtresOuverts ? "grid" : "hidden"} grid-cols-1 gap-2 sm:grid-cols-2 lg:grid lg:grid-cols-5`}>
          <Filtre label="Canal" valeur={filtres.canal} onChange={(v) => aller({ canal: v as CanalContact | "" })} options={CANAUX_CONTACT.map((c) => [c, LIBELLE_CANAL_CONTACT[c]])} tous="Tous les canaux" />
          <Filtre
            label="Accord WhatsApp"
            valeur={filtres.accord}
            onChange={(v) => aller({ accord: v as AccordAffiche | "" })}
            options={(["accepte", "refuse", "inconnu"] as const).map((a) => [a, LIBELLE_ACCORD[a]])}
            tous="Tous les accords"
          />
          <Filtre label="Étiquette" valeur={filtres.etiquette} onChange={(v) => aller({ etiquette: v })} options={etiquettes.map((e) => [e, e])} tous="Toutes les étiquettes" />
          <Filtre label="Segment" valeur={filtres.segment} onChange={(v) => aller({ segment: v })} options={segments.map((s) => [s.id, s.nom])} tous="Tous les segments" />
          <Filtre
            label="Dernière interaction"
            valeur={filtres.interaction}
            onChange={(v) => aller({ interaction: v as FiltresContacts["interaction"] })}
            options={INTERACTIONS.map((i) => [i, LIBELLE_INTERACTION[i]])}
            tous="Toutes les dates"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-texte-secondaire">
          <p aria-live="polite">
            {enCours ? "Chargement…" : `${total} contact${total > 1 ? "s" : ""}${filtresActifs(filtres) ? " correspondent" : ""}`}
          </p>
          <div className="flex items-center gap-3">
            {filtresActifs(filtres) && (
              <Link href="/dashboard/crm" className="inline-flex items-center gap-1 text-bleu-texte hover:underline">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Effacer les filtres
              </Link>
            )}
            {selection.size === 0 && (
              <Bouton variante="discret" taille="petit" icone={<Download className="h-4 w-4" />} onClick={exporter} disabled={exportEnCours || total === 0}>
                {exportEnCours ? "Export…" : "Exporter en CSV"}
              </Bouton>
            )}
          </div>
        </div>
        {message && (
          <p role="status" className={`text-sm ${message.ton === "succes" ? "text-succes" : "text-erreur"}`}>
            {message.texte}
          </p>
        )}
      </div>

      {contacts.length === 0 ? (
        <PageVide
          icone={<Users className="h-6 w-6" />}
          titre={filtresActifs(filtres) ? "Aucun contact ne correspond" : "Aucun contact pour le moment"}
          aide={
            filtresActifs(filtres)
              ? "Modifiez la recherche ou les filtres."
              : "Vos contacts apparaissent ici dès qu'un client vous écrit. Vous pouvez aussi en importer depuis un fichier CSV."
          }
        />
      ) : (
        <>
          {/* Ordinateur : tableau */}
          <div className="hidden overflow-x-auto rounded-lg border border-bordure bg-carte lg:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-brume/60">
                <tr className="border-b border-bordure text-xs font-medium text-texte-secondaire">
                  <th scope="col" className="w-10 px-4 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Tout sélectionner"
                      checked={tousCoches}
                      onChange={() => setSelection(tousCoches ? new Set() : new Set(contacts.map((c) => c.id)))}
                      className="h-4 w-4 accent-encre"
                    />
                  </th>
                  <th scope="col" className="px-3 py-2.5">Nom</th>
                  <th scope="col" className="px-3 py-2.5">Téléphone ou identifiant</th>
                  <th scope="col" className="px-3 py-2.5">Canaux</th>
                  <th scope="col" className="px-3 py-2.5">Accord WhatsApp</th>
                  <th scope="col" className="px-3 py-2.5">Étiquettes</th>
                  <th scope="col" className="px-3 py-2.5">Dernière interaction</th>
                  <th scope="col" className="px-3 py-2.5">Source</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c) => (
                  <tr key={c.id} className={`border-b border-bordure last:border-0 hover:bg-brume/50 ${selection.has(c.id) ? "bg-bleu-pale/40" : ""}`}>
                    <td className="px-4 py-3">
                      <input type="checkbox" aria-label={`Sélectionner ${c.nom ?? c.telephone ?? "ce contact"}`} checked={selection.has(c.id)} onChange={() => basculer(c.id)} className="h-4 w-4 accent-encre" />
                    </td>
                    <td className="max-w-[14rem] px-3 py-3">
                      <Link href={`/dashboard/crm/${c.id}`} className="block truncate font-medium text-encre hover:underline">
                        {c.nom || "Contact sans nom"}
                      </Link>
                      {c.email && <span className="block truncate text-xs text-texte-secondaire">{c.email}</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums text-texte-secondaire">{c.telephone ?? c.identifiant ?? "—"}</td>
                    <td className="px-3 py-3">
                      <IconesCanaux canaux={c.canaux} />
                    </td>
                    <td className="px-3 py-3">
                      <Pastille ton={TON_ACCORD[c.accord]} point>
                        {LIBELLE_ACCORD[c.accord]}
                      </Pastille>
                    </td>
                    <td className="max-w-[14rem] px-3 py-3">
                      <Etiquettes liste={c.etiquettes} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-texte-secondaire">{dateCourte(c.derniereInteraction, fuseau)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-texte-secondaire">{c.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Téléphone et tablette : cartes */}
          <ul className="space-y-2 lg:hidden">
            {contacts.map((c) => (
              <li key={c.id} className={`flex items-start gap-3 rounded-lg border border-bordure bg-carte p-3 ${selection.has(c.id) ? "border-bleu" : ""}`}>
                <input
                  type="checkbox"
                  aria-label={`Sélectionner ${c.nom ?? c.telephone ?? "ce contact"}`}
                  checked={selection.has(c.id)}
                  onChange={() => basculer(c.id)}
                  className="mt-1 h-5 w-5 shrink-0 accent-encre"
                />
                <Link href={`/dashboard/crm/${c.id}`} className="min-w-0 flex-1">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-encre">{c.nom || "Contact sans nom"}</span>
                      <span className="block truncate text-sm tabular-nums text-texte-secondaire">{c.telephone ?? c.identifiant ?? "—"}</span>
                    </span>
                    <IconesCanaux canaux={c.canaux} />
                  </span>
                  <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-texte-secondaire">
                    <Pastille ton={TON_ACCORD[c.accord]} point>
                      {LIBELLE_ACCORD[c.accord]}
                    </Pastille>
                    <span>{dateCourte(c.derniereInteraction, fuseau)}</span>
                    <span>{c.source}</span>
                  </span>
                  {c.etiquettes.length > 0 && (
                    <span className="mt-2 block">
                      <Etiquettes liste={c.etiquettes} max={4} />
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>

          {contacts.length < total && contacts.length < MAX_CONTACTS_AFFICHES && (
            <div className="flex justify-center">
              <BoutonLien variante="secondaire" href={urlContacts(filtres, { n: filtres.n + PAS_CONTACTS })} scroll={false}>
                Afficher plus ({total - contacts.length} restant{total - contacts.length > 1 ? "s" : ""})
              </BoutonLien>
            </div>
          )}
          {contacts.length >= MAX_CONTACTS_AFFICHES && contacts.length < total && (
            <p className="text-center text-sm text-texte-secondaire">Affinez la recherche pour voir les autres contacts ({MAX_CONTACTS_AFFICHES} affichés au plus).</p>
          )}
        </>
      )}

      {/* Barre des actions groupées */}
      {selection.size > 0 && (
        <div className="fixed inset-x-0 bottom-[var(--hauteur-barre-basse)] z-30 border-t border-bordure bg-carte px-4 py-3 shadow-[var(--shadow-flottant)] lg:sticky lg:-bottom-4 lg:rounded-lg lg:border">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2">
            <p className="mr-auto text-sm font-medium text-encre">
              {selection.size} sélectionné{selection.size > 1 ? "s" : ""}
            </p>
            <Bouton variante="secondaire" taille="petit" icone={<Tag className="h-4 w-4" />} onClick={() => setFenetre("etiquette")}>
              Étiquette
            </Bouton>
            <Bouton variante="secondaire" taille="petit" icone={<Users className="h-4 w-4" />} onClick={() => setFenetre("segment")}>
              Ajouter à un segment
            </Bouton>
            <Bouton variante="secondaire" taille="petit" icone={<Download className="h-4 w-4" />} onClick={exporter} disabled={exportEnCours}>
              Exporter
            </Bouton>
            <Bouton variante="discret" taille="petit" onClick={() => setSelection(new Set())}>
              Annuler
            </Bouton>
          </div>
        </div>
      )}

      <FenetreEtiquette
        ouvert={fenetre === "etiquette"}
        ids={[...selection]}
        etiquettes={etiquettes}
        onFermer={() => setFenetre(null)}
        onFait={(texte) => {
          setFenetre(null);
          setMessage({ ton: "succes", texte });
          router.refresh();
        }}
      />
      <FenetreSegment
        ouvert={fenetre === "segment"}
        ids={[...selection]}
        segments={segments.filter((s) => s.type === "statique")}
        onFermer={() => setFenetre(null)}
        onFait={(texte) => {
          setFenetre(null);
          setSelection(new Set());
          setMessage({ ton: "succes", texte });
          router.refresh();
        }}
      />
    </div>
  );
}

function Filtre({ label, valeur, onChange, options, tous }: { label: string; valeur: string; onChange: (v: string) => void; options: [string, string][]; tous: string }) {
  return (
    <label className="block">
      <span className="sr-only">{label}</span>
      <select value={valeur} onChange={(e) => onChange(e.target.value)} className={`${CLASSES_CHAMP} h-10 ${valeur ? "border-encre" : ""}`} aria-label={label}>
        <option value="">{tous}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

function FenetreEtiquette({ ouvert, ids, etiquettes, onFermer, onFait }: { ouvert: boolean; ids: string[]; etiquettes: string[]; onFermer: () => void; onFait: (t: string) => void }) {
  const [valeur, setValeur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function appliquer(operation: "ajouter" | "retirer") {
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard<{ modifies: number; pleins: number }>("contacts.etiquettesGroupees", { ids, etiquette: valeur.trim(), operation });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    const n = r.data.modifies;
    const verbe = operation === "ajouter" ? "ajoutée à" : "retirée de";
    onFait(`Étiquette « ${valeur.trim()} » ${verbe} ${n} contact${n > 1 ? "s" : ""}${r.data.pleins ? ` (${r.data.pleins} ont déjà 20 étiquettes)` : ""}.`);
    setValeur("");
  }

  return (
    <Modale
      ouvert={ouvert}
      titre="Étiquette"
      description={`${ids.length} contact${ids.length > 1 ? "s" : ""} sélectionné${ids.length > 1 ? "s" : ""}.`}
      onFermer={onFermer}
      largeur="sm"
      actions={
        <>
          <Bouton variante="secondaire" onClick={() => appliquer("retirer")} disabled={envoi || !valeur.trim()}>
            Retirer
          </Bouton>
          <Bouton onClick={() => appliquer("ajouter")} disabled={envoi || !valeur.trim()}>
            Ajouter
          </Bouton>
        </>
      }
    >
      <label htmlFor="etiquette-groupee" className="mb-1.5 block text-sm font-medium text-encre">
        Nom de l&apos;étiquette
      </label>
      <input id="etiquette-groupee" list="etiquettes-connues" value={valeur} maxLength={30} onChange={(e) => setValeur(e.target.value)} className={`${CLASSES_CHAMP} h-10`} placeholder="Ex. : client fidèle" />
      <datalist id="etiquettes-connues">
        {etiquettes.map((e) => (
          <option key={e} value={e} />
        ))}
      </datalist>
      {erreur && <p className="mt-2 text-sm text-erreur">{erreur}</p>}
    </Modale>
  );
}

function FenetreSegment({ ouvert, ids, segments, onFermer, onFait }: { ouvert: boolean; ids: string[]; segments: Segment[]; onFermer: () => void; onFait: (t: string) => void }) {
  const [choix, setChoix] = useState<string>("nouveau");
  const [nom, setNom] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function ajouter() {
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard<{ segmentId: string; ajoutes: number }>("contacts.ajouterAuSegment", choix === "nouveau" ? { ids, nom: nom.trim() } : { ids, segmentId: choix });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    onFait(`${r.data.ajoutes} contact${r.data.ajoutes > 1 ? "s" : ""} ajouté${r.data.ajoutes > 1 ? "s" : ""} au segment.`);
    setNom("");
  }

  return (
    <Modale
      ouvert={ouvert}
      titre="Ajouter à un segment statique"
      description="Un segment statique garde la liste choisie ; seuls les contacts ayant accepté vos messages recevront une campagne."
      onFermer={onFermer}
      largeur="sm"
      actions={
        <Bouton onClick={ajouter} disabled={envoi || (choix === "nouveau" && !nom.trim())}>
          {envoi ? "Ajout…" : "Ajouter"}
        </Bouton>
      }
    >
      <fieldset className="space-y-2">
        <legend className="sr-only">Segment</legend>
        <label className="flex items-center gap-2 text-sm text-encre">
          <input type="radio" name="segment" checked={choix === "nouveau"} onChange={() => setChoix("nouveau")} className="accent-encre" />
          Nouveau segment
        </label>
        {choix === "nouveau" && (
          <input aria-label="Nom du nouveau segment" value={nom} maxLength={80} onChange={(e) => setNom(e.target.value)} className={`${CLASSES_CHAMP} h-10`} placeholder="Ex. : invités du salon" />
        )}
        {segments.map((s) => (
          <label key={s.id} className="flex items-center gap-2 text-sm text-encre">
            <input type="radio" name="segment" checked={choix === s.id} onChange={() => setChoix(s.id)} className="accent-encre" />
            {s.nom}
          </label>
        ))}
      </fieldset>
      {erreur && <p className="mt-2 text-sm text-erreur">{erreur}</p>}
    </Modale>
  );
}
