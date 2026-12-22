"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { Bouton, Champ, EnTeteCarte, Modale, Pastille } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { lienMapsDepuis, MAX_ADRESSES, type Adresse } from "@/lib/localisation/adresses-commun";

// Adresses de l'entreprise (siège, boutiques, agences) : l'assistant envoie
// le lien Google Maps de l'adresse demandée (outil envoyer_localisation).
export function Adresses({ adresses }: { adresses: Adresse[] }) {
  const [edition, setEdition] = useState<Adresse | "nouvelle" | null>(null);
  const [aSupprimer, setASupprimer] = useState<Adresse | null>(null);
  const router = useRouter();
  const [envoi, setEnvoi] = useState(false);

  async function supprimer() {
    if (!aSupprimer) return;
    setEnvoi(true);
    await ecrireDashboard("adresse.supprimer", { id: aSupprimer.id });
    setEnvoi(false);
    setASupprimer(null);
    router.refresh();
  }

  return (
    <div id="adresses">
      <EnTeteCarte
        titre="Adresses"
        description="Siège, boutiques, agences : quand un contact demande l'adresse ou comment venir, l'assistant envoie le lien Google Maps (et la carte sur WhatsApp si la latitude et la longitude sont connues)."
        action={
          <Bouton variante="secondaire" taille="petit" icone={<Plus className="h-3.5 w-3.5" />} onClick={() => setEdition("nouvelle")} disabled={adresses.length >= MAX_ADRESSES}>
            Ajouter
          </Bouton>
        }
      />
      {adresses.length === 0 ? (
        <p className="rounded-lg border border-dashed border-bordure-forte p-4 text-sm text-texte-secondaire">Aucune adresse pour le moment.</p>
      ) : (
        <ul className="divide-y divide-bordure rounded-lg border border-bordure">
          {adresses.map((a) => (
            <li key={a.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-texte-secondaire" aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-encre">{a.nom}</p>
                  <p className="text-sm text-texte-secondaire">{a.adresse}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <a href={a.lien_maps} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-bleu-texte underline">
                      Voir sur Google Maps <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                    {a.latitude != null ? <Pastille ton="succes">Carte WhatsApp</Pastille> : <Pastille>Lien seul</Pastille>}
                  </div>
                </div>
              </div>
              <div className="flex gap-1 pl-7 sm:pl-0">
                <Bouton variante="discret" taille="petit" icone={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdition(a)}>
                  Modifier
                </Bouton>
                <Bouton variante="discret" taille="petit" icone={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setASupprimer(a)}>
                  Supprimer
                </Bouton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {edition && <FormulaireAdresse key={edition === "nouvelle" ? "nouvelle" : edition.id} adresse={edition === "nouvelle" ? null : edition} onFermer={() => setEdition(null)} />}
      <Modale
        ouvert={!!aSupprimer}
        onFermer={() => setASupprimer(null)}
        titre="Supprimer cette adresse ?"
        description={`L'assistant ne proposera plus « ${aSupprimer?.nom ?? ""} ».`}
        largeur="sm"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setASupprimer(null)}>
              Annuler
            </Bouton>
            <Bouton variante="danger" onClick={supprimer} disabled={envoi}>
              Supprimer
            </Bouton>
          </>
        }
      />
    </div>
  );
}

function FormulaireAdresse({ adresse, onFermer }: { adresse: Adresse | null; onFermer: () => void }) {
  const router = useRouter();
  const [nom, setNom] = useState(adresse?.nom ?? "");
  const [texte, setTexte] = useState(adresse?.adresse ?? "");
  const [lien, setLien] = useState(adresse && adresse.lien_maps !== lienMapsDepuis(adresse.adresse, adresse.latitude, adresse.longitude) ? adresse.lien_maps : "");
  const [latitude, setLatitude] = useState(adresse?.latitude?.toString() ?? "");
  const [longitude, setLongitude] = useState(adresse?.longitude?.toString() ?? "");
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const apercu = lien.trim() || (texte.trim() ? lienMapsDepuis(texte, latitude ? Number(latitude.replace(",", ".")) : null, longitude ? Number(longitude.replace(",", ".")) : null) : "");

  async function valider() {
    setEnvoi(true);
    setErreur(null);
    const r = await ecrireDashboard("adresse.enregistrer", { id: adresse?.id, nom, adresse: texte, lien_maps: lien, latitude, longitude });
    setEnvoi(false);
    if (!r.ok) return setErreur(r.error);
    onFermer();
    router.refresh();
  }

  return (
    <Modale
      ouvert
      onFermer={onFermer}
      titre={adresse ? "Modifier l'adresse" : "Ajouter une adresse"}
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer}>
            Annuler
          </Bouton>
          <Bouton onClick={valider} disabled={envoi || !nom.trim() || !texte.trim()}>
            {envoi ? "Enregistrement…" : "Enregistrer"}
          </Bouton>
        </>
      }
    >
      <div className="space-y-3">
        <Champ label="Nom" placeholder="Ex. Boutique de Plateau" maxLength={80} value={nom} onChange={(e) => setNom(e.target.value)} />
        <Champ label="Adresse" placeholder="Ex. 12 avenue Léopold Sédar Senghor, Dakar" maxLength={300} value={texte} onChange={(e) => setTexte(e.target.value)} />
        <Champ
          label="Lien Google Maps (facultatif)"
          aide="Collez le lien partagé depuis Google Maps. Sans lien, il est créé à partir de l'adresse."
          placeholder="https://maps.app.goo.gl/…"
          inputMode="url"
          value={lien}
          onChange={(e) => setLien(e.target.value)}
        />
        <div className="grid grid-cols-2 gap-3">
          <Champ label="Latitude (facultatif)" inputMode="decimal" placeholder="14.6928" value={latitude} onChange={(e) => setLatitude(e.target.value)} />
          <Champ label="Longitude (facultatif)" inputMode="decimal" placeholder="-17.4467" value={longitude} onChange={(e) => setLongitude(e.target.value)} />
        </div>
        <p className="text-xs text-texte-secondaire">Avec la latitude et la longitude, WhatsApp affiche une carte. Dans Google Maps, un appui long sur le lieu les affiche.</p>
        {apercu && (
          <a href={apercu} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all text-xs font-medium text-bleu-texte underline">
            Vérifier le lien <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
          </a>
        )}
        {erreur && <p className="text-sm text-erreur-pastel-texte">{erreur}</p>}
      </div>
    </Modale>
  );
}
