"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Pencil, Plus, QrCode, Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { afficherErreur, Bouton, Carte, Champ, demasquerElement, EnTeteCarte, masquerElement, Modale, notifier, PageVide, secoursDashboard, supprimerAvecAnnulation, useElementsMasques } from "@/components/ui";
import { messageTable } from "@/lib/restaurant/commandes-commun";

type TableVue = { id: string; nom: string; position: number; svg: string | null; lien: string | null };

// « 1-12 » → 1 à 12 ; « Terrasse 1, Terrasse 2 » → deux tables.
function nomsDepuisSaisie(t: string): string[] {
  const plage = /^\s*(\d{1,3})\s*[-à]\s*(\d{1,3})\s*$/.exec(t);
  if (plage) {
    const [a, b] = [Number(plage[1]), Number(plage[2])].sort((x, y) => x - y);
    return Array.from({ length: Math.min(b - a + 1, 200) }, (_, i) => String(a + i));
  }
  return t.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
}

export function TablesQr({ etablissement, tables: toutesTables, numero, surPlace }: { etablissement: { id: string; nom: string }; tables: TableVue[]; numero: string | null; surPlace: boolean }) {
  const masques = useElementsMasques();
  const tables = toutesTables.filter((t) => !masques.has(t.id));
  const router = useRouter();
  const [saisie, setSaisie] = useState("");
  const [renommage, setRenommage] = useState<{ id: string; nom: string } | null>(null);
  const [occupe, setOccupe] = useState(false);
  const setErreur = afficherErreur;

  // Table retirée tout de suite, supprimée au bout de 6 s sauf « Annuler ».
  function supprimerTable(t: { id: string; nom: string }) {
    supprimerAvecAnnulation({
      message: `${/^\d+$/.test(t.nom) ? `Table ${t.nom}` : t.nom} supprimée`,
      masquer: () => masquerElement(t.id),
      restaurer: () => demasquerElement(t.id),
      executer: () => ecrireDashboard("restaurant.table.supprimer", { id: t.id }),
      envoiDeSecours: secoursDashboard("restaurant.table.supprimer", { id: t.id }),
      apres: () => {
        router.refresh();
        setTimeout(() => demasquerElement(t.id), 1500);
      },
    });
  }

  async function action(nom: string, payload: Record<string, unknown>) {
    setOccupe(true);
    setErreur(null);
    const r = await ecrireDashboard(nom, payload);
    setOccupe(false);
    if (!r.ok) {
      setErreur(r.error);
      return false;
    }
    if (nom === "restaurant.table.ajouter") notifier.succes("Tables ajoutées");
    else if (nom === "restaurant.table.renommer") notifier.succes("Table renommée");
    router.refresh();
    return true;
  }

  const pdf = `/api/restaurant/qr?e=${etablissement.id}`;
  return (
    <div className="space-y-5">
      {!surPlace && (
        <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
          Le mode « Sur place » n&apos;est pas activé (onglet Commandes) : l&apos;assistant ne prendra pas de commande à table.
        </p>
      )}
      {!numero && (
        <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
          Connectez un numéro WhatsApp (Paramètres → Canaux et réseaux) pour générer les QR codes.
        </p>
      )}
      <Carte>
        <EnTeteCarte
          titre="Ajouter des tables"
          description="Un numéro ou un nom par table. Le QR ouvre WhatsApp avec un message pré-rempli : l'assistant reconnaît la table et prend la commande sur place."
        />
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end [&>*]:min-w-0"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await action("restaurant.table.ajouter", { etablissement_id: etablissement.id, noms: nomsDepuisSaisie(saisie) })) setSaisie("");
          }}
        >
          <Champ className="flex-1" label="Tables" placeholder="1-12, ou Terrasse 1, Terrasse 2" value={saisie} onChange={(e) => setSaisie(e.target.value)} />
          <Bouton type="submit" disabled={occupe || !saisie.trim()} icone={<Plus className="h-4 w-4" aria-hidden="true" />}>
            Ajouter
          </Bouton>
        </form>
      </Carte>

      {tables.length === 0 ? (
        <PageVide icone={<QrCode className="h-6 w-6" aria-hidden="true" />} titre="Aucune table" aide="Ajoutez vos tables pour imprimer leurs QR codes." />
      ) : (
        <Carte>
          <EnTeteCarte
            titre={`${tables.length} table${tables.length > 1 ? "s" : ""}`}
            description="Le PDF place 6 QR codes par page A4, avec le nom du restaurant et « Commandez sur WhatsApp »."
            action={
              numero ? (
                <a href={pdf} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-encre px-4 text-sm font-medium text-white hover:bg-encre-survol lg:min-h-10">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Télécharger le PDF
                </a>
              ) : null
            }
          />
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {tables.map((t) => (
              <li key={t.id} className="flex min-w-0 flex-col items-center rounded-lg border border-bordure p-3 text-center">
                {t.svg ? (
                  <div className="w-full max-w-[140px] [&>svg]:h-auto [&>svg]:w-full" role="img" aria-label={`QR code de la table ${t.nom}`} dangerouslySetInnerHTML={{ __html: t.svg }} />
                ) : (
                  <div className="flex aspect-square w-full max-w-[140px] items-center justify-center rounded bg-brume text-texte-secondaire">
                    <QrCode className="h-8 w-8" aria-hidden="true" />
                  </div>
                )}
                <p className="mt-2 w-full truncate font-display text-sm font-semibold text-encre">{/^\d+$/.test(t.nom) ? `Table ${t.nom}` : t.nom}</p>
                <p className="w-full truncate text-xs text-texte-secondaire" title={messageTable(t.nom, etablissement.nom)}>
                  « {messageTable(t.nom, etablissement.nom)} »
                </p>
                <div className="mt-2 flex gap-1">
                  <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Renommer ${t.nom}`} onClick={() => setRenommage({ id: t.id, nom: t.nom })}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                  <Bouton variante="discret" taille="petit" className="!px-2" aria-label={`Supprimer ${t.nom}`} disabled={occupe} onClick={() => supprimerTable(t)}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                </div>
              </li>
            ))}
          </ul>
        </Carte>
      )}
      <Modale
        ouvert={!!renommage}
        titre="Renommer la table"
        description="Le QR code change : réimprimez-le."
        onFermer={() => setRenommage(null)}
        largeur="sm"
        actions={
          <>
            <Bouton variante="secondaire" onClick={() => setRenommage(null)}>
              Annuler
            </Bouton>
            <Bouton disabled={occupe} onClick={async () => renommage && (await action("restaurant.table.renommer", renommage)) && setRenommage(null)}>
              Enregistrer
            </Bouton>
          </>
        }
      >
        {renommage && <Champ label="Nom ou numéro" value={renommage.nom} maxLength={30} onChange={(e) => setRenommage({ ...renommage, nom: e.target.value })} />}
      </Modale>
    </div>
  );
}
