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
    acceptation_auto_payees: reglages.acceptation_auto_payees,
    delai_livraison: commerce.delai_livraison ?? "",
    delai_retrait: commerce.delai_retrait ?? "",
  });
  const { etat, enregistrer } = useEnregistrer(boutique.id, "commande");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees(v);
  const mode = (m: "livraison" | "a_emporter", oui: boolean) => setV({ ...v, modes: oui ? [...v.modes, m] : v.modes.filter((x) => x !== m) });
  return (
    <div className="space-y-5">
      <Carte>
        <EnTeteCarte
          titre="Prise de commande par l'assistant"
          description="Activée, l'assistant présente vos articles, note la taille et la couleur, remplit le panier avec le client, envoie le récapitulatif et n'enregistre la commande qu'après la confirmation du client : les articles sont alors gardés pour lui. AkilAI transmet les commandes : il n'encaisse rien."
        />
        <Case coche={v.commandes_actives} onChange={(c) => setV({ ...v, commandes_actives: c })} aide="Les commandes arrivent dans Commerce → Commandes et sont notifiées à votre équipe sur WhatsApp.">
          L&apos;assistant prend les commandes pour {boutique.nom}
        </Case>
        <fieldset className="mt-5">
          <legend className="mb-2 text-sm font-medium text-encre">Modes acceptés</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            <Case coche={v.modes.includes("a_emporter")} onChange={(c) => mode("a_emporter", c)}>
              Retrait en boutique
            </Case>
            <Case coche={v.modes.includes("livraison")} onChange={(c) => mode("livraison", c)}>
              Livraison
            </Case>
          </div>
        </fieldset>
        <div className="mt-5 max-w-sm">
          {numeros.length ? (
            <ListeDeroulante label="Numéro WhatsApp des commandes" aide="L'assistant prend les commandes uniquement sur ce numéro. Il ne peut pas servir aussi à un restaurant." value={v.channel_account_id} onChange={(e) => setV({ ...v, channel_account_id: e.target.value })}>
              <option value="">Choisissez un numéro</option>
              {numeros.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.nom ? `${n.nom} · ` : ""}
                  {n.numero}
                </option>
              ))}
            </ListeDeroulante>
          ) : (
            <p className="text-sm text-texte-secondaire">
              Aucun numéro WhatsApp connecté.{" "}
              <a href="/dashboard/parametres#whatsapp" className="text-bleu-texte underline">
                Connectez un numéro
              </a>{" "}
              pour que l&apos;assistant prenne les commandes.
            </p>
          )}
          {v.commandes_actives && !v.channel_account_id && <p className="mt-2 text-sm text-erreur">Choisissez le numéro WhatsApp sur lequel l&apos;assistant prend les commandes.</p>}
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Délais et acceptation" description="Les délais de retrait et de livraison sont annoncés au client dans le récapitulatif, tels que vous les écrivez." />
        <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
          <Champ label="Délai de retrait" value={v.delai_retrait} maxLength={80} placeholder="dès le lendemain" onChange={(e) => setV({ ...v, delai_retrait: e.target.value })} />
          <Champ label="Délai de livraison" value={v.delai_livraison} maxLength={80} placeholder="24 à 48 h" onChange={(e) => setV({ ...v, delai_livraison: e.target.value })} />
          <ListeDeroulante
            label="Délai pour accepter une commande"
            aide="Rappel à mi-délai et un peu avant la fin (notification et son sur l'écran Commandes). Passé ce délai, la commande est refusée automatiquement, le client est prévenu, remboursé s'il a payé en ligne, et les articles redeviennent disponibles."
            value={v.delai_acceptation_minutes}
            onChange={(e) => setV({ ...v, delai_acceptation_minutes: e.target.value })}
          >
            {!DELAIS_ACCEPTATION.some((d) => String(d.minutes) === v.delai_acceptation_minutes) && <option value={v.delai_acceptation_minutes}>{v.delai_acceptation_minutes} minutes</option>}
            {DELAIS_ACCEPTATION.map((d) => (
              <option key={d.minutes} value={d.minutes}>
                {d.libelle}
              </option>
            ))}
          </ListeDeroulante>
        </div>
        <div className="mt-5">
          <Case coche={v.acceptation_auto_payees} onChange={(c) => setV({ ...v, acceptation_auto_payees: c })} aide="Une commande payée en ligne est acceptée dès le paiement, avec le délai ci-dessus annoncé au client. Les autres commandes restent à accepter sur l'écran Commandes.">
            Accepter automatiquement les commandes payées
          </Case>
        </div>
      </Carte>
      <BarreEnregistrer
        etat={etat}
        modifie={modifie}
        onClick={() =>
          enregistrer(
            { commandes_actives: v.commandes_actives, modes: v.modes, channel_account_id: v.channel_account_id, delai_acceptation_minutes: Number(v.delai_acceptation_minutes), acceptation_auto_payees: v.acceptation_auto_payees, reglages_commerce: { delai_livraison: v.delai_livraison, delai_retrait: v.delai_retrait } },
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
          description="Un rayon en kilomètres (le client partage sa position WhatsApp), ou une liste de quartiers ou de codes postaux. La première zone qui correspond donne les frais. Hors zone, l'assistant propose le retrait."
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
        <p className="mt-3 text-xs text-texte-secondaire">
          Les adresses de vos clients sont localisées par l&apos;API Adresse de l&apos;État (France) ou, ailleurs, par{" "}
          <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer" className="underline">
            Powered by Geoapify
          </a>{" "}
          et{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" className="underline">
            © les contributeurs d&apos;OpenStreetMap
          </a>
          .
        </p>
      </Carte>
      <Carte>
        <EnTeteCarte titre="Conditions" />
        <div className="grid gap-4 sm:grid-cols-3 [&>*]:min-w-0">
          <Champ label={`Minimum de commande (${devise})`} inputMode="decimal" value={c.minimum} placeholder="Aucun" onChange={(e) => setC({ ...c, minimum: e.target.value })} />
          <Champ label={`Livraison offerte dès (${devise})`} inputMode="decimal" value={c.seuil_gratuit} placeholder="Jamais" onChange={(e) => setC({ ...c, seuil_gratuit: e.target.value })} />
        </div>
      </Carte>
      <Carte>
        <EnTeteCarte titre="Expédition des courses" />
        <div className="grid gap-2 sm:grid-cols-3">
          {(
            [
              ["livreurs", "Vos livreurs", "Livreurs de la boutique ou indépendants : chaque course leur est envoyée sur WhatsApp quand la commande est prête."],
              ["prestataire", "Un prestataire de livraison", "Coursier ou service de livraison commandé par vous : l'écran Commandes affiche les informations de la course à copier."],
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
            <p className="text-sm text-texte-secondaire">
              La course (adresse, lien Google Maps, téléphone du client, montant à encaisser) part du numéro d&apos;AkilAI, avec un modèle approuvé par Meta. Cochez l&apos;accord seulement si le livreur a accepté de recevoir ces messages.
            </p>
            {livreurs.map((l, i) => (
              <div key={i} className="grid gap-3 rounded-lg border border-bordure p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end [&>*]:min-w-0">
                <Champ label="Nom" value={l.nom} onChange={(e) => livreur(i, { nom: e.target.value })} />
                <Champ label="Numéro WhatsApp" inputMode="tel" placeholder="+221 77 000 00 00" value={l.telephone} onChange={(e) => livreur(i, { telephone: e.target.value })} />
                <Bouton variante="discret" className="!px-2" aria-label={`Retirer ${l.nom || "ce livreur"}`} onClick={() => setLivreurs(livreurs.filter((_, n) => n !== i))}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Bouton>
                <label className="flex items-center gap-2 text-sm text-encre sm:col-span-3">
                  <input type="checkbox" className="h-4 w-4 accent-encre" checked={l.accord} onChange={(e) => livreur(i, { accord: e.target.checked, accord_le: e.target.checked ? l.accord_le : null })} />
                  Ce livreur accepte de recevoir les courses sur WhatsApp
                  {l.accord_le && <Pastille ton="succes">accord du {new Date(l.accord_le).toLocaleDateString("fr-FR")}</Pastille>}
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

const CHOIX: { code: ChoixEnLigne; libelle: string; aide: string }[] = [
  { code: "non", libelle: "Non proposé", aide: "Les moyens de paiement ci-dessus seulement." },
  { code: "choix", libelle: "Au choix du client", aide: "Le client peut payer en ligne ou avec un autre moyen accepté." },
  { code: "obligatoire", libelle: "Paiement en ligne obligatoire", aide: "La commande n'arrive sur l'écran Commandes qu'une fois payée." },
];

export function ReglagesPaiementBoutique({ boutique, paiement, compte, urlsNotification }: { boutique: Boutique; paiement: ReglagesPaiement; compte: CompteAffiche | null; urlsNotification: Record<Fournisseur, string> }) {
  const [v, setV] = useState({ ...paiement, lien_texte: paiement.lien_texte ?? "" });
  const { etat, enregistrer } = useEnregistrer(boutique.id, "paiement");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees(v);
  const france = boutique.devise === "EUR";
  return (
    <div className="space-y-5">
      <Carte>
        <EnTeteCarte titre="Moyens de paiement" description={france ? "La livraison se paie en ligne avant l'envoi. Pour le retrait, le client paie en ligne ou en boutique." : "L'assistant les propose selon la livraison ou le retrait. Vous marquez la commande « Payée » quand vous avez reçu l'argent."} />
        <div className="grid gap-2">
          <Case coche={v.sur_place} onChange={(c) => setV({ ...v, sur_place: c })} aide="Au moment du retrait.">
            En boutique
          </Case>
          <Case coche={v.a_la_livraison} onChange={(c) => setV({ ...v, a_la_livraison: c, exception_livraison: c ? v.exception_livraison : false })} aide={france ? "Non proposé par défaut en France." : "Le montant à encaisser est indiqué sur la commande et au livreur."}>
            À la livraison
          </Case>
          {france && v.a_la_livraison && <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">{AVERTISSEMENT_LIVRAISON_FRANCE}</p>}
          <Case coche={v.lien_actif} onChange={(c) => setV({ ...v, lien_actif: c })} aide="Lien ou numéro (Wave, Orange Money…) donné au client à la confirmation. Vous vérifiez la réception vous-même.">
            Votre lien ou numéro de paiement
          </Case>
          {v.lien_actif && <Champ label="Texte donné au client" value={v.lien_texte} maxLength={200} placeholder="Wave au 77 000 00 00" onChange={(e) => setV({ ...v, lien_texte: e.target.value })} />}
        </div>
      </Carte>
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
      {compte && (
        <Carte>
          <EnTeteCarte titre="Paiement en ligne selon le mode" description="Le lien est envoyé par l'assistant juste après la confirmation de la commande, au montant exact." />
          <div className="space-y-4">
            {(["a_emporter", "livraison"] as const).map((m) => (
              <fieldset key={m} className="rounded-lg border border-bordure p-3">
                <legend className="px-1 text-sm font-medium text-encre">{m === "livraison" ? "Livraison" : "Retrait en boutique"}</legend>
                <div className="mt-1 grid gap-2">
                  {CHOIX.map((c) => (
                    <label key={c.code} className="flex cursor-pointer items-start gap-3 rounded-md p-1.5 hover:bg-brume">
                      <input type="radio" name={`en-ligne-${m}`} className="mt-0.5 h-4 w-4 accent-encre" checked={v.en_ligne[m] === c.code} onChange={() => setV({ ...v, en_ligne: { ...v.en_ligne, sur_place: "non", [m]: c.code } })} />
                      <span className="min-w-0">
                        <span className="block text-sm text-encre">{c.libelle}</span>
                        <span className="block text-xs text-texte-secondaire">{c.aide}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <div className="grid max-w-xl gap-3 sm:grid-cols-2">
              <ListeDeroulante label="Relance si le lien n'est pas payé" aide="Un seul message, avec le bouton « Payer », après la validation de la commande." value={String(v.rappel_minutes)} onChange={(e) => setV({ ...v, rappel_minutes: Number(e.target.value) })}>
                {DELAIS_RAPPEL_PAIEMENT.map((d) => (
                  <option key={d} value={d} disabled={d >= v.delai_lien_minutes}>
                    {d < 60 ? `${d} minutes après` : "1 heure après"}
                  </option>
                ))}
              </ListeDeroulante>
              <ListeDeroulante label="Validité du lien" aide="La commande n'arrive chez vous qu'une fois payée : à l'expiration du lien, elle est annulée, le client prévenu et les articles redeviennent disponibles." value={String(v.delai_lien_minutes)} onChange={(e) => setV({ ...v, delai_lien_minutes: Number(e.target.value) })}>
                {DELAIS_LIEN.map((d) => (
                  <option key={d} value={d}>
                    {d < 60 ? `${d} minutes` : d === 60 ? "1 heure" : d === 90 ? "1 h 30" : `${d / 60} heures`}
                  </option>
                ))}
              </ListeDeroulante>
            </div>
            {compte.fournisseur === "stripe" && (
              <Case
                coche={v.stripe_tous_moyens === true}
                onChange={(c) => setV({ ...v, stripe_tous_moyens: c })}
                aide="Non coché : carte bancaire seulement, avec Apple Pay et Google Pay quand le téléphone les propose. Coché : aussi les autres moyens activés dans votre tableau de bord Stripe (Bancontact, EPS, Amazon Pay…)."
              >
                Proposer les autres moyens de paiement activés dans Stripe
              </Case>
            )}
            <p className="text-xs text-texte-secondaire">
              Refusée ou annulée après paiement : remboursement automatique (Stripe, Flutterwave) ; en cas d&apos;échec, la carte affiche « À rembourser » avec un lien vers votre tableau de bord.
            </p>
          </div>
        </Carte>
      )}
      <BarreEnregistrer etat={etat} modifie={modifie} onClick={() => enregistrer({ ...v, en_ligne: compte ? { ...v.en_ligne, sur_place: "non" } : { sur_place: "non", a_emporter: "non", livraison: "non" } }, () => marquerEnregistre())} />
    </div>
  );
}
