"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, Champ, EnTeteCarte, ListeDeroulante, Pastille, useAction, useModificationsNonEnregistrees, type EtatBouton } from "@/components/ui";
import { CHOIX_EN_LIGNE, DELAIS_LIEN, DELAIS_RAPPEL_PAIEMENT, type Fournisseur } from "@/lib/restaurant/paiements/paiements-commun";
import { ConnexionPaiement, type CompteAffiche } from "./PaiementEnLigne";
import { ConnexionUberDirect, type CompteUberAffiche } from "./LivraisonUber";
import { ConnexionStuart, type CompteStuartAffiche } from "./LivraisonStuart";
import { LIBELLES_TAILLES, NOMS_COURTS, NOMS_PRESTATAIRES, TAILLES_COLIS, type Prestataire } from "@/lib/restaurant/livraison/livraison-commun";
import { AVANCES_MINUTES, fraisClientUber, LIBELLES_AJUSTEMENT } from "@/lib/restaurant/uber/uber-commun";
import { formaterPrix } from "@/lib/restaurant/menu-commun";
import { AVERTISSEMENT_LIVRAISON_FRANCE, MESSAGE_LIVRAISON_SANS_PAIEMENT, livraisonSansPaiement, paiementFrance, REGLAGES_DEFAUT, MESSAGE_CAISSE_NON_CONNECTEE, MESSAGE_NUMERO_REQUIS, messageDoubleCourse, MODES, type Livreur, type ModeCommande, type ReglagesCommande, type ReglagesLivraison, type ReglagesPaiement, type TypeZone } from "@/lib/restaurant/commandes-commun";

// Réglages de commande d'un établissement (R1-b) : prise de commande par
// l'assistant, modes, retrait, cadence ; livraison ; paiement.

const SUCCES_SECTION = {
  commande: "Réglages des commandes enregistrés",
  livraison: "Réglages de livraison enregistrés",
  paiement: "Réglages de paiement enregistrés",
  experience: "Réglages de l'expérience enregistrés",
} as const;

// Enregistrement d'une section des réglages : bouton avec état, notification
// de succès ou d'erreur ; `apres` (marquer le formulaire comme enregistré).
export function useEnregistrer(etablissementId: string, section: "commande" | "livraison" | "paiement" | "experience") {
  const router = useRouter();
  const action = useAction();
  async function enregistrer(valeurs: unknown, apres?: () => void) {
    const r = await action.executer(() => ecrireDashboard("restaurant.reglagesCommande.enregistrer", { etablissement_id: etablissementId, section, valeurs }), { succes: SUCCES_SECTION[section] });
    if (r?.ok) {
      apres?.();
      router.refresh();
    }
  }
  return { etat: action.etat, enregistrer };
}

