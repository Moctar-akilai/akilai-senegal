"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { Bouton, CLASSES_CHAMP, Modale } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { LIBELLE_SOURCE, SOURCES_SAISIES, type SourceConsentement } from "@/lib/whatsapp/consentement-libelles";
import {
  analyserCsv,
  CHAMPS_IMPORT,
  correspondanceAuto,
  decouperCsv,
  LIBELLE_CHAMP_IMPORT,
  MAX_OCTETS_IMPORT,
  type CorrespondanceImport,
} from "@/lib/crm/import";

const LIBELLE_ACCORD_IMPORT = { oui: "Accepté", non: "Refusé", inconnu: "Inconnu" } as const;

// Import CSV en deux temps : choix du fichier et de la correspondance des
// colonnes, puis aperçu des premières lignes analysées (mêmes règles que le
// serveur, src/lib/crm/import.ts) avant de valider.
export function ImportContactsModal() {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [texte, setTexte] = useState<string | null>(null);
  const [nomFichier, setNomFichier] = useState("");
  const [correspondance, setCorrespondance] = useState<CorrespondanceImport>({});
  const [source, setSource] = useState<SourceConsentement>("import");
  const [preuve, setPreuve] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [resultat, setResultat] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const decoupe = useMemo(() => (texte ? decouperCsv(texte) : null), [texte]);
  const analyse = useMemo(() => (texte ? analyserCsv(texte, correspondance) : null), [texte, correspondance]);
  const accords = useMemo(() => {
    const r = { oui: 0, non: 0, inconnu: 0 };
    analyse?.lignes.forEach((l) => r[l.consentement]++);
    return r;
  }, [analyse]);

  function fermer() {
    setOuvert(false);
    setTexte(null);
    setNomFichier("");
    setPreuve("");
    setResultat(null);
    setErreur(null);
  }

  async function choisir(fichier: File | undefined) {
    setErreur(null);
    setResultat(null);
    if (!fichier) return;
    if (fichier.size > MAX_OCTETS_IMPORT) {
      setErreur("Fichier trop lourd : 500 Ko au plus (environ 2 000 contacts).");
      return;
    }
    const contenu = await fichier.text();
    setNomFichier(fichier.name);
    setTexte(contenu);
    setCorrespondance(correspondanceAuto(decouperCsv(contenu).entete));
  }

  async function importer() {
    if (!texte) return;
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard<{ crees: number; misAJour: number; ignores: string[] }>("contact.importer", { csv: texte, source, preuve, correspondance });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    const { crees, misAJour } = r.data;
    setResultat(`${crees} contact${crees > 1 ? "s" : ""} créé${crees > 1 ? "s" : ""}, ${misAJour} mis à jour.`);
    setTexte(null);
    router.refresh();
  }

  const pret = !!analyse && analyse.lignes.length > 0;

  return (
    <>
      <Bouton variante="secondaire" icone={<Upload className="h-4 w-4" />} onClick={() => setOuvert(true)}>
        Importer
      </Bouton>
      <Modale
        ouvert={ouvert}
        onFermer={fermer}
        largeur="lg"
        titre="Importer des contacts"
        description="Fichier CSV avec une ligne d'en-tête. Téléphone au format international (+221…). Un contact déjà présent garde son nom ; ses étiquettes s'ajoutent et son accord est mis à jour si la ligne en donne un."
        actions={
          resultat ? (
            <Bouton onClick={fermer}>Fermer</Bouton>
          ) : (
            <>
              <Bouton variante="secondaire" onClick={fermer}>
                Annuler
              </Bouton>
              <Bouton onClick={importer} disabled={!pret || envoi}>
                {envoi ? "Import…" : pret ? `Importer ${analyse!.lignes.length} contact${analyse!.lignes.length > 1 ? "s" : ""}` : "Importer"}
              </Bouton>
            </>
          )
        }
      >
        {resultat ? (
          <p role="status" className="text-sm text-succes">
            {resultat}
          </p>
        ) : (
          <div className="space-y-5">
            <div>
              <label htmlFor="fichier-import" className="mb-1.5 block text-sm font-medium text-encre">
                Fichier CSV
              </label>
              <input
                id="fichier-import"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => choisir(e.target.files?.[0])}
                className="block w-full text-sm text-encre file:mr-3 file:rounded-lg file:border file:border-bordure file:bg-brume file:px-3 file:py-1.5 file:text-sm"
              />
              {nomFichier && decoupe && (
                <p className="mt-1.5 text-xs text-texte-secondaire">
                  {nomFichier} : {decoupe.lignes.length} ligne{decoupe.lignes.length > 1 ? "s" : ""}, {decoupe.entete.length} colonne{decoupe.entete.length > 1 ? "s" : ""}.
                </p>
              )}
            </div>

            {decoupe && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-encre">Correspondance des colonnes</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  {CHAMPS_IMPORT.map((champ) => (
                    <label key={champ} className="block text-sm">
                      <span className="mb-1 block text-texte-secondaire">{LIBELLE_CHAMP_IMPORT[champ]}</span>
                      <select
                        value={correspondance[champ] ?? ""}
                        onChange={(e) => setCorrespondance((c) => ({ ...c, [champ]: e.target.value === "" ? null : Number(e.target.value) }))}
                        className={`${CLASSES_CHAMP} h-10`}
                      >
                        <option value="">Ne pas importer</option>
                        {decoupe.entete.map((col, i) => (
                          <option key={i} value={i}>
                            {col || `Colonne ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </section>
            )}

            {analyse && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-encre">Aperçu</h3>
                {analyse.lignes.length > 0 ? (
                  <>
                    <p className="mb-2 text-sm text-texte-secondaire">
                      {analyse.lignes.length} contact{analyse.lignes.length > 1 ? "s" : ""} valide{analyse.lignes.length > 1 ? "s" : ""} : {accords.oui} accepté
                      {accords.oui > 1 ? "s" : ""}, {accords.non} refusé{accords.non > 1 ? "s" : ""}, {accords.inconnu} inconnu{accords.inconnu > 1 ? "s" : ""}.
                    </p>
                    <div className="overflow-x-auto rounded-lg border border-bordure">
                      <table className="w-full min-w-[520px] text-left text-sm">
                        <thead className="bg-brume/60 text-xs text-texte-secondaire">
                          <tr>
                            <th className="px-3 py-2 font-medium">Nom</th>
                            <th className="px-3 py-2 font-medium">Téléphone</th>
                            <th className="px-3 py-2 font-medium">E-mail</th>
                            <th className="px-3 py-2 font-medium">Accord</th>
                            <th className="px-3 py-2 font-medium">Étiquettes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analyse.lignes.slice(0, 5).map((l) => (
                            <tr key={l.telephone} className="border-t border-bordure">
                              <td className="px-3 py-2 text-encre">{l.nom ?? "—"}</td>
                              <td className="px-3 py-2 tabular-nums text-encre">{l.telephone}</td>
                              <td className="px-3 py-2 text-texte-secondaire">{l.email ?? "—"}</td>
                              <td className="px-3 py-2 text-texte-secondaire">{LIBELLE_ACCORD_IMPORT[l.consentement]}</td>
                              <td className="px-3 py-2 text-texte-secondaire">{l.etiquettes?.join(", ") || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : null}
                {analyse.erreurs.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs text-attention-pastel-texte">
                    {analyse.erreurs.slice(0, 5).map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                    {analyse.erreurs.length > 5 && <li>… et d&apos;autres lignes ignorées.</li>}
                  </ul>
                )}
              </section>
            )}

            {pret && accords.oui > 0 && (
              <section className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="mb-1 block font-medium text-encre">Comment l&apos;accord a-t-il été recueilli ?</span>
                  <select value={source} onChange={(e) => setSource(e.target.value as SourceConsentement)} className={`${CLASSES_CHAMP} h-10`}>
                    {SOURCES_SAISIES.map((s) => (
                      <option key={s} value={s}>
                        {LIBELLE_SOURCE[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-medium text-encre">Preuve (facultatif)</span>
                  <input value={preuve} onChange={(e) => setPreuve(e.target.value)} maxLength={500} placeholder="Ex. : inscriptions au salon du 12 mars" className={`${CLASSES_CHAMP} h-10`} />
                </label>
                <p className="text-xs text-texte-secondaire sm:col-span-2">
                  N&apos;indiquez « oui » que pour les personnes qui ont réellement accepté de recevoir vos messages sur WhatsApp.
                </p>
              </section>
            )}
            {erreur && <p className="text-sm text-erreur">{erreur}</p>}
          </div>
        )}
      </Modale>
    </>
  );
}
