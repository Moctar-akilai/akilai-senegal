"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, Champ, EnTeteCarte, ListeDeroulante, Pastille, useAction, useModificationsNonEnregistrees } from "@/components/ui";
import { DELAIS_ACCEPTATION, type ReglagesCommerce } from "@/lib/commerce/commande-commun";
import { DELAIS_LIEN, DELAIS_RAPPEL_PAIEMENT, type ChoixEnLigne, type Fournisseur } from "@/lib/commandes/paiements/paiements-commun";
import { AVERTISSEMENT_LIVRAISON_FRANCE, type ReglagesCommande as Reglages, type ReglagesLivraison, type ReglagesPaiement, type TypeZone } from "@/lib/restaurant/commandes-commun";
import { BarreEnregistrer, Case } from "@/app/dashboard/restaurant/reglages/ReglagesCommandes";
import { ConnexionPaiement, type CompteAffiche } from "@/app/dashboard/restaurant/reglages/PaiementEnLigne";

type Boutique = { id: string; nom: string; devise: "XOF" | "EUR" };
const SUCCES = { commande: "Réglages des commandes enregistrés", livraison: "Réglages de livraison enregistrés", paiement: "Réglages de paiement enregistrés" };

function useEnregistrer(id: string, section: keyof typeof SUCCES) {
  const router = useRouter();
  const action = useAction();
  return {
    etat: action.etat,
    enregistrer: async (valeurs: unknown, apres: () => void) => {
      const r = await action.executer(() => ecrireDashboard("commerce.reglages.enregistrer", { etablissement_id: id, section, valeurs }), { succes: SUCCES[section] });
      if (r?.ok) {
        apres();
        router.refresh();
      }
    },
  };
}

export function ReglagesCommande({ boutique, reglages, commerce, numeros }: { boutique: Boutique; reglages: Reglages; commerce: ReglagesCommerce; numeros: { id: string; numero: string; nom: string | null }[] }) {
  const [v, setV] = useState({
    commandes_actives: reglages.commandes_actives,
    modes: reglages.modes.filter((m) => m !== "sur_place"),
    channel_account_id: reglages.channel_account_id ?? "",
    delai_acceptation_minutes: String(reglages.delai_acceptation_minutes),
    delai_livraison: commerce.delai_livraison ?? "",
    delai_retrait: commerce.delai_retrait ?? "",
  });
  const { etat, enregistrer } = useEnregistrer(boutique.id, "commande");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees(v);
  const mode = (m: "livraison" | "a_emporter", oui: boolean) => setV({ ...v, modes: oui ? [...v.modes, m] : v.modes.filter((x) => x !== m) });
  return (
    <div className="space-y-5">
      <Carte>
        <EnTeteCarte titre="Prise de commande par l'assistant" description="L'assistant présente vos articles, note la taille et la couleur, puis enregistre la commande quand le client confirme. Les articles sont alors gardés pour lui." />
        <Case coche={v.commandes_actives} onChange={(c) => setV({ ...v, commandes_actives: c })} aide="Vous acceptez chaque commande dans Commerce → Commandes.">
          L&apos;assistant prend les commandes pour {boutique.nom}
        </Case>
        <div className="mt-5 max-w-md">
          {numeros.length ? (
            <ListeDeroulante label="Numéro WhatsApp de la boutique" aide="Les commandes sont prises sur ce numéro seulement. Il ne peut pas servir aussi à un restaurant." value={v.channel_account_id} onChange={(e) => setV({ ...v, channel_account_id: e.target.value })}>
              <option value="">Choisir…</option>
              {numeros.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.numero}
                  {n.nom ? ` (${n.nom})` : ""}
                </option>
              ))}
            </ListeDeroulante>
          ) : (
            <p className="text-sm text-texte-secondaire">Connectez d&apos;abord un numéro WhatsApp dans Paramètres → Canaux et réseaux.</p>
          )}
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Livraison et retrait" description="Le délai est annoncé au client dans le récapitulatif, tel que vous l'écrivez." />
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-3">
            <Case coche={v.modes.includes("livraison")} onChange={(c) => mode("livraison", c)}>
              Livraison
            </Case>
            <Champ label="Délai de livraison" value={v.delai_livraison} maxLength={80} placeholder="24 à 48 h" onChange={(e) => setV({ ...v, delai_livraison: e.target.value })} />
          </div>
          <div className="space-y-3">
            <Case coche={v.modes.includes("a_emporter")} onChange={(c) => mode("a_emporter", c)}>
              Retrait en boutique
            </Case>
            <Champ label="Délai de retrait" value={v.delai_retrait} maxLength={80} placeholder="dès le lendemain" onChange={(e) => setV({ ...v, delai_retrait: e.target.value })} />
          </div>
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Acceptation" description="Sans réponse de votre part, la commande est refusée automatiquement, le client est prévenu (et remboursé s'il a payé en ligne) et les articles redeviennent disponibles. Vous recevez deux rappels avant." />
        <div className="max-w-xs">
          <ListeDeroulante label="Délai pour accepter une commande" value={v.delai_acceptation_minutes} onChange={(e) => setV({ ...v, delai_acceptation_minutes: e.target.value })}>
            {!DELAIS_ACCEPTATION.some((d) => String(d.minutes) === v.delai_acceptation_minutes) && <option value={v.delai_acceptation_minutes}>{v.delai_acceptation_minutes} minutes</option>}
            {DELAIS_ACCEPTATION.map((d) => (
              <option key={d.minutes} value={d.minutes}>
                {d.libelle}
              </option>
            ))}
          </ListeDeroulante>
        </div>
      </Carte>
      <BarreEnregistrer
        etat={etat}
        modifie={modifie}
        onClick={() =>
          enregistrer(
            { commandes_actives: v.commandes_actives, modes: v.modes, channel_account_id: v.channel_account_id, delai_acceptation_minutes: Number(v.delai_acceptation_minutes), reglages_commerce: { delai_livraison: v.delai_livraison, delai_retrait: v.delai_retrait } },
            () => marquerEnregistre()
          )
        }
      />
    </div>
  );
}