export function Case({ coche, onChange, children, aide, disabled }: { coche: boolean; onChange: (v: boolean) => void; children: React.ReactNode; aide?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-start gap-3 rounded-lg border border-bordure p-3 ${disabled ? "opacity-60" : "cursor-pointer hover:border-bordure-forte"}`}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-encre" checked={coche} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-encre">{children}</span>
        {aide && <span className="mt-0.5 block text-xs text-texte-secondaire">{aide}</span>}
      </span>
    </label>
  );
}

export function BarreEnregistrer({ etat, onClick, modifie }: { etat: EtatBouton; onClick: () => void; modifie?: boolean }) {
  return (
    <div className="sticky -bottom-5 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-bordure bg-brume/95 px-4 py-3 backdrop-blur lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:px-0 lg:backdrop-blur-none">
      <Bouton onClick={onClick} etat={etat}>
        Enregistrer
      </Bouton>
      {modifie && etat === "repos" && <span className="text-xs text-texte-secondaire">Modifications non enregistrées</span>}
    </div>
  );
}

// Établissement en cours de réglage, en haut de chaque onglet (évite de
// connecter un compte au mauvais établissement) ; liste pour en changer.
export function ChoixEtablissement({ etablissements, courant, vue, module = "restaurant" }: { module?: "restaurant" | "commerce"; etablissements: { id: string; nom: string }[]; courant: string; vue: string }) {
  const router = useRouter();
  const nom = etablissements.find((e) => e.id === courant)?.nom ?? "";
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3 rounded-xl border border-bordure bg-carte px-4 py-3">
      <div className="min-w-0">
        <p className="text-xs text-texte-secondaire">{module === "commerce" ? "Vous réglez la boutique" : "Vous réglez l'établissement"}</p>
        <p className="truncate font-display text-lg font-semibold text-encre">{nom}</p>
      </div>
      {etablissements.length > 1 && (
        <div className="w-full sm:w-64">
          <ListeDeroulante label={module === "commerce" ? "Changer de boutique" : "Changer d'établissement"} value={courant} onChange={(e) => router.push(`/dashboard/${module}/reglages?vue=${vue}&e=${e.target.value}`)}>
            {etablissements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nom}
              </option>
            ))}
          </ListeDeroulante>
        </div>
      )}
    </div>
  );
}

// --- Commandes -----------------------------------------------------------------

export function ReglagesCommandes({
  etablissement,
  reglages,
  numeros,
}: {
  etablissement: { id: string; nom: string };
  reglages: ReglagesCommande;
  numeros: { id: string; numero: string; nom: string | null }[];
}) {
  const [v, setV] = useState({
    commandes_actives: reglages.commandes_actives,
    modes: reglages.modes,
    preparation_minutes: String(reglages.preparation_minutes),
    intervalle_retrait_minutes: String(reglages.intervalle_retrait_minutes),
    delai_acceptation_minutes: String(reglages.delai_acceptation_minutes),
    acceptation_auto_payees: reglages.acceptation_auto_payees,
    cadence_max_par_creneau: reglages.cadence_max_par_creneau == null ? "" : String(reglages.cadence_max_par_creneau),
    channel_account_id: reglages.channel_account_id ?? "",
  });
  const { etat, enregistrer } = useEnregistrer(etablissement.id, "commande");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees(v);
  const basculerMode = (m: ModeCommande, on: boolean) => setV({ ...v, modes: on ? [...v.modes, m] : v.modes.filter((x) => x !== m) });

  return (
    <div className="space-y-5">
      <Carte>
        <EnTeteCarte
          titre="Prise de commande par l'assistant"
          description="Activée, l'assistant consulte le menu, remplit le panier avec le client, propose une seule suggestion, envoie le récapitulatif et n'enregistre la commande qu'après la confirmation du client. AkilAI transmet les commandes : il n'encaisse rien."
        />
        <Case coche={v.commandes_actives} onChange={(c) => setV({ ...v, commandes_actives: c })} aide="Les commandes arrivent dans Restaurant → Commandes et sont notifiées à votre équipe sur WhatsApp.">
          L&apos;assistant prend les commandes pour {etablissement.nom}
        </Case>
        <fieldset className="mt-5">
          <legend className="mb-2 text-sm font-medium text-encre">Modes acceptés</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {MODES.map((m) => (
              <Case key={m.code} coche={v.modes.includes(m.code)} onChange={(c) => basculerMode(m.code, c)}>
                {m.libelle}
              </Case>
            ))}
          </div>
        </fieldset>
        <div className="mt-5 max-w-sm">
          {numeros.length > 0 ? (
            <ListeDeroulante
              label="Numéro WhatsApp des commandes"
              aide="L'assistant prend les commandes uniquement sur ce numéro (jamais sur Facebook, Instagram ou un autre numéro). Il sert aussi aux QR codes des tables."
              value={v.channel_account_id}
              onChange={(e) => setV({ ...v, channel_account_id: e.target.value })}
            >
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
          {v.commandes_actives && !v.channel_account_id && <p className="mt-2 text-sm text-erreur">{MESSAGE_NUMERO_REQUIS}</p>}
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="À emporter et cadence" description="Le premier créneau proposé tient compte du temps de préparation, de la pause et du nombre de commandes déjà prises par créneau de 15 minutes." />
        <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
          <Champ label="Temps de préparation (minutes)" type="number" inputMode="numeric" min={0} max={240} value={v.preparation_minutes} onChange={(e) => setV({ ...v, preparation_minutes: e.target.value })} />
          <ListeDeroulante label="Créneaux de retrait" value={v.intervalle_retrait_minutes} onChange={(e) => setV({ ...v, intervalle_retrait_minutes: e.target.value })}>
            <option value="15">Toutes les 15 minutes</option>
            <option value="30">Toutes les 30 minutes</option>
            <option value="60">Toutes les heures</option>
          </ListeDeroulante>
          <Champ
            label="Commandes au plus par créneau de 15 min"
            aide="Vide : pas de limite."
            type="number"
            inputMode="numeric"
            min={1}
            max={200}
            value={v.cadence_max_par_creneau}
            onChange={(e) => setV({ ...v, cadence_max_par_creneau: e.target.value })}
          />
          <Champ
            label="Délai pour accepter une commande (minutes)"
            aide="Rappel à mi-délai et 2 minutes avant (notification et son sur l'écran Commandes). Passé ce délai, la commande est refusée automatiquement, le client est prévenu et remboursé s'il a payé en ligne."
            type="number"
            inputMode="numeric"
            min={2}
            max={60}
            value={v.delai_acceptation_minutes}
            onChange={(e) => setV({ ...v, delai_acceptation_minutes: e.target.value })}
          />
        </div>
        <div className="mt-5">
          <Case
            coche={v.acceptation_auto_payees}
            onChange={(c) => setV({ ...v, acceptation_auto_payees: c })}
            aide="Une commande payée en ligne est acceptée dès le paiement : l'heure annoncée au client est calculée avec le temps de préparation. Les autres commandes restent à accepter sur l'écran Commandes. Sans effet sur les commandes transmises à votre caisse."
          >
            Accepter automatiquement les commandes payées
          </Case>
        </div>
      </Carte>
      <BarreEnregistrer
        etat={etat}
        modifie={modifie}
        onClick={() =>
          enregistrer({ ...v, cadence_max_par_creneau: v.cadence_max_par_creneau === "" ? null : v.cadence_max_par_creneau, channel_account_id: v.channel_account_id || null }, () => marquerEnregistre())
        }
      />
    </div>
  );
}

// --- Livraison -----------------------------------------------------------------

type ZoneSaisie = { id: string; nom: string; type: TypeZone; rayon_km: string; valeurs: string; frais: string };
type LivreurSaisie = { id: string; nom: string; telephone: string; accord: boolean; accord_le: string | null };

const LIBELLES_ZONE: Record<TypeZone, string> = { rayon: "Rayon autour du restaurant", quartiers: "Liste de quartiers", codes_postaux: "Codes postaux" };

export function ReglagesLivraisonVue({
  etablissement,
  livraison,
  coordonnees,
  uber,
  stuart,
  caisse,
}: {
  etablissement: { id: string; nom: string; devise: string };
  livraison: ReglagesLivraison;
  coordonnees: boolean;
  uber: { compte: CompteUberAffiche | null; urlWebhook: string };
  stuart: { compte: CompteStuartAffiche | null; urlWebhook: string };
  // Connexion HubRise de l'établissement (mode « Géré par ma caisse »).
  caisse: { connectee: boolean; envoi: boolean };
}) {
  const [zones, setZones] = useState<ZoneSaisie[]>(
    livraison.zones.map((z) => ({ id: z.id, nom: z.nom, type: z.type, rayon_km: z.rayon_km == null ? "" : String(z.rayon_km).replace(".", ","), valeurs: z.valeurs.join(", "), frais: String(z.frais) }))
  );
  const [livreurs, setLivreurs] = useState<LivreurSaisie[]>(livraison.livreurs.map((l: Livreur) => ({ ...l, accord: !!l.accord_le })));
  const [g, setG] = useState({
    minimum: livraison.minimum ? String(livraison.minimum) : "",
    seuil_gratuit: livraison.seuil_gratuit == null ? "" : String(livraison.seuil_gratuit),
    delai_minutes: String(livraison.delai_minutes),
    expedition: livraison.expedition,
    prestataire: livraison.prestataire ?? "",
    frais_mode: livraison.frais_mode,
    uber_creation: livraison.uber_creation,
    uber_avance_minutes: String(livraison.uber_avance_minutes),
    choix_prestataire: livraison.choix_prestataire,
    stuart_colis: livraison.stuart_colis,
  });
  const [ajustement, setAjustement] = useState({
    mode: livraison.uber_ajustement.mode,
    pourcentage: livraison.uber_ajustement.pourcentage ? String(livraison.uber_ajustement.pourcentage).replace(".", ",") : "",
    fixe: livraison.uber_ajustement.fixe ? String(livraison.uber_ajustement.fixe) : "",
  });
  const prestataire: Prestataire | null = g.expedition === "uber_direct" || g.expedition === "stuart" ? g.expedition : null;
  const nomCourt = prestataire ? NOMS_COURTS[prestataire] : "Uber";
  const autre: Prestataire | null = prestataire === "uber_direct" ? "stuart" : prestataire === "stuart" ? "uber_direct" : null;
  const connectes = { uber_direct: !!uber.compte, stuart: !!stuart.compte };
  const lesDeux = connectes.uber_direct && connectes.stuart;
  const tarifUber = !!prestataire && g.frais_mode === "uber";
  const { etat, enregistrer } = useEnregistrer(etablissement.id, "livraison");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees({ g, zones, livreurs, ajustement });
  const devise = etablissement.devise === "EUR" ? "€" : "F CFA";
  const majZone = (i: number, p: Partial<ZoneSaisie>) => setZones(zones.map((z, n) => (n === i ? { ...z, ...p } : z)));
  const majLivreur = (i: number, p: Partial<LivreurSaisie>) => setLivreurs(livreurs.map((l, n) => (n === i ? { ...l, ...p } : l)));

  return (
    <div className="space-y-5">
      {prestataire && (
        <Carte>
          <EnTeteCarte titre="Frais de livraison" description={`Ce que paie le client pour la livraison par ${lesDeux ? "Uber Direct ou Stuart" : NOMS_PRESTATAIRES[prestataire]}.`} />
          <div className="grid gap-2 sm:grid-cols-2">
            <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.frais_mode === "zones" ? "border-encre" : "border-bordure"}`}>
              <input type="radio" name="frais_mode" className="mt-0.5 accent-encre" checked={g.frais_mode === "zones"} onChange={() => setG({ ...g, frais_mode: "zones" })} />
              <span>
                <span className="block text-sm font-medium text-encre">Frais fixes par zone</span>
                <span className="block text-xs text-texte-secondaire">Les zones ci-dessous donnent les frais ; {lesDeux ? "le prestataire" : nomCourt} vous facture sa course à part.</span>
              </span>
            </label>
            <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.frais_mode === "uber" ? "border-encre" : "border-bordure"}`}>
              <input type="radio" name="frais_mode" className="mt-0.5 accent-encre" checked={g.frais_mode === "uber"} onChange={() => setG({ ...g, frais_mode: "uber" })} />
              <span>
                <span className="block text-sm font-medium text-encre">Tarif {lesDeux ? "du prestataire" : nomCourt}</span>
                <span className="block text-xs text-texte-secondaire">Au récapitulatif, l&apos;assistant demande un devis à {lesDeux ? "Uber Direct et/ou Stuart" : nomCourt} pour l&apos;adresse du client et annonce les frais. Adresse non livrable : il propose le retrait.</span>
              </span>
            </label>
          </div>
          {g.frais_mode === "uber" && (
            <div className="mt-4 grid gap-3 sm:grid-cols-3 [&>*]:min-w-0">
              <ListeDeroulante label="Frais affichés au client" value={ajustement.mode} onChange={(e) => setAjustement({ ...ajustement, mode: e.target.value as typeof ajustement.mode })}>
                {(Object.keys(LIBELLES_AJUSTEMENT) as (keyof typeof LIBELLES_AJUSTEMENT)[]).map((m) => (
                  <option key={m} value={m}>
                    {LIBELLES_AJUSTEMENT[m]}
                  </option>
                ))}
              </ListeDeroulante>
              {ajustement.mode !== "identique" && (
                <>
                  <Champ
                    label={ajustement.mode === "marge" ? "Marge (%)" : "Part prise en charge (%)"}
                    inputMode="decimal"
                    placeholder="0"
                    value={ajustement.pourcentage}
                    onChange={(e) => setAjustement({ ...ajustement, pourcentage: e.target.value })}
                  />
                  <Champ
                    label={ajustement.mode === "marge" ? `Montant ajouté (${devise})` : `Montant pris en charge (${devise})`}
                    inputMode="decimal"
                    placeholder="0"
                    value={ajustement.fixe}
                    onChange={(e) => setAjustement({ ...ajustement, fixe: e.target.value })}
                  />
                </>
              )}
              <p className="text-xs text-texte-secondaire sm:col-span-3">
                Exemple pour une course facturée 6,00 {devise} par {lesDeux ? "le prestataire" : nomCourt} :{" "}
                <strong className="font-semibold text-encre">
                  {formaterPrix(
                    fraisClientUber(6, { mode: ajustement.mode, pourcentage: Number(ajustement.pourcentage.replace(",", ".")) || 0, fixe: Number(ajustement.fixe.replace(",", ".")) || 0 }, etablissement.devise === "XOF" ? "XOF" : "EUR"),
                    etablissement.devise === "XOF" ? "XOF" : "EUR"
                  )}
                </strong>{" "}
                payés par le client. « Livraison offerte dès » s&apos;applique toujours.
              </p>
            </div>
          )}
        </Carte>
      )}

      {!tarifUber && (
      <Carte>
        <EnTeteCarte
          titre="Zones de livraison"
          description="Un rayon en kilomètres (le client partage sa position WhatsApp), ou une liste de quartiers ou de codes postaux. La première zone qui correspond donne les frais."
          action={
            <Bouton variante="secondaire" taille="petit" icone={<Plus className="h-4 w-4" aria-hidden="true" />} onClick={() => setZones([...zones, { id: "", nom: `Zone ${zones.length + 1}`, type: "quartiers", rayon_km: "", valeurs: "", frais: "" }])}>
              Ajouter une zone
            </Bouton>
          }
        />
        {zones.some((z) => z.type === "rayon") && !coordonnees && (
          <p className="mb-4 rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
            Pour une zone en rayon, ajoutez la latitude et la longitude de l&apos;adresse de {etablissement.nom} (Paramètres → Profil de l&apos;entreprise → Adresses).
          </p>
        )}
        {zones.length === 0 && <p className="text-sm text-texte-secondaire">Aucune zone : la livraison ne peut pas être proposée.</p>}
        <div className="space-y-3">
          {zones.map((z, i) => (
            <div key={i} className="grid gap-3 rounded-lg border border-bordure p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end [&>*]:min-w-0">
              <Champ label="Nom" value={z.nom} onChange={(e) => majZone(i, { nom: e.target.value })} />
              <ListeDeroulante label="Type" value={z.type} onChange={(e) => majZone(i, { type: e.target.value as TypeZone })}>
                {(Object.keys(LIBELLES_ZONE) as TypeZone[]).map((t) => (
                  <option key={t} value={t}>
                    {LIBELLES_ZONE[t]}
                  </option>
                ))}
              </ListeDeroulante>
              <Champ label={`Frais (${devise})`} inputMode="decimal" value={z.frais} placeholder="0 = gratuit" onChange={(e) => majZone(i, { frais: e.target.value })} />
              <Bouton variante="discret" className="!px-2" aria-label={`Supprimer la zone ${z.nom}`} onClick={() => setZones(zones.filter((_, n) => n !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Bouton>
              <div className="sm:col-span-4">
                {z.type === "rayon" ? (
                  <Champ label="Rayon (km)" inputMode="decimal" value={z.rayon_km} placeholder="3" onChange={(e) => majZone(i, { rayon_km: e.target.value })} />
                ) : (
                  <Champ
                    label={z.type === "quartiers" ? "Quartiers (séparés par des virgules)" : "Codes postaux (séparés par des virgules)"}
                    value={z.valeurs}
                    placeholder={z.type === "quartiers" ? "Plateau, Médina, Fann" : "75011, 75012"}
                    onChange={(e) => majZone(i, { valeurs: e.target.value })}
                  />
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
      )}

      <Carte>
        <EnTeteCarte titre="Conditions" />
        <div className="grid gap-4 sm:grid-cols-3 [&>*]:min-w-0">
          <Champ label={`Minimum de commande (${devise})`} inputMode="decimal" value={g.minimum} placeholder="Aucun" onChange={(e) => setG({ ...g, minimum: e.target.value })} />
          <Champ label={`Livraison offerte dès (${devise})`} inputMode="decimal" value={g.seuil_gratuit} placeholder="Jamais" onChange={(e) => setG({ ...g, seuil_gratuit: e.target.value })} />
          <Champ label="Durée de livraison (minutes)" type="number" inputMode="numeric" min={0} max={240} value={g.delai_minutes} onChange={(e) => setG({ ...g, delai_minutes: e.target.value })} />
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Expédition des courses" />
        <div className="grid gap-2 sm:grid-cols-3">
          {(caisse.connectee || g.expedition === "caisse") && (
            <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.expedition === "caisse" ? "border-encre" : "border-bordure"}`}>
              <input type="radio" name="expedition" className="mt-0.5 accent-encre" checked={g.expedition === "caisse"} onChange={() => setG({ ...g, expedition: "caisse" })} />
              <span>
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-encre">
                  Géré par ma caisse / HubRise
                  {caisse.connectee && <Pastille ton="succes">Recommandé</Pastille>}
                </span>
                <span className="block text-xs text-texte-secondaire">Votre caisse organise la livraison. AkilAI ne commande aucune course et suit les statuts envoyés par HubRise.</span>
              </span>
            </label>
          )}
          <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.expedition === "livreurs" ? "border-encre" : "border-bordure"}`}>
            <input type="radio" name="expedition" className="mt-0.5 accent-encre" checked={g.expedition === "livreurs"} onChange={() => setG({ ...g, expedition: "livreurs" })} />
            <span>
              <span className="block text-sm font-medium text-encre">Vos livreurs</span>
              <span className="block text-xs text-texte-secondaire">Livreurs du restaurant ou indépendants : chaque course leur est envoyée sur WhatsApp quand la commande est prête.</span>
            </span>
          </label>
          <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.expedition === "prestataire" ? "border-encre" : "border-bordure"}`}>
            <input type="radio" name="expedition" className="mt-0.5 accent-encre" checked={g.expedition === "prestataire"} onChange={() => setG({ ...g, expedition: "prestataire" })} />
            <span>
              <span className="block text-sm font-medium text-encre">Un prestataire de livraison</span>
              <span className="block text-xs text-texte-secondaire">Coursier ou service de livraison commandé par vous : l&apos;écran Commandes affiche les informations de la course à copier.</span>
            </span>
          </label>
          <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.expedition === "uber_direct" ? "border-encre" : "border-bordure"}`}>
            <input type="radio" name="expedition" className="mt-0.5 accent-encre" checked={g.expedition === "uber_direct"} onChange={() => setG({ ...g, expedition: "uber_direct" })} />
            <span>
              <span className="block text-sm font-medium text-encre">Uber Direct</span>
              <span className="block text-xs text-texte-secondaire">La course est commandée automatiquement sur votre compte Uber Direct ; le client reçoit le lien de suivi.</span>
            </span>
          </label>
          <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.expedition === "stuart" ? "border-encre" : "border-bordure"}`}>
            <input type="radio" name="expedition" className="mt-0.5 accent-encre" checked={g.expedition === "stuart"} onChange={() => setG({ ...g, expedition: "stuart" })} />
            <span>
              <span className="block text-sm font-medium text-encre">Stuart</span>
              <span className="block text-xs text-texte-secondaire">La course est commandée automatiquement sur votre compte Stuart ; le client reçoit le lien de suivi.</span>
            </span>
          </label>
        </div>
        {prestataire ? (
          <div className="mt-4 space-y-3">
            {!connectes[prestataire] && (
              <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
                Connectez le compte {NOMS_PRESTATAIRES[prestataire]} de {etablissement.nom} ci-dessous avant d&apos;enregistrer.
              </p>
            )}
            {caisse.connectee && (
              <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
                Votre caisse est reliée à HubRise : vérifiez qu&apos;elle ne commande pas aussi un livreur (la commande envoyée à la caisse indique que la course est déjà commandée par AkilAI), sinon deux courses pourraient partir. Le mode « Géré par ma caisse / HubRise » évite ce risque.
              </p>
            )}
            {lesDeux && (
              <section aria-labelledby="choix-prestataire" className="space-y-2 rounded-lg border border-bordure p-3">
                <h3 id="choix-prestataire" className="text-sm font-semibold text-encre">
                  Uber Direct et Stuart sont connectés : quel prestataire choisir ?
                </h3>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      { cle: "uber_direct", choix: "priorite", titre: "Uber Direct en priorité", texte: "Stuart seulement si Uber ne livre pas ou ne trouve pas de livreur." },
                      { cle: "stuart", choix: "priorite", titre: "Stuart en priorité", texte: "Uber Direct seulement si Stuart ne livre pas ou ne trouve pas de livreur." },
                      { cle: g.expedition, choix: "moins_cher", titre: "Le moins cher", texte: "Devis demandés aux deux au récapitulatif ; le moins cher est retenu pour la commande." },
                    ] as const
                  ).map((o) => {
                    const actif = g.choix_prestataire === o.choix && (o.choix === "moins_cher" || g.expedition === o.cle);
                    return (
                      <label key={o.titre} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${actif ? "border-encre" : "border-bordure"}`}>
                        <input type="radio" name="choix_prestataire" className="mt-0.5 accent-encre" checked={actif} onChange={() => setG({ ...g, choix_prestataire: o.choix, expedition: o.cle })} />
                        <span>
                          <span className="block text-sm font-medium text-encre">{o.titre}</span>
                          <span className="block text-xs text-texte-secondaire">{o.texte}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-xs text-texte-secondaire">
                  Si le prestataire retenu refuse la course ou ne trouve pas de livreur, AkilAI la commande chez l&apos;autre et vous prévient. Le client n&apos;est pas refacturé : l&apos;écart éventuel est à votre charge (affiché sur la commande).
                </p>
              </section>
            )}
            {g.expedition === "stuart" || stuart.compte ? (
              <div className="max-w-sm">
                <ListeDeroulante label="Taille du colis (Stuart)" value={g.stuart_colis} onChange={(e) => setG({ ...g, stuart_colis: e.target.value as typeof g.stuart_colis })}>
                  {TAILLES_COLIS.map((t) => (
                    <option key={t} value={t}>
                      {LIBELLES_TAILLES[t]}
                    </option>
                  ))}
                </ListeDeroulante>
              </div>
            ) : null}
            <div className="grid gap-2 sm:grid-cols-2">
              <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.uber_creation === "prete" ? "border-encre" : "border-bordure"}`}>
                <input type="radio" name="uber_creation" className="mt-0.5 accent-encre" checked={g.uber_creation === "prete"} onChange={() => setG({ ...g, uber_creation: "prete" })} />
                <span>
                  <span className="block text-sm font-medium text-encre">Quand la commande est prête</span>
                  <span className="block text-xs text-texte-secondaire">La course est commandée au passage à « Prête ».</span>
                </span>
              </label>
              <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${g.uber_creation === "avance" ? "border-encre" : "border-bordure"}`}>
                <input type="radio" name="uber_creation" className="mt-0.5 accent-encre" checked={g.uber_creation === "avance"} onChange={() => setG({ ...g, uber_creation: "avance" })} />
                <span>
                  <span className="block text-sm font-medium text-encre">En avance, pour que le livreur arrive à temps</span>
                  <span className="block text-xs text-texte-secondaire">Avant l&apos;heure de fin de préparation estimée à l&apos;acceptation (heure de retrait transmise au prestataire).</span>
                </span>
              </label>
            </div>
            {g.uber_creation === "avance" && (
              <div className="max-w-xs">
                <ListeDeroulante label="Commander la course" value={g.uber_avance_minutes} onChange={(e) => setG({ ...g, uber_avance_minutes: e.target.value })}>
                  {AVANCES_MINUTES.map((m) => (
                    <option key={m} value={m}>
                      {m} minutes avant
                    </option>
                  ))}
                </ListeDeroulante>
              </div>
            )}
            <p className="text-sm text-texte-secondaire">
              Le livreur {lesDeux ? "" : `${nomCourt} `}n&apos;encaisse rien : le paiement « à la livraison » n&apos;est pas proposé au client. En cas d&apos;échec (aucun livreur, erreur), vous êtes prévenu
              {autre && connectes[autre] ? `, la course est commandée chez ${NOMS_PRESTATAIRES[autre]}` : ""} et, si rien n&apos;aboutit, la commande passe en livraison manuelle.
            </p>
          </div>
        ) : g.expedition === "caisse" ? (
          <div className="mt-4 space-y-3">
            {uber.compte && <p className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{messageDoubleCourse("Uber Direct")}</p>}
            {stuart.compte && <p className="rounded-lg bg-erreur-pastel p-3 text-sm text-erreur-pastel-texte">{messageDoubleCourse("Stuart")}</p>}
            {(!caisse.connectee || !caisse.envoi) && (
              <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
                {MESSAGE_CAISSE_NON_CONNECTEE}{" "}
                <a href={`/dashboard/restaurant/reglages?vue=connexions&e=${etablissement.id}`} className="font-medium underline">
                  Ouvrir Connexions
                </a>
              </p>
            )}
            <ul className="list-disc space-y-1 pl-5 text-sm text-texte-secondaire">
              <li>Aucune course n&apos;est commandée par AkilAI : ni Uber Direct, ni Stuart, ni vos livreurs sur WhatsApp.</li>
              <li>La commande envoyée à HubRise contient l&apos;adresse du client, les frais de livraison de vos zones (ci-dessus) et ses instructions.</li>
              <li>Les statuts de livraison remontés par HubRise (livreur en route, livrée) mettent la commande à jour et le client est prévenu, avec le lien de suivi quand la caisse le fournit.</li>
            </ul>
          </div>
        ) : g.expedition === "prestataire" ? (
          <div className="mt-4 max-w-sm">
            <Champ label="Nom du prestataire" value={g.prestataire} placeholder="Uber Direct" onChange={(e) => setG({ ...g, prestataire: e.target.value })} />
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-texte-secondaire">
              La course (adresse, lien Google Maps, téléphone du client, montant à encaisser) part du numéro d&apos;AkilAI, avec un modèle approuvé par Meta. Cochez l&apos;accord seulement si le livreur a accepté de recevoir ces messages.
            </p>
            {livreurs.map((l, i) => (
              <div key={i} className="grid gap-3 rounded-lg border border-bordure p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end [&>*]:min-w-0">
                <Champ label="Nom" value={l.nom} onChange={(e) => majLivreur(i, { nom: e.target.value })} />
                <Champ label="Numéro WhatsApp" inputMode="tel" placeholder="+221 77 000 00 00" value={l.telephone} onChange={(e) => majLivreur(i, { telephone: e.target.value })} />
                <Bouton variante="discret" className="!px-2" aria-label={`Retirer ${l.nom || "ce livreur"}`} onClick={() => setLivreurs(livreurs.filter((_, n) => n !== i))}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Bouton>
                <label className="flex items-center gap-2 text-sm text-encre sm:col-span-3">
                  <input type="checkbox" className="h-4 w-4 accent-encre" checked={l.accord} onChange={(e) => majLivreur(i, { accord: e.target.checked, accord_le: e.target.checked ? l.accord_le : null })} />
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
      <BarreEnregistrer
        etat={etat}
        modifie={modifie}
        onClick={() =>
          enregistrer({
            ...g,
            frais_mode: prestataire ? g.frais_mode : "zones",
            uber_ajustement: ajustement,
            zones: zones.map((z) => ({ ...(z.id ? { id: z.id } : {}), nom: z.nom, type: z.type, rayon_km: z.rayon_km, valeurs: z.valeurs, frais: z.frais || "0" })),
            livreurs: livreurs.map((l) => ({ ...(l.id ? { id: l.id } : {}), nom: l.nom, telephone: l.telephone, accord: l.accord, accord_le: l.accord ? l.accord_le : null })),
          }, () => marquerEnregistre())
        }
      />
      {(g.expedition === "uber_direct" || uber.compte) && <ConnexionUberDirect etablissementId={etablissement.id} compte={uber.compte} urlWebhook={uber.urlWebhook} />}
      {(g.expedition === "stuart" || stuart.compte) && <ConnexionStuart etablissementId={etablissement.id} compte={stuart.compte} urlWebhook={stuart.urlWebhook} />}
    </div>
  );
}

// --- Paiement ------------------------------------------------------------------

export function ReglagesPaiementVue({
  etablissement,
  paiement,
  modes,
  compte,
  urlsNotification,
}: {
  etablissement: { id: string; devise: "XOF" | "EUR" };
  paiement: ReglagesPaiement;
  modes: ModeCommande[];
  compte: CompteAffiche | null;
  urlsNotification: Record<Fournisseur, string>;
}) {
  const [v, setV] = useState({ ...paiement, lien_texte: paiement.lien_texte ?? "" });
  const { etat, enregistrer } = useEnregistrer(etablissement.id, "paiement");
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees(v);
  const modesAffiches = modes.length ? modes : MODES.map((m) => m.code);
  const france = paiementFrance(etablissement.devise);
  // Livraison retirée pour le client (France sans paiement en ligne ni
  // paiement à la livraison), d'après les réglages affichés.
  const sansLivraison = livraisonSansPaiement({
    modes,
    paiement: { ...v, lien_texte: v.lien_texte || null, en_ligne: compte ? v.en_ligne : { sur_place: "non", a_emporter: "non", livraison: "non" } },
    paiement_connecte: compte ? (compte.fournisseur as Fournisseur) : null,
    livraison: REGLAGES_DEFAUT.livraison,
  });
  return (
    <div className="space-y-5">
      <Carte>
        <EnTeteCarte
          titre="Moyens de paiement"
          description={
            france
              ? "Établissement en France : la livraison se paie en ligne avant l'envoi de la commande. Pour le retrait et le sur place, choisissez le paiement en ligne et/ou le paiement sur place."
              : "L'assistant les propose au client selon le mode de commande. Ces paiements se font chez vous : vous marquez la commande « Payée » dans l'écran Commandes."
          }
        />
        {sansLivraison && <p className="mb-3 rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">{MESSAGE_LIVRAISON_SANS_PAIEMENT}</p>}
        <div className="grid gap-2">
          <Case coche={v.sur_place} onChange={(c) => setV({ ...v, sur_place: c })} aide="Au comptoir ou à table (sur place et à emporter).">
            Sur place
          </Case>
          <Case
            coche={v.a_la_livraison}
            onChange={(c) => setV({ ...v, a_la_livraison: c, exception_livraison: c ? v.exception_livraison : false })}
            aide={france ? "Non proposé par défaut en France." : "Espèces, Wave ou Orange Money remis au livreur : le montant à encaisser lui est indiqué."}
          >
            À la livraison
          </Case>
          {france && v.a_la_livraison && v.exception_livraison && (
            <p className="rounded-lg bg-bleu-pale p-3 text-sm text-encre">
              Exception temporaire (établissement de démonstration) : le paiement à la livraison reste proposé tant qu&apos;aucun paiement en ligne n&apos;est connecté. Elle sera retirée automatiquement à la connexion de votre compte de paiement.
            </p>
          )}
          {france && v.a_la_livraison && !v.exception_livraison && <p className="rounded-lg bg-attention-pastel p-3 text-sm text-attention-pastel-texte">{AVERTISSEMENT_LIVRAISON_FRANCE}</p>}
          <Case coche={v.lien_actif} onChange={(c) => setV({ ...v, lien_actif: c })} aide="Lien de paiement ou numéro Wave, Orange Money… donné au client avec le récapitulatif ; vous confirmez à la main.">
            Lien ou numéro de paiement du restaurant
          </Case>
          {v.lien_actif && (
            <Champ label="Texte donné au client" value={v.lien_texte} maxLength={200} placeholder="Wave au 77 000 00 00 (nom : Chez Awa)" onChange={(e) => setV({ ...v, lien_texte: e.target.value })} />
          )}
        </div>
      </Carte>

      <ConnexionPaiement etablissementId={etablissement.id} devise={etablissement.devise} compte={compte} urlsNotification={urlsNotification} />

      {compte && (
        <Carte>
          <EnTeteCarte titre="Paiement en ligne selon le mode" description="Le lien est envoyé par l'assistant juste après la confirmation de la commande, au montant exact." />
          <div className="space-y-4">
            {modesAffiches.map((m) => (
              <fieldset key={m} className="rounded-lg border border-bordure p-3">
                <legend className="px-1 text-sm font-medium text-encre">{MODES.find((x) => x.code === m)?.libelle}</legend>
                <div className="mt-1 grid gap-2">
                  {CHOIX_EN_LIGNE.map((c) => (
                    <label key={c.code} className="flex cursor-pointer items-start gap-3 rounded-md p-1.5 hover:bg-brume">
                      <input
                        type="radio"
                        name={`en-ligne-${m}`}
                        className="mt-0.5 h-4 w-4 accent-encre"
                        checked={v.en_ligne[m] === c.code}
                        onChange={() => setV({ ...v, en_ligne: { ...v.en_ligne, [m]: c.code } })}
                      />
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
              <ListeDeroulante
                label="Relance si le lien n'est pas payé"
                aide="Un seul message, avec le bouton « Payer », après la validation de la commande."
                value={String(v.rappel_minutes)}
                onChange={(e) => setV({ ...v, rappel_minutes: Number(e.target.value) })}
              >
                {DELAIS_RAPPEL_PAIEMENT.map((d) => (
                  <option key={d} value={d} disabled={d >= v.delai_lien_minutes}>
                    {d < 60 ? `${d} minutes après` : "1 heure après"}
                  </option>
                ))}
              </ListeDeroulante>
              <ListeDeroulante
                label="Validité du lien"
                aide="La commande n'arrive en cuisine qu'une fois payée : à l'expiration du lien, elle est annulée et le client prévenu."
                value={String(v.delai_lien_minutes)}
                onChange={(e) => setV({ ...v, delai_lien_minutes: Number(e.target.value) })}
              >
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
              Commande payée en ligne : elle n&apos;arrive en cuisine (et à votre caisse) qu&apos;une fois le paiement confirmé. Refusée ou annulée après paiement : remboursement automatique (Stripe, Flutterwave) ; en cas d&apos;échec, la carte affiche « À rembourser » avec un lien vers votre tableau de bord.
            </p>
          </div>
        </Carte>
      )}
      <BarreEnregistrer etat={etat} modifie={modifie} onClick={() => enregistrer({ ...v, en_ligne: compte ? v.en_ligne : { sur_place: "non", a_emporter: "non", livraison: "non" } }, () => marquerEnregistre())} />
    </div>
  );
}
