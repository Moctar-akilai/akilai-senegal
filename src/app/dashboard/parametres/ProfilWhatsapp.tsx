"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { ExternalLink, ImagePlus } from "lucide-react";
import { Bouton, Champ, ListeDeroulante, Modale, Pastille, CLASSES_CHAMP } from "@/components/ui";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import {
  CATEGORIES_PROFIL,
  controlePhotoProfil,
  LIENS_PROFIL,
  LIMITES_PROFIL,
  PHOTO_PROFIL,
  statutNomAffichage,
  statutVerification,
  validerProfilWhatsapp,
  type ProfilWhatsapp,
} from "@/lib/whatsapp/profil-commun";

// ============================================================================
// Fiche « Profil WhatsApp Business » d'un numéro (Paramètres → WhatsApp) :
// photo, À propos, description, adresse, e-mail, sites web, catégorie ; nom
// d'affichage et son statut ; vérification de l'entreprise. Relu chez Meta à
// chaque ouverture (en coexistence, l'application WhatsApp Business peut
// aussi le modifier : la dernière modification l'emporte).
// ============================================================================

type Vue = {
  profil: ProfilWhatsapp;
  photoUrl: string | null;
  coexistence: boolean;
  nomAffichage: string | null;
  statutNom: string | null;
  nouveauNom: string | null;
  statutNouveauNom: string | null;
  verification: string | null;
  modifiable: boolean;
  avisAutorisation: string | null;
};

// Image choisie → dimensions vérifiées, puis carré JPEG réduit dans le
// navigateur (le serveur revérifie tout).
async function preparerImage(fichier: File): Promise<{ apercu: string; base64: string } | { erreur: string }> {
  const avant = controlePhotoProfil({ type: fichier.type, taille: fichier.size });
  if (avant) return { erreur: avant };
  const url = URL.createObjectURL(fichier);
  try {
    const img = await new Promise<HTMLImageElement>((ok, ko) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => ko(new Error("illisible"));
      i.src = url;
    });
    const dims = controlePhotoProfil({ type: fichier.type, taille: fichier.size, largeur: img.naturalWidth, hauteur: img.naturalHeight });
    if (dims) return { erreur: dims };
    const cote = Math.min(PHOTO_PROFIL.coteEnvoye, img.naturalWidth, img.naturalHeight);
    const source = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = cote;
    canvas.height = cote;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { erreur: "Photo illisible." };
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cote, cote);
    ctx.drawImage(img, (img.naturalWidth - source) / 2, (img.naturalHeight - source) / 2, source, source, 0, 0, cote, cote);
    const base64 = canvas.toDataURL("image/jpeg", 0.9);
    return { apercu: base64, base64 };
  } catch {
    return { erreur: "Photo illisible." };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Compteur({ valeur, max }: { valeur: string; max: number }) {
  const n = [...valeur].length;
  return <span className={`text-xs ${n > max ? "text-erreur" : "text-texte-secondaire"}`}>{n} / {max}</span>;
}

export function ProfilWhatsappBouton({ channelId, numero }: { channelId: string; numero: string | null }) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <>
      <Bouton variante="secondaire" onClick={() => setOuvert(true)} className="w-full sm:w-auto">
        Profil WhatsApp Business
      </Bouton>
      {ouvert && <FicheProfil channelId={channelId} numero={numero} onFermer={() => setOuvert(false)} />}
    </>
  );
}