const TYPES_ZONE: Record<TypeZone, string> = { quartiers: "Liste de quartiers", codes_postaux: "Codes postaux", rayon: "Rayon autour de la boutique" };

export function ReglagesLivraisonBoutique({ boutique, livraison, situee }: { boutique: Boutique; livraison: ReglagesLivraison; situee: boolean }) {
  const [zones, setZones] = useState(livraison.zones.map((z) => ({ id: z.id, nom: z.nom, type: z.type, rayon_km: z.rayon_km == null ? "" : String(z.rayon_km).replace(".", ","), valeurs: z.valeurs.join(", "), frais: String(z.frais) })));
  const [livreurs, setLivreurs] = useState(livraison.livreurs.map((l) => ({ ...l, accord: !!l.accord_le })));
  const [c, setC] = useState({ minimum: livraison.minimum ? String(livraison.minimum) : "", seuil_gratuit: livraison.seuil_gratuit == null ? "" : String(livraison.seuil_gratuit), expedition: livraison.expedition === "livreurs" ? "livreurs" : "prestataire" });
  const { etat, enregistrer } = useEnregistrer(boutique.id, "livraison");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees({ zones, livreurs, c });
  const devise = boutique.devise === "EUR" ? "€" : "F CFA";
  const zone = (i: number, p: Partial<(typeof zones)[number]>) => setZones(zones.map((z, n) => (n === i ? { ...z, ...p } : z)));
  const livreur = (i: number, p: Partial<(typeof livreurs)[number]>) => setLivreurs(livreurs.map((l, n) => (n === i ? { ...l, ...p } : l)));
  return (
    <div className="space-y-5">
      <Carte>
        <EnTeteCarte
          titre="Zones de livraison"
          description="La première zone qui correspond à l'adresse du client donne les frais. Hors zone, l'assistant propose le retrait."
          action={
            <Bouton variante="secondaire" taille="petit" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => setZones([...zones, { id: "", nom: `Zone ${zones.length + 1}`, type: boutique.devise === "EUR" ? "codes_postaux" : "quartiers", rayon_km: "", valeurs: "", frais: "" }])}>
              Ajouter une zone
            </Bouton>
          }
        />
        {zones.some((z) => z.type === "rayon") && !situee && (
          <p className="mb-4 rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">Pour une zone en rayon, ajoutez la latitude et la longitude de l&apos;adresse de {boutique.nom} (Paramètres → Profil de l&apos;entreprise → Adresses).</p>
        )}
        {!zones.length && <p className="text-sm text-texte-secondaire">Aucune zone : la livraison ne peut pas être proposée.</p>}
        <div className="space-y-3">
          {zones.map((z, i) => (
            <div key={i} className="grid gap-3 rounded-lg border border-bordure p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end [&>*]:min-w-0">
              <Champ label="Nom" value={z.nom} onChange={(e) => zone(i, { nom: e.target.value })} />
              <ListeDeroulante label="Type" value={z.type} onChange={(e) => zone(i, { type: e.target.value as TypeZone })}>
                {(Object.keys(TYPES_ZONE) as TypeZone[]).map((t) => (
                  <option key={t} value={t}>
                    {TYPES_ZONE[t]}
                  </option>
                ))}
              </ListeDeroulante>
              <Champ label={`Frais (${devise})`} inputMode="decimal" value={z.frais} placeholder="0 = gratuit" onChange={(e) => zone(i, { frais: e.target.value })} />
              <Bouton variante="discret" className="!px-2" aria-label={`Supprimer la zone ${z.nom}`} onClick={() => setZones(zones.filter((_, n) => n !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Bouton>
              <div className="sm:col-span-4">
                {z.type === "rayon" ? (
                  <Champ label="Rayon (km)" inputMode="decimal" value={z.rayon_km} placeholder="5" onChange={(e) => zone(i, { rayon_km: e.target.value })} />
                ) : (
                  <Champ label={z.type === "quartiers" ? "Quartiers (séparés par des virgules)" : "Codes postaux (séparés par des virgules)"} value={z.valeurs} placeholder={z.type === "quartiers" ? "Plateau, Médina, Fann" : "75011, 75012"} onChange={(e) => zone(i, { valeurs: e.target.value })} />
                )}
              </div>
            </div>
          ))}
        </div>
      </Carte>
      <Carte>
        <EnTeteCarte titre="Conditions" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Champ label={`Minimum de commande (${devise})`} inputMode="decimal" value={c.minimum} placeholder="Aucun" onChange={(e) => setC({ ...c, minimum: e.target.value })} />
          <Champ label={`Livraison offerte dès (${devise})`} inputMode="decimal" value={c.seuil_gratuit} placeholder="Jamais" onChange={(e) => setC({ ...c, seuil_gratuit: e.target.value })} />
        </div>
      </Carte>
      <Carte>
        <EnTeteCarte titre="Qui livre" />
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ["prestataire", "Vous organisez la livraison", "L'écran Commandes donne les informations de la course à copier."],
              ["livreurs", "Vos livreurs, prévenus sur WhatsApp", "La course leur est envoyée quand la commande est prête à partir."],
            ] as const
          ).map(([code, titre, aide]) => (
            <label key={code} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${c.expedition === code ? "border-encre" : "border-bordure"}`}>
              <input type="radio" name="expedition" className="mt-0.5 accent-encre" checked={c.expedition === code} onChange={() => setC({ ...c, expedition: code })} />
              <span>
                <span className="block text-sm font-medium text-encre">{titre}</span>
                <span className="block text-xs text-texte-secondaire">{aide}</span>
              </span>
            </label>
          ))}
        </div>
        {c.expedition === "livreurs" && (
          <div className="mt-4 space-y-3">
            {livreurs.map((l, i) => (
              <div key={i} className="grid gap-3 rounded-lg border border-bordure p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end [&>*]:min-w-0">
                <Champ label="Nom" value={l.nom} onChange={(e) => livreur(i, { nom: e.target.value })} />
                <Champ label="Numéro WhatsApp" inputMode="tel" placeholder="+221 77 000 00 00" value={l.telephone} onChange={(e) => livreur(i, { telephone: e.target.value })} />
                <Bouton variante="discret" className="!px-2" aria-label={`Retirer ${l.nom || "ce livreur"}`} onClick={() => setLivreurs(livreurs.filter((_, n) => n !== i))}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Bouton>
                <label className="flex items-start gap-2 text-sm text-encre sm:col-span-3">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-encre" checked={l.accord} onChange={(e) => livreur(i, { accord: e.target.checked, accord_le: e.target.checked ? l.accord_le : null })} />A accepté de recevoir les courses sur WhatsApp
                </label>
              </div>
            ))}
            <Bouton variante="secondaire" taille="petit" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => setLivreurs([...livreurs, { id: "", nom: "", telephone: "", accord: false, accord_le: null }])}>
              Ajouter un livreur
            </Bouton>
          </div>
        )}
      </Carte>
      <BarreEnregistrer etat={etat} modifie={modifie} onClick={() => enregistrer({ ...livraison, zones, livreurs, ...c, minimum: c.minimum || 0, seuil_gratuit: c.seuil_gratuit }, () => marquerEnregistre())} />
    </div>
  );
}

const CHOIX: { code: ChoixEnLigne; libelle: string }[] = [
  { code: "obligatoire", libelle: "Obligatoire : la commande n'arrive chez vous qu'une fois payée" },
  { code: "choix", libelle: "Au choix du client" },
  { code: "non", libelle: "Non proposé" },
];

export function ReglagesPaiementBoutique({ boutique, paiement, compte, urlsNotification }: { boutique: Boutique; paiement: ReglagesPaiement; compte: CompteAffiche | null; urlsNotification: Record<Fournisseur, string> }) {
  const [v, setV] = useState({ ...paiement, lien_texte: paiement.lien_texte ?? "" });
  const { etat, enregistrer } = useEnregistrer(boutique.id, "paiement");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees(v);
  const france = boutique.devise === "EUR";
  return (
    <div className="space-y-5">
      <ConnexionPaiement module="commerce" etablissementId={boutique.id} devise={boutique.devise} compte={compte} urlsNotification={urlsNotification} />
      {!france && (
        <Carte>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-display text-base font-semibold text-encre">Wave</p>
              <p className="mt-1 text-sm text-texte-secondaire">Paiement Wave directement sur votre compte Wave Business, depuis la conversation.</p>
            </div>
            <Pastille>Bientôt</Pastille>
          </div>
        </Carte>
      )}
      <Carte>
        <EnTeteCarte titre="Moyens de paiement" description={france ? "La livraison se paie en ligne avant l'envoi. Pour le retrait, le client paie en ligne ou en boutique." : "L'assistant les propose selon la livraison ou le retrait. Vous marquez la commande « Payée » quand vous avez reçu l'argent."} />
        <div className="grid gap-2">
          <Case coche={v.a_la_livraison} onChange={(c) => setV({ ...v, a_la_livraison: c, exception_livraison: c ? v.exception_livraison : false })} aide={france ? "Non proposé par défaut en France." : "Le montant à encaisser est indiqué sur la commande et au livreur."}>
            À la livraison
          </Case>
          {france && v.a_la_livraison && <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">{AVERTISSEMENT_LIVRAISON_FRANCE}</p>}
          <Case coche={v.sur_place} onChange={(c) => setV({ ...v, sur_place: c })} aide="Au moment du retrait.">
            En boutique
          </Case>
          <Case coche={v.lien_actif} onChange={(c) => setV({ ...v, lien_actif: c })} aide="Lien ou numéro (Wave, Orange Money…) donné au client à la confirmation. Vous vérifiez la réception vous-même.">
            Votre lien ou numéro de paiement
          </Case>
          {v.lien_actif && <Champ label="Texte donné au client" value={v.lien_texte} maxLength={200} placeholder="Wave au 77 000 00 00" onChange={(e) => setV({ ...v, lien_texte: e.target.value })} />}
        </div>
      </Carte>
      {compte && (
        <Carte>
          <EnTeteCarte titre="Paiement en ligne" description="Le bouton « Payer » part juste après la confirmation du client. Sans paiement à temps, la commande est annulée et les articles redeviennent disponibles." />
          <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
            {(["livraison", "a_emporter"] as const).map((m) => (
              <ListeDeroulante key={m} label={m === "livraison" ? "Pour la livraison" : "Pour le retrait"} value={v.en_ligne[m]} onChange={(e) => setV({ ...v, en_ligne: { ...v.en_ligne, sur_place: "non", [m]: e.target.value as ChoixEnLigne } })}>
                {CHOIX.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.libelle}
                  </option>
                ))}
              </ListeDeroulante>
            ))}
            <ListeDeroulante label="Temps laissé pour payer" value={String(v.delai_lien_minutes)} onChange={(e) => setV({ ...v, delai_lien_minutes: Number(e.target.value) })}>
              {DELAIS_LIEN.map((d) => (
                <option key={d} value={d}>
                  {d} minutes
                </option>
              ))}
            </ListeDeroulante>
            <ListeDeroulante label="Relance s'il n'a pas payé" value={String(v.rappel_minutes)} onChange={(e) => setV({ ...v, rappel_minutes: Number(e.target.value) })}>
              {DELAIS_RAPPEL_PAIEMENT.map((d) => (
                <option key={d} value={d} disabled={d >= v.delai_lien_minutes}>
                  {d} minutes après
                </option>
              ))}
            </ListeDeroulante>
          </div>
          {compte.fournisseur === "stripe" && (
            <div className="mt-4">
              <Case coche={v.stripe_tous_moyens === true} onChange={(c) => setV({ ...v, stripe_tous_moyens: c })} aide="Sinon : carte bancaire, Apple Pay et Google Pay.">
                Proposer les autres moyens de paiement activés dans Stripe
              </Case>
            </div>
          )}
        </Carte>
      )}
      <BarreEnregistrer etat={etat} modifie={modifie} onClick={() => enregistrer({ ...v, en_ligne: compte ? { ...v.en_ligne, sur_place: "non" } : { sur_place: "non", a_emporter: "non", livraison: "non" } }, () => marquerEnregistre())} />
    </div>
  );
}
