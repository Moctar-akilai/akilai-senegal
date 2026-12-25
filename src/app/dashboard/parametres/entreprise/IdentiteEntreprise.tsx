"use client";

import { useRef, useState, type PointerEvent as PointerEventReact } from "react";
import { useRouter } from "next/navigation";
import { ImageUp, Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { controleLogo, LOGO, NOM_ENTREPRISE_MAX } from "@/lib/entreprise/identite-commun";
import { PastilleIdentite } from "../../cadre/PastilleIdentite";
import { afficherErreur, Bouton, Champ, EnTeteCarte, Modale, useAction, useModificationsNonEnregistrees } from "@/components/ui";

// ============================================================================
// Paramètres → Profil de l'entreprise : nom et logo affichés en haut de la
// barre latérale (et dans l'en-tête sur téléphone). Le logo (PNG, JPEG ou
// SVG, 2 Mo) est recadré en carré dans le navigateur puis envoyé en PNG ; le
// serveur le revérifie et le normalise (PNG 256 × 256).
// ============================================================================

type Image = { url: string; largeur: number; hauteur: number };

export function IdentiteEntreprise({ nomInitial, nomParDefaut, logoUrl }: { nomInitial: string; nomParDefaut: string; logoUrl: string | null }) {
  const router = useRouter();
  const [nom, setNom] = useState(nomInitial);
  const enregistrement = useAction();
  const logo = useAction();
  const { marquerEnregistre } = useModificationsNonEnregistrees(nom);
  const selecteur = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<Image | null>(null);

  async function enregistrerNom() {
    const r = await enregistrement.executer(() => ecrireDashboard("entreprise.nom", { nom }), { succes: "Nom de l'entreprise enregistré" });
    if (r?.ok) {
      marquerEnregistre();
      router.refresh();
    }
  }

  async function choisir(f: File | undefined) {
    if (selecteur.current) selecteur.current.value = "";
    if (!f) return;
    const refus = controleLogo({ type: f.type, taille: f.size });
    if (refus) return afficherErreur(refus);
    const url = URL.createObjectURL(f);
    try {
      const img = await chargerImage(url);
      // Un SVG sans dimensions est lu en 512 × 512.
      setImage({ url, largeur: img.naturalWidth || LOGO.coteEnvoye, hauteur: img.naturalHeight || LOGO.coteEnvoye });
    } catch {
      URL.revokeObjectURL(url);
      afficherErreur("Image illisible.");
    }
  }

  async function envoyer(dataUrl: string) {
    const r = await logo.executer(() => ecrireDashboard("entreprise.logo", { image: dataUrl }), { succes: "Logo enregistré" });
    if (r?.ok) {
      fermer();
      router.refresh();
    }
  }

  function fermer() {
    if (image) URL.revokeObjectURL(image.url);
    setImage(null);
  }

  async function retirer() {
    const r = await logo.executer(() => ecrireDashboard("entreprise.supprimerLogo", {}), { succes: "Logo retiré" });
    if (r?.ok) router.refresh();
  }

  const nomAffiche = nom.trim() || nomParDefaut;

  return (
    <div>
      <EnTeteCarte titre="Identité" description="Le nom et le logo de votre entreprise s'affichent en haut du menu. Sans logo, ses initiales sont affichées." />
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <div className="flex items-center gap-4 sm:flex-col sm:items-center">
          <PastilleIdentite nom={nomAffiche} logoUrl={logoUrl} taille={72} />
          <div className="flex flex-wrap gap-2 sm:justify-center">
            <Bouton variante="secondaire" taille="petit" icone={<ImageUp className="h-4 w-4" aria-hidden="true" />} onClick={() => selecteur.current?.click()} disabled={logo.enCours}>
              {logoUrl ? "Changer" : "Ajouter un logo"}
            </Bouton>
            {logoUrl && (
              <Bouton variante="discret" taille="petit" icone={<Trash2 className="h-4 w-4" aria-hidden="true" />} onClick={retirer} etat={logo.etat} libelleEncours="Retrait…">
                Retirer
              </Bouton>
            )}
          </div>
          <input ref={selecteur} type="file" accept={LOGO.typesAcceptes.join(",")} className="hidden" onChange={(e) => choisir(e.target.files?.[0])} />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <Champ
            label="Nom de l'entreprise"
            value={nom}
            maxLength={NOM_ENTREPRISE_MAX}
            placeholder={nomParDefaut}
            onChange={(e) => setNom(e.target.value)}
            aide="PNG, JPEG ou SVG pour le logo, 2 Mo au plus, recadré en carré."
          />
          <Bouton onClick={enregistrerNom} etat={enregistrement.etat} libelleEncours="Enregistrement…" libelleSucces="✓ Enregistré">
            Enregistrer le nom
          </Bouton>
        </div>
      </div>
      {image && <Recadrage image={image} enCours={logo.enCours} onAnnuler={fermer} onValider={envoyer} />}
    </div>
  );
}

function chargerImage(url: string) {
  return new Promise<HTMLImageElement>((ok, ko) => {
    const i = new window.Image();
    i.onload = () => ok(i);
    i.onerror = () => ko(new Error("illisible"));
    i.src = url;
  });
}

const CADRE = 240;

// Recadrage carré : zoom et déplacement (souris ou doigt) dans un cadre.
function Recadrage({ image, enCours, onAnnuler, onValider }: { image: Image; enCours: boolean; onAnnuler: () => void; onValider: (dataUrl: string) => void }) {
  const [zoom, setZoom] = useState(1);
  const [decalage, setDecalage] = useState({ x: 0, y: 0 });
  const glisse = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  // Échelle pour que le petit côté remplisse le cadre.
  const base = CADRE / Math.min(image.largeur, image.hauteur);
  const l = image.largeur * base * zoom;
  const h = image.hauteur * base * zoom;
  const borne = (d: { x: number; y: number }) => ({
    x: Math.min((l - CADRE) / 2, Math.max(-(l - CADRE) / 2, d.x)),
    y: Math.min((h - CADRE) / 2, Math.max(-(h - CADRE) / 2, d.y)),
  });
  const pos = borne(decalage);

  function bas(e: PointerEventReact<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    glisse.current = { x: e.clientX, y: e.clientY, dx: pos.x, dy: pos.y };
  }
  function bouge(e: PointerEventReact<HTMLDivElement>) {
    const g = glisse.current;
    if (!g) return;
    setDecalage(borne({ x: g.dx + e.clientX - g.x, y: g.dy + e.clientY - g.y }));
  }

  async function valider() {
    const img = await chargerImage(image.url).catch(() => null);
    if (!img) return afficherErreur("Image illisible.");
    const cote = LOGO.coteEnvoye;
    const canvas = document.createElement("canvas");
    canvas.width = cote;
    canvas.height = cote;
    const ctx = canvas.getContext("2d");
    if (!ctx) return afficherErreur("Image illisible.");
    const r = cote / CADRE;
    ctx.drawImage(img, (CADRE / 2 + pos.x - l / 2) * r, (CADRE / 2 + pos.y - h / 2) * r, l * r, h * r);
    onValider(canvas.toDataURL("image/png"));
  }

  return (
    <Modale
      ouvert
      titre="Recadrer le logo"
      description="Faites glisser l'image et ajustez le zoom : la zone visible devient votre logo."
      onFermer={onAnnuler}
      actions={
        <>
          <Bouton variante="secondaire" onClick={onAnnuler} disabled={enCours}>
            Annuler
          </Bouton>
          <Bouton onClick={valider} etat={enCours ? "encours" : "repos"} libelleEncours="Enregistrement…">
            Enregistrer le logo
          </Bouton>
        </>
      }
    >
      <div className="flex flex-col items-center gap-4">
        <div
          className="relative cursor-grab touch-none overflow-hidden rounded-lg border border-bordure-forte bg-[repeating-conic-gradient(var(--color-brume)_0_25%,var(--color-carte)_0_50%)] bg-[length:16px_16px] active:cursor-grabbing"
          style={{ width: CADRE, height: CADRE }}
          onPointerDown={bas}
          onPointerMove={bouge}
          onPointerUp={() => (glisse.current = null)}
          onPointerCancel={() => (glisse.current = null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image.url}
            alt="Aperçu du logo"
            draggable={false}
            className="pointer-events-none absolute max-w-none select-none"
            style={{ width: l, height: h, left: CADRE / 2 + pos.x - l / 2, top: CADRE / 2 + pos.y - h / 2 }}
          />
        </div>
        <label className="flex w-full max-w-xs items-center gap-3 text-sm text-texte-secondaire">
          Zoom
          <input type="range" min={1} max={4} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="flex-1 accent-[var(--color-bleu)]" />
        </label>
      </div>
    </Modale>
  );
}