function FicheProfil({ channelId, numero, onFermer }: { channelId: string; numero: string | null; onFermer: () => void }) {
  const [vue, setVue] = useState<Vue | null>(null);
  const [saisie, setSaisie] = useState<ProfilWhatsapp | null>(null);
  const [photo, setPhoto] = useState<{ apercu: string; base64: string } | null>(null);
  const [etat, setEtat] = useState<"chargement" | "pret" | "envoi">("chargement");
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);

  // Lecture chez WhatsApp à l'ouverture de la fiche.
  useEffect(() => {
    let actif = true;
    void ecrireDashboard<Vue>("whatsapp.profil.lire", { channelId }).then((r) => {
      if (!actif) return;
      if (r.ok) {
        setVue(r.data);
        setSaisie({ ...r.data.profil, websites: [...r.data.profil.websites] });
      } else setErreur(r.error);
      setEtat("pret");
    });
    return () => {
      actif = false;
    };
  }, [channelId]);

  const maj = (partiel: Partial<ProfilWhatsapp>) => {
    setSaisie((s) => (s ? { ...s, ...partiel } : s));
    setSucces(null);
  };

  async function choisirPhoto(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setErreur(null);
    const r = await preparerImage(f);
    if ("erreur" in r) setErreur(r.erreur);
    else setPhoto(r);
  }

  async function enregistrer() {
    if (!saisie) return;
    const v = validerProfilWhatsapp({ ...saisie });
    if (!v.ok) {
      setErreur(v.erreur);
      return;
    }
    setErreur(null);
    setEtat("envoi");
    const r = await ecrireDashboard<Vue>("whatsapp.profil.modifier", { channelId, ...v.profil, photo: photo?.base64 ?? null });
    setEtat("pret");
    if (!r.ok) {
      setErreur(r.error);
      return;
    }
    setVue(r.data);
    setSaisie({ ...r.data.profil, websites: [...r.data.profil.websites] });
    setPhoto(null);
    setSucces("Profil enregistré chez WhatsApp. Il peut mettre quelques minutes à apparaître chez vos clients.");
  }

  const nom = statutNomAffichage(vue?.statutNom);
  const nouveau = vue?.nouveauNom ? statutNomAffichage(vue.statutNouveauNom) : null;
  const verif = statutVerification(vue?.verification);
  const sites = saisie ? [...saisie.websites, "", ""].slice(0, LIMITES_PROFIL.websites) : [];

  return (
    <Modale
      ouvert
      largeur="lg"
      titre="Profil WhatsApp Business"
      description={numero ?? undefined}
      onFermer={onFermer}
      actions={
        <>
          <Bouton variante="secondaire" onClick={onFermer}>
            Fermer
          </Bouton>
          <Bouton onClick={() => void enregistrer()} disabled={!saisie || etat !== "pret"}>
            {etat === "envoi" ? "Enregistrement…" : "Enregistrer"}
          </Bouton>
        </>
      }
    >
      {etat === "chargement" && <p className="text-sm text-texte-secondaire">Lecture du profil chez WhatsApp…</p>}
      {vue && saisie && (
        <div className="space-y-5">
          {vue.avisAutorisation && (
            <p className="rounded-lg bg-attention-pastel/60 px-3 py-2 text-sm text-attention-pastel-texte">{vue.avisAutorisation}</p>
          )}
          {vue.coexistence && (
            <p className="rounded-lg bg-bleu-pale px-3 py-2 text-sm text-encre">
              Ce numéro est aussi utilisé dans l&apos;application WhatsApp Business : vous pouvez y modifier le profil également. La dernière modification l&apos;emporte, d&apos;un côté comme de l&apos;autre.
            </p>
          )}

          <div className="grid gap-3 rounded-xl border border-bordure p-3 sm:grid-cols-2">
            <div className="space-y-1">
              <p className="text-xs text-texte-secondaire">Nom d&apos;affichage</p>
              <p className="font-medium text-encre">{vue.nomAffichage ?? "—"}</p>
              <Pastille ton={nom.ton}>{nom.libelle}</Pastille>
              {vue.nouveauNom && nouveau && (
                <p className="text-xs text-texte-secondaire">
                  Nouveau nom demandé : « {vue.nouveauNom} » · {nouveau.libelle}
                </p>
              )}
              <a href={LIENS_PROFIL.nomAffichage} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-bleu-texte hover:underline">
                Règles du nom d&apos;affichage <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
            <div className="space-y-1">
              <p className="text-xs text-texte-secondaire">Vérification de l&apos;entreprise</p>
              <Pastille ton={verif.ton}>{verif.libelle}</Pastille>
              <p className="text-xs text-texte-secondaire">Faite dans le Business Manager de Meta, elle permet un nom d&apos;affichage plus libre et des limites d&apos;envoi plus hautes.</p>
              <a href={LIENS_PROFIL.verification} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-bleu-texte hover:underline">
                Marche à suivre <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- URL signée de Meta ou aperçu local */}
            {photo?.apercu || vue.photoUrl ? <img src={photo?.apercu ?? vue.photoUrl ?? ""} alt="Photo de profil" className="h-20 w-20 rounded-full border border-bordure object-cover" /> : <div className="flex h-20 w-20 items-center justify-center rounded-full bg-brume text-xs text-texte-secondaire">Aucune</div>}
            <div className="space-y-1">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-bordure-forte px-3 py-2 text-sm font-medium text-encre hover:bg-brume">
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
                {photo ? "Choisir une autre photo" : "Changer la photo"}
                <input type="file" accept="image/jpeg,image/png" className="sr-only" onChange={(e) => void choisirPhoto(e)} />
              </label>
              <p className="text-xs text-texte-secondaire">JPEG ou PNG, 5 Mo au plus, au moins 192 × 192 px. Recadrée en carré ; WhatsApp l&apos;affiche en rond.</p>
            </div>
          </div>

          <div>
            <Champ label="À propos" value={saisie.about} maxLength={LIMITES_PROFIL.about} onChange={(e) => maj({ about: e.target.value })} required />
            <div className="mt-1 text-right">
              <Compteur valeur={saisie.about} max={LIMITES_PROFIL.about} />
            </div>
          </div>
          <div>
            <label htmlFor={`desc-${channelId}`} className="mb-1.5 block text-sm font-medium text-encre">
              Description
            </label>
            <textarea id={`desc-${channelId}`} rows={4} value={saisie.description} maxLength={LIMITES_PROFIL.description} onChange={(e) => maj({ description: e.target.value })} className={`${CLASSES_CHAMP} py-2`} />
            <div className="mt-1 text-right">
              <Compteur valeur={saisie.description} max={LIMITES_PROFIL.description} />
            </div>
          </div>
          <Champ label="Adresse" value={saisie.address} maxLength={LIMITES_PROFIL.address} onChange={(e) => maj({ address: e.target.value })} autoComplete="street-address" />
          <Champ label="E-mail" type="email" inputMode="email" value={saisie.email} maxLength={LIMITES_PROFIL.email} onChange={(e) => maj({ email: e.target.value })} autoComplete="email" />
          {sites.map((w, i) => (
            <Champ
              key={i}
              label={i === 0 ? "Site web" : "Second site web (facultatif)"}
              inputMode="url"
              placeholder="https://"
              value={w}
              maxLength={LIMITES_PROFIL.website}
              onChange={(e) => {
                const liste = [...sites];
                liste[i] = e.target.value;
                maj({ websites: liste });
              }}
            />
          ))}
          <ListeDeroulante label="Catégorie" value={saisie.vertical} onChange={(e) => maj({ vertical: e.target.value })}>
            <option value="">Non précisée</option>
            {CATEGORIES_PROFIL.map((c) => (
              <option key={c.code} value={c.code}>
                {c.libelle}
              </option>
            ))}
          </ListeDeroulante>
        </div>
      )}
      {erreur && (
        <p role="alert" className="mt-4 rounded-lg bg-erreur-pastel px-3 py-2 text-sm text-erreur-pastel-texte">
          {erreur}
        </p>
      )}
      {succes && (
        <p role="status" className="mt-4 text-sm text-succes-pastel-texte">
          {succes}
        </p>
      )}
    </Modale>
  );
}
