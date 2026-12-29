"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, Carte, Champ, EnTeteCarte, ListeDeroulante, notifier, Pastille, useAction, useModificationsNonEnregistrees } from "@/components/ui";
import { MODES } from "@/lib/restaurant/commandes-commun";
import { LIBELLES_MODES_VENTES, LIMITES_EXPERIENCE, LONGUEUR_ACCUEIL, TEXTE_ACCUEIL_DEFAUT, ABSENCE_ACCUEIL_JOURS, MODES_EXPERIENCE, MODES_VENTES, type ModeVentes, type ReglagesExperience, type TypeMontant } from "@/lib/restaurant/experience-commun";
import { CLASSES_CHAMP } from "@/components/ui/Champ";
import { LIBELLES_MESSAGES_SUIVI, LONGUEUR_MAX_MESSAGE_SUIVI, messageSuiviParDefaut, TYPES_MESSAGES_SUIVI, VARIABLES_PROPOSEES, type CleMessagePerso, type MessagesSuiviPerso } from "@/lib/restaurant/suivi-messages-commun";
import { BarreEnregistrer, Case, useEnregistrer } from "./ReglagesCommandes";
import { DELAIS_VALIDATION, LIBELLES_GESTE, LIBELLES_PROBLEME, LIMITES_RECLAMATION, MODES_RECLAMATION, TYPES_PROBLEME, type GesteReglage, type ModeReclamation, type ReglagesReclamations, type TypeGeste, type TypeProbleme } from "@/lib/restaurant/reclamations-commun";

// Restaurant → Réglages → Expérience (R1-d) : ton de l'assistant, frais de
// service, offres, menu WhatsApp et suggestions de départ du numéro.

type Saisie = { type: TypeMontant; valeur: string };
const versSaisie = (v: { type: TypeMontant; valeur: number } | null): Saisie => ({ type: v?.type ?? "montant", valeur: v ? String(v.valeur) : "" });

export type FlowAffiche = { statut: "non_configure" | "en_cours" | "actif" | "erreur"; erreur: string | null; detail?: string[]; version?: number | null; publie_le: string | null; suggestions: string[]; suggestions_appliquees_le: string | null; suggestions_erreur: string | null; accueilAPublier?: boolean } | null;

function ChoixMontant({ label, valeur, devise, onChange, aide }: { label: string; valeur: Saisie; devise: "XOF" | "EUR"; onChange: (v: Saisie) => void; aide?: string }) {
  return (
    <div className="grid grid-cols-[1fr_8rem] gap-2">
      <Champ label={label} aide={aide} inputMode="decimal" value={valeur.valeur} placeholder="0" onChange={(e) => onChange({ ...valeur, valeur: e.target.value })} />
      <ListeDeroulante label="Unité" value={valeur.type} onChange={(e) => onChange({ ...valeur, type: e.target.value as TypeMontant })}>
        <option value="montant">{devise === "XOF" ? "FCFA" : "€"}</option>
        <option value="pourcentage">%</option>
      </ListeDeroulante>
    </div>
  );
}

export function ReglagesExperienceVue({
  etablissement,
  experience,
  modes,
  produits,
  sourceVente,
  numero,
  flow,
  metaDisponible,
}: {
  etablissement: { id: string; devise: "XOF" | "EUR" };
  experience: ReglagesExperience;
  modes: string[];
  produits: { id: string; nom: string }[];
  sourceVente: "suggestions" | "generale" | "auto" | "aucune";
  numero: string | null;
  flow: FlowAffiche;
  metaDisponible: boolean;
}) {
  const { etat, enregistrer } = useEnregistrer(etablissement.id, "experience");
  const [ton, setTon] = useState(experience.ton);
  const [frais, setFrais] = useState(Object.fromEntries(MODES_EXPERIENCE.map((m) => [m, versSaisie(experience.frais_service[m])])) as Record<string, Saisie>);
  const b = experience.offres.bienvenue;
  const [bienvenue, setBienvenue] = useState({ actif: b.actif, montant: { type: b.type, valeur: String(b.valeur) } as Saisie, minimum: b.minimum ? String(b.minimum) : "" });
  const po = experience.offres.produit_offert;
  const [offert, setOffert] = useState({ actif: po.actif, seuil: po.seuil ? String(po.seuil) : "", produit_id: po.produit_id ?? "" });
  const [codes, setCodes] = useState(experience.offres.codes.map((c) => ({ code: c.code, montant: { type: c.type, valeur: String(c.valeur) } as Saisie, minimum: c.minimum ? String(c.minimum) : "", actif: c.actif, usage_unique: !!c.usage_unique, expire_le: c.expire_le ?? null, relance: !!c.relance })));
  const [messages, setMessages] = useState<MessagesSuiviPerso>(experience.messages ?? {});
  const [reclamations, setReclamations] = useState<SaisieReclamations>(versSaisieReclamations(experience.reclamations));
  const [ventes, setVentes] = useState({ mode: experience.ventes?.mode ?? "apres", suggestion_generale: experience.ventes?.suggestion_generale ?? "" });
  const [accueil, setAccueil] = useState({ actif: experience.accueil?.actif === true, texte: experience.accueil?.texte ?? "" });
  const { modifie, marquerEnregistre } = useModificationsNonEnregistrees({ ton, frais, bienvenue, offert, codes, messages, reclamations, ventes, accueil });
  const modesAffiches = MODES_EXPERIENCE.filter((m) => modes.includes(m));
  const nombre = (s: string) => (s.trim() === "" ? "" : Number(s.replace(",", ".")));

  function valeurs() {
    return {
      ton,
      frais_service: Object.fromEntries(MODES_EXPERIENCE.map((m) => [m, { type: frais[m].type, valeur: nombre(frais[m].valeur) }])),
      offres: {
        bienvenue: { actif: bienvenue.actif, type: bienvenue.montant.type, valeur: nombre(bienvenue.montant.valeur), minimum: nombre(bienvenue.minimum) },
        produit_offert: { actif: offert.actif, seuil: nombre(offert.seuil), produit_id: offert.produit_id || null },
        codes: codes.map((c) => ({ code: c.code, type: c.montant.type, valeur: nombre(c.montant.valeur), minimum: nombre(c.minimum), actif: c.actif, usage_unique: c.usage_unique, expire_le: c.expire_le, relance: c.relance })),
      },
      messages,
      reclamations: depuisSaisieReclamations(reclamations, nombre),
      ventes: { mode: ventes.mode, suggestion_generale: ventes.suggestion_generale || null },
      accueil: { actif: accueil.actif, texte: accueil.texte.trim() || null },
    };
  }

  return (
    <div className="space-y-5">
      <Carte>
        <EnTeteCarte titre="Ton de l'assistant" description="Comment l'assistant s'adresse à vos clients sur WhatsApp, du premier message au récapitulatif." />
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ["tutoiement", "Tutoiement chaleureux", "« Tu confirmes ta commande ? »"],
              ["vouvoiement", "Vouvoiement", "« Vous confirmez votre commande ? »"],
            ] as const
          ).map(([code, libelle, exemple]) => (
            <label key={code} className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3 hover:border-bordure-forte">
              <input type="radio" name="ton" className="mt-0.5 h-4 w-4 accent-encre" checked={ton === code} onChange={() => setTon(code)} />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-encre">{libelle}</span>
                <span className="block text-xs text-texte-secondaire">{exemple}</span>
              </span>
            </label>
          ))}
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte
          titre="Message d'accueil"
          description={`Envoyé seulement au premier message d'un client ou après ${ABSENCE_ACCUEIL_JOURS} jours sans échange, jamais à chaque commande. Placé avant la première réponse de l'assistant.`}
        />
        <div className="space-y-3">
          <Case coche={accueil.actif} onChange={(v) => setAccueil({ ...accueil, actif: v })}>Envoyer un message d&apos;accueil</Case>
          {accueil.actif && (
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-encre">Texte</span>
              <textarea
                className={`${CLASSES_CHAMP} min-h-24`}
                maxLength={LONGUEUR_ACCUEIL}
                value={accueil.texte}
                placeholder={ton === "tutoiement" ? TEXTE_ACCUEIL_DEFAUT.tu : TEXTE_ACCUEIL_DEFAUT.vous}
                onChange={(e) => setAccueil({ ...accueil, texte: e.target.value })}
              />
              <span className="mt-1 block text-xs text-texte-secondaire">
                Vide = texte par défaut ci-dessus. Variables : {"{prenom}"} (prénom du client, retiré s&apos;il est inconnu), {"{nom}"} (nom de votre enseigne). {accueil.texte.length}/{LONGUEUR_ACCUEIL}
              </span>
            </label>
          )}
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Frais de service" description="Facultatifs, par mode de commande. Affichés sur une ligne à part dans le récapitulatif et transmis à votre caisse." />
        {modesAffiches.length === 0 ? (
          <p className="text-sm text-texte-secondaire">Choisissez d&apos;abord les modes de commande (onglet Commandes).</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {modesAffiches.map((m) => (
              <ChoixMontant key={m} label={MODES.find((x) => x.code === m)?.libelle ?? m} valeur={frais[m]} devise={etablissement.devise} onChange={(v) => setFrais({ ...frais, [m]: v })} aide="Vide = aucun frais" />
            ))}
          </div>
        )}
      </Carte>

      <Carte>
        <EnTeteCarte titre="Offres" description="Calculées par AkilAI et affichées dans le récapitulatif. La meilleure remise s'applique (bienvenue ou code promo, pas les deux). Envoyées à votre caisse sous forme de remise." />
        <div className="space-y-4">
          <div className="space-y-3">
            <Case coche={bienvenue.actif} onChange={(c) => setBienvenue({ ...bienvenue, actif: c })} aide="Sur la première commande d'un client avec ce numéro.">
              Remise de bienvenue
            </Case>
            {bienvenue.actif && (
              <div className="grid gap-3 pl-0 sm:grid-cols-2 sm:pl-7">
                <ChoixMontant label="Remise" valeur={bienvenue.montant} devise={etablissement.devise} onChange={(v) => setBienvenue({ ...bienvenue, montant: v })} />
                <Champ label="À partir de (sous-total)" inputMode="decimal" value={bienvenue.minimum} placeholder="0" onChange={(e) => setBienvenue({ ...bienvenue, minimum: e.target.value })} />
              </div>
            )}
          </div>
          <div className="space-y-3">
            <Case coche={offert.actif} onChange={(c) => setOffert({ ...offert, actif: c })} aide="Ajouté gratuitement au panier quand le sous-total atteint le montant choisi.">
              Produit offert dès un montant
            </Case>
            {offert.actif && (
              <div className="grid gap-3 sm:grid-cols-2 sm:pl-7">
                <ListeDeroulante label="Plat offert" value={offert.produit_id} onChange={(e) => setOffert({ ...offert, produit_id: e.target.value })}>
                  <option value="">Choisir…</option>
                  {produits.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nom}
                    </option>
                  ))}
                </ListeDeroulante>
                <Champ label="Dès (sous-total)" inputMode="decimal" value={offert.seuil} onChange={(e) => setOffert({ ...offert, seuil: e.target.value })} />
              </div>
            )}
          </div>
          <fieldset className="space-y-3 rounded-lg border border-bordure p-3">
            <legend className="px-1 text-sm font-medium text-encre">Codes promo</legend>
            {codes.length === 0 && <p className="text-xs text-texte-secondaire">Aucun code. Le client écrit le code dans la conversation ; l&apos;assistant le vérifie auprès du serveur.</p>}
            {codes.map((c, i) => (
              <div key={i} className="grid gap-2 rounded-md bg-brume p-2 sm:grid-cols-[1fr_1fr_9rem_8rem_auto] sm:items-end">
                <Champ label="Code" value={c.code} maxLength={LIMITES_EXPERIENCE.longueurCode} onChange={(e) => setCodes(codes.map((x, j) => (j === i ? { ...x, code: e.target.value.toUpperCase() } : x)))} />
                <Champ label="Remise" inputMode="decimal" value={c.montant.valeur} onChange={(e) => setCodes(codes.map((x, j) => (j === i ? { ...x, montant: { ...x.montant, valeur: e.target.value } } : x)))} />
                <ListeDeroulante label="Unité" value={c.montant.type} onChange={(e) => setCodes(codes.map((x, j) => (j === i ? { ...x, montant: { ...x.montant, type: e.target.value as TypeMontant } } : x)))}>
                  <option value="montant">{etablissement.devise === "XOF" ? "FCFA" : "€"}</option>
                  <option value="pourcentage">%</option>
                </ListeDeroulante>
                <Champ label="Dès" inputMode="decimal" value={c.minimum} placeholder="0" onChange={(e) => setCodes(codes.map((x, j) => (j === i ? { ...x, minimum: e.target.value } : x)))} />
                <div className="flex items-center gap-2 pb-1">
                  <label className="flex items-center gap-1.5 text-sm text-encre">
                    <input type="checkbox" className="h-4 w-4 accent-encre" checked={c.actif} onChange={(e) => setCodes(codes.map((x, j) => (j === i ? { ...x, actif: e.target.checked } : x)))} />
                    Actif
                  </label>
                  <Bouton variante="discret" aria-label={`Supprimer le code ${c.code}`} onClick={() => setCodes(codes.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Bouton>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 sm:col-span-5">
                  <label className="flex items-center gap-1.5 text-sm text-encre">
                    <input type="checkbox" className="h-4 w-4 accent-encre" checked={c.usage_unique} onChange={(e) => setCodes(codes.map((x, j) => (j === i ? { ...x, usage_unique: e.target.checked } : x)))} />
                    Une fois par client
                  </label>
                  <label className="flex items-center gap-1.5 text-sm text-encre">
                    Jusqu&apos;au
                    <input
                      type="date"
                      className="rounded-md border border-bordure bg-carte px-2 py-1 text-sm"
                      value={c.expire_le ? c.expire_le.slice(0, 10) : ""}
                      onChange={(e) => setCodes(codes.map((x, j) => (j === i ? { ...x, expire_le: e.target.value ? `${e.target.value}T23:59:59.000Z` : null } : x)))}
                    />
                  </label>
                  {c.relance && <span className="text-xs text-texte-secondaire">Code créé pour une relance</span>}
                </div>
              </div>
            ))}
            {codes.length < LIMITES_EXPERIENCE.codes && (
              <Bouton variante="secondaire" onClick={() => setCodes([...codes, { code: "", montant: { type: "pourcentage", valeur: "10" }, minimum: "", actif: true, usage_unique: false, expire_le: null, relance: false }])}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Ajouter un code
              </Bouton>
            )}
          </fieldset>
        </div>
      </Carte>

      <Carte>
        <EnTeteCarte titre="Ventes additionnelles" description="Où l'assistant propose un petit extra à vos clients. Une seule proposition par commande après le récapitulatif ; jamais de relance après la validation." />
        <div className="grid gap-2 sm:grid-cols-2">
          {MODES_VENTES.map((m) => (
            <label key={m} className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3 hover:border-bordure-forte">
              <input type="radio" name="ventes" className="mt-0.5 h-4 w-4 accent-encre" checked={ventes.mode === m} onChange={() => setVentes({ ...ventes, mode: m as ModeVentes })} />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-encre">
                  {LIBELLES_MODES_VENTES[m].titre}
                  {m === "apres" && <span className="ml-1 text-xs font-normal text-texte-secondaire">(par défaut)</span>}
                </span>
                <span className="block text-xs text-texte-secondaire">{LIBELLES_MODES_VENTES[m].detail}</span>
              </span>
            </label>
          ))}
        </div>
        {(ventes.mode === "menu" || ventes.mode === "les_deux") && (
          <p className="mt-3 text-xs text-texte-secondaire">Les plats proposés dans « Un petit extra ? » sont les suggestions de chaque plat (Restaurant → Menu → fiche du plat → Suggestions), avec leur prix. Le menu WhatsApp (Flow) doit être actif.</p>
        )}
        {(ventes.mode === "apres" || ventes.mode === "les_deux") && (
          <div className="mt-3 max-w-md">
            <ListeDeroulante
              label="Suggestion générale (après le récapitulatif)"
              aide="Proposée si les plats du panier n'ont pas de suggestion. Sinon : formule moins chère, livraison offerte, boisson ou dessert."
              value={ventes.suggestion_generale}
              onChange={(e) => setVentes({ ...ventes, suggestion_generale: e.target.value })}
            >
              <option value="">Aucune (choix automatique)</option>
              {produits.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nom}
                </option>
              ))}
            </ListeDeroulante>
            {!ventes.suggestion_generale && sourceVente === "auto" && (
              <p className="mt-2 rounded-lg bg-attention-pastel px-3 py-2 text-xs text-attention-pastel-texte">
                Aucune suggestion n&apos;est réglée sur vos plats : l&apos;assistant proposera automatiquement une boisson (s&apos;il n&apos;y en a pas dans le panier), sinon un dessert de votre menu, reconnus d&apos;après leur nom ou leur catégorie.
              </p>
            )}
            {!ventes.suggestion_generale && sourceVente === "aucune" && (
              <p className="mt-2 rounded-lg bg-erreur-pastel px-3 py-2 text-xs text-erreur-pastel-texte">
                Vente additionnelle inactive : aucune suggestion n&apos;est réglée et aucune boisson ni aucun dessert n&apos;a été reconnu dans votre menu. Choisissez une suggestion générale ci-dessus ou ajoutez des suggestions sur vos plats.
              </p>
            )}
          </div>
        )}
      </Carte>

      <MessagesSuivi ton={ton} modes={modes} messages={messages} onChange={setMessages} />

      <Reclamations valeur={reclamations} onChange={setReclamations} devise={etablissement.devise} livraison={modes.includes("livraison")} />

      <BarreEnregistrer etat={etat} modifie={modifie} onClick={() => enregistrer(valeurs(), () => marquerEnregistre())} />

      <MenuWhatsApp etablissementId={etablissement.id} numero={numero} flow={flow} metaDisponible={metaDisponible} />
    </div>
  );
}

// Messages de suivi envoyés au client, à la première personne. Vide = texte
// par défaut (affiché en gris, au ton choisi, adapté au mode de la commande).
function MessagesSuivi({ ton, modes, messages, onChange }: { ton: "tutoiement" | "vouvoiement"; modes: string[]; messages: MessagesSuiviPerso; onChange: (m: MessagesSuiviPerso) => void }) {
  const tu = ton === "tutoiement";
  const mode = (t: CleMessagePerso) => (t === "en_livraison" || t === "livree" || (t === "acceptee" && modes.includes("livraison")) ? "livraison" : modes.includes("a_emporter") ? "a_emporter" : (modes[0] as "sur_place" | "a_emporter" | "livraison") ?? "a_emporter");
  return (
    <Carte>
      <EnTeteCarte
        titre="Messages de suivi de commande"
        description="Envoyés au client dans la conversation, au nom de votre établissement. Laissez vide pour garder le texte proposé (adapté au mode de la commande et au ton choisi). Les variables possibles sont indiquées sous chaque message ; une variable sans valeur fait repartir le texte proposé."
      />
      <div className="space-y-4">
        {TYPES_MESSAGES_SUIVI.map((t) => {
          const id = `message-suivi-${t}`;
          return (
            <div key={t}>
              <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-encre">
                {LIBELLES_MESSAGES_SUIVI[t].titre}
              </label>
              <textarea
                id={id}
                rows={2}
                maxLength={LONGUEUR_MAX_MESSAGE_SUIVI}
                className={`${CLASSES_CHAMP} py-2`}
                placeholder={messageSuiviParDefaut(t, mode(t), tu, true, { moment: "ce soir", avecHoraires: true })}
                value={messages[t] ?? ""}
                onChange={(e) => onChange({ ...messages, [t]: e.target.value })}
                aria-describedby={`${id}-aide`}
              />
              <p id={`${id}-aide`} className="mt-1 text-xs text-texte-secondaire">
                {LIBELLES_MESSAGES_SUIVI[t].aide} Variables : {VARIABLES_PROPOSEES[t].map((v) => `{${v}}`).join(", ")}.
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-xs text-texte-secondaire">
        Hors de la fenêtre de 24 h de WhatsApp, AkilAI utilise des modèles approuvés par Meta, rédigés dans le même esprit (au tutoiement ou au vouvoiement selon votre réglage).
      </p>
    </Carte>
  );
}

function MenuWhatsApp({ etablissementId, numero, flow, metaDisponible }: { etablissementId: string; numero: string | null; flow: FlowAffiche; metaDisponible: boolean }) {
  const router = useRouter();
  const publication = useAction();
  const enregistrement = useAction();
  const occupe = publication.enCours || enregistrement.enCours;
  const [suggestions, setSuggestions] = useState<string[]>(flow?.suggestions?.length ? flow.suggestions : ["Je veux commander", "Voir le menu", "Vos horaires et adresse"]);

  // Menu à listes (v5) ou menu classique (v3, celui du 25/12) : bascule en un
  // clic si l'un des deux ne s'affiche pas sur les téléphones.
  const [version, setVersion] = useState<5 | 3>(flow?.version === 3 ? 3 : 5);
  const apercu = useAction();
  const [lienApercu, setLienApercu] = useState<{ url: string; expire_le: string | null } | null>(null);
  async function configurer() {
    await publication.executer(() => ecrireDashboard("restaurant.flow.configurer", { etablissement_id: etablissementId, version }), { succes: version === 3 ? "Menu classique publié" : "Menu WhatsApp publié" });
    setLienApercu(null);
    router.refresh();
  }
  async function ouvrirApercu() {
    const r = await apercu.executer(() => ecrireDashboard<{ url: string; expire_le: string | null }>("restaurant.flow.apercu", { etablissement_id: etablissementId }), { succes: "Lien d'aperçu prêt" });
    if (r?.ok && r.data) setLienApercu(r.data);
  }
  async function enregistrerSuggestions() {
    const r = await enregistrement.executer(
      () => ecrireDashboard<{ appliquees: boolean; erreur: string | null }>("restaurant.suggestions.enregistrer", { etablissement_id: etablissementId, suggestions: suggestions.filter((s) => s.trim()) }),
      { succes: (x) => (x.ok && x.data?.erreur ? null : x.ok && x.data?.appliquees ? "Suggestions appliquées sur WhatsApp" : "Suggestions enregistrées") }
    );
    // Enregistrées, mais WhatsApp les a refusées : explication en erreur.
    if (r?.ok && r.data?.erreur) notifier.erreur(r.data.erreur);
    router.refresh();
  }

  if (!numero) {
    return (
      <Carte>
        <EnTeteCarte titre="Menu WhatsApp et suggestions" description="Choisissez d'abord le numéro WhatsApp de cet établissement (onglet Commandes)." />
      </Carte>
    );
  }
  const statut = flow?.statut ?? "non_configure";
  return (
    <Carte>
      <EnTeteCarte
        titre="Menu WhatsApp"
        description={`Sur ${numero} : un bouton « Voir le menu » ouvre le menu dans WhatsApp, directement sur vos catégories (puis plats avec photo, options, quantité, panier). Les plats, prix, options, ruptures et horaires sont lus en direct. Seule la liste des catégories du premier écran est figée à la publication : republiez quand vous ajoutez, renommez ou retirez une catégorie.`}
        action={
          <Pastille ton={statut === "actif" ? "succes" : statut === "erreur" ? "attention" : statut === "en_cours" ? "attention" : "neutre"} point>
            {statut === "actif" ? "Publié" : statut === "erreur" ? "Non publié" : statut === "en_cours" ? "En cours" : "Non configuré"}
          </Pastille>
        }
      />
      <div className="space-y-3">
        {!metaDisponible && <p className="rounded-md bg-attention-pastel p-3 text-sm text-attention-pastel-texte">La configuration Meta d&apos;AkilAI est en cours : en attendant, l&apos;assistant envoie le menu sous forme de liste WhatsApp.</p>}
        {flow?.accueilAPublier && statut === "actif" && (
          <p className="rounded-md bg-bleu-pale p-3 text-sm text-bleu-texte">Vos catégories ont changé depuis la publication : cliquez sur « Republier le menu WhatsApp » pour mettre à jour le premier écran du menu. En attendant, une catégorie retirée mène à la liste des catégories du moment, une catégorie ajoutée apparaît dès l&apos;écran suivant.</p>
        )}
        {flow?.erreur && statut === "erreur" && (
          <div className="rounded-md bg-attention-pastel p-3 text-sm text-attention-pastel-texte">
            <p>{flow.erreur}</p>
            {!!flow.detail?.length && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-medium">Message complet de Meta ({flow.detail.length} {flow.detail.length > 1 ? "points" : "point"})</summary>
                <ul className="mt-2 max-h-64 list-disc space-y-1 overflow-y-auto break-words pl-5 text-xs">
                  {flow.detail.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
        <fieldset>
          <legend className="text-sm font-medium text-encre">Version du menu</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {(
              [
                { v: 5, titre: "Menu à listes", texte: "Catégories et plats en listes avec photo, total en direct, résumé de la commande." },
                { v: 3, titre: "Menu classique", texte: "Version plus légère (5 écrans), à utiliser si le menu à listes ne s'affiche pas." },
              ] as const
            ).map((o) => (
              <label key={o.v} className={`flex cursor-pointer gap-2 rounded-md border p-3 text-sm ${version === o.v ? "border-encre bg-brume" : "border-bordure"}`}>
                <input type="radio" name="version-menu" className="mt-1" checked={version === o.v} onChange={() => setVersion(o.v)} />
                <span>
                  <span className="font-medium text-encre">
                    {o.titre}
                    {flow?.version === o.v && statut === "actif" ? " (publié)" : ""}
                  </span>
                  <span className="mt-0.5 block text-xs text-texte-secondaire">{o.texte}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Bouton variante="secondaire" onClick={configurer} disabled={!metaDisponible || occupe} etat={publication.etat} libelleEncours="Publication…" libelleSucces="Publié">
            {version === 3 ? (flow?.version === 3 && statut === "actif" ? "Republier le menu classique" : "Publier le menu classique") : statut === "actif" ? "Republier le menu WhatsApp" : "Publier le menu WhatsApp"}
          </Bouton>
          {statut !== "non_configure" && (
            <Bouton variante="discret" onClick={ouvrirApercu} disabled={!metaDisponible || occupe || apercu.enCours} etat={apercu.etat} libelleEncours="Préparation…">
              Aperçu Meta
            </Bouton>
          )}
        </div>
        {lienApercu && (
          <p className="break-all text-sm">
            <a href={lienApercu.url} target="_blank" rel="noopener noreferrer" className="font-medium text-bleu-texte underline">
              Ouvrir l&apos;aperçu du menu dans le navigateur
            </a>
            {lienApercu.expire_le && <span className="block text-xs text-texte-secondaire">Lien valable jusqu&apos;au {new Date(lienApercu.expire_le).toLocaleDateString("fr-FR")}.</span>}
          </p>
        )}
      </div>

      <div className="mt-6 border-t border-bordure pt-5">
        <h3 className="font-display text-base font-semibold text-encre">Suggestions de départ</h3>
        <p className="mt-1 text-sm text-texte-secondaire">Proposées par WhatsApp à un client qui ouvre la conversation pour la première fois. 4 au plus, 80 caractères, sans emoji.</p>
        <div className="mt-3 space-y-2">
          {suggestions.map((s, i) => (
            <div key={i} className="flex items-end gap-2">
              <Champ className="flex-1" label={`Suggestion ${i + 1}`} value={s} maxLength={80} onChange={(e) => setSuggestions(suggestions.map((x, j) => (j === i ? e.target.value : x)))} />
              <Bouton variante="discret" aria-label={`Supprimer la suggestion ${i + 1}`} onClick={() => setSuggestions(suggestions.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Bouton>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {suggestions.length < 4 && (
              <Bouton variante="secondaire" onClick={() => setSuggestions([...suggestions, ""])}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Ajouter
              </Bouton>
            )}
            <Bouton onClick={enregistrerSuggestions} disabled={occupe} etat={enregistrement.etat}>
              Enregistrer les suggestions
            </Bouton>
          </div>
          {flow?.suggestions_appliquees_le && <p className="text-xs text-texte-secondaire">Appliquées sur WhatsApp le {new Date(flow.suggestions_appliquees_le).toLocaleDateString("fr-FR")}.</p>}
          {flow?.suggestions_erreur && <p className="text-xs text-texte-secondaire">{flow.suggestions_erreur}</p>}
        </div>
      </div>
    </Carte>
  );
}

// --- Réclamations (migration 060) ------------------------------------------------------------

type SaisieGeste = { type: TypeGeste; montant_type: "montant" | "pourcentage"; valeur: string };
type SaisieReclamations = {
  mode: ModeReclamation;
  gestes: Record<TypeProbleme, SaisieGeste>;
  plafond: string;
  periode_jours: string;
  validite_jours: string;
  valider_gestes: boolean;
  delai_validation_minutes: string;
  frequence_max: string;
  frequence_jours: string;
};

function versSaisieReclamations(r: ReglagesReclamations): SaisieReclamations {
  const geste = (g: GesteReglage): SaisieGeste => ({
    type: g.type,
    montant_type: g.type === "code" ? g.montant_type : "montant",
    valeur: g.type === "code" ? String(g.valeur) : "",
  });
  return {
    mode: r.mode,
    gestes: Object.fromEntries(TYPES_PROBLEME.map((t) => [t, geste(r.gestes[t])])) as Record<TypeProbleme, SaisieGeste>,
    plafond: r.plafond ? String(r.plafond) : "",
    periode_jours: String(r.periode_jours),
    validite_jours: String(r.validite_jours),
    valider_gestes: r.valider_gestes,
    delai_validation_minutes: String(r.delai_validation_minutes),
    frequence_max: String(r.frequence_max),
    frequence_jours: String(r.frequence_jours),
  };
}

function depuisSaisieReclamations(s: SaisieReclamations, nombre: (v: string) => number | "") {
  return {
    mode: s.mode,
    gestes: Object.fromEntries(
      TYPES_PROBLEME.map((t) => {
        const g = s.gestes[t];
        if (g.type === "code") return [t, { type: "code", montant_type: g.montant_type, valeur: nombre(g.valeur) }];
        return [t, { type: g.type }];
      })
    ),
    plafond: nombre(s.plafond),
    periode_jours: Number(s.periode_jours),
    validite_jours: Number(s.validite_jours),
    valider_gestes: s.valider_gestes,
    delai_validation_minutes: Number(s.delai_validation_minutes),
    frequence_max: Number(s.frequence_max),
    frequence_jours: Number(s.frequence_jours),
  };
}

function Reclamations({ valeur, onChange, devise, livraison }: { valeur: SaisieReclamations; onChange: (v: SaisieReclamations) => void; devise: "XOF" | "EUR"; livraison: boolean }) {
  const unite = devise === "XOF" ? "FCFA" : "€";
  const majGeste = (t: TypeProbleme, g: Partial<SaisieGeste>) => onChange({ ...valeur, gestes: { ...valeur.gestes, [t]: { ...valeur.gestes[t], ...g } } });
  // Un plat offert concerne un article précis : pas pour un retard.
  const typesGeste = (t: TypeProbleme): TypeGeste[] => ["aucun", "code", ...(t !== "retard" ? (["plat_offert"] as TypeGeste[]) : []), ...(livraison ? (["livraison_offerte"] as TypeGeste[]) : [])];
  return (
    <Carte>
      <EnTeteCarte
        titre="Réclamations"
        description="Ce que fait l'assistant quand un client signale un problème après sa commande. Dans tous les cas, la réclamation est enregistrée sur la commande et aucune demande d'avis n'est envoyée."
      />
      <div className="grid gap-2 lg:grid-cols-3">
        {MODES_RECLAMATION.map((m) => (
          <label key={m.code} className="flex cursor-pointer items-start gap-3 rounded-lg border border-bordure p-3 hover:border-bordure-forte">
            <input type="radio" name="mode_reclamation" className="mt-0.5 h-4 w-4 accent-encre" checked={valeur.mode === m.code} onChange={() => onChange({ ...valeur, mode: m.code })} />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-encre">
                {m.libelle}
                {m.code === "equipe" && <span className="ml-1 text-xs font-normal text-texte-secondaire">(par défaut)</span>}
              </span>
              <span className="block text-xs text-texte-secondaire">{m.aide}</span>
            </span>
          </label>
        ))}
      </div>

      {valeur.mode === "assistant" && (
        <div className="mt-4 space-y-4">
          <div>
            <h3 className="text-sm font-medium text-encre">Geste proposé selon le problème</h3>
            <p className="text-xs text-texte-secondaire">L&apos;assistant affiche d&apos;abord les articles de la commande et le client choisit ceux qui posaient problème (un article absent de la commande ne donne aucun geste). Le geste est plafonné au prix des articles concernés ; « Plat offert » offre l&apos;article concerné. Le client reçoit un code personnel, valable une fois, appliqué tout seul à sa prochaine commande dans cet établissement. « Aucun geste » : transfert à votre équipe.</p>
          </div>
          {TYPES_PROBLEME.map((t) => {
            const g = valeur.gestes[t];
            return (
              <fieldset key={t} className="grid gap-2 rounded-lg border border-bordure p-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                <legend className="sr-only">{LIBELLES_PROBLEME[t]}</legend>
                <p className="text-sm font-medium text-encre sm:pt-7">{LIBELLES_PROBLEME[t]}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <ListeDeroulante label="Geste" value={g.type} onChange={(e) => majGeste(t, { type: e.target.value as TypeGeste })}>
                    {typesGeste(t).map((x) => (
                      <option key={x} value={x}>
                        {LIBELLES_GESTE[x]}
                      </option>
                    ))}
                  </ListeDeroulante>
                  {g.type === "code" && (
                    <div className="grid grid-cols-[1fr_6rem] gap-2">
                      <Champ label="Réduction" inputMode="decimal" value={g.valeur} placeholder="0" onChange={(e) => majGeste(t, { valeur: e.target.value })} />
                      <ListeDeroulante label="Unité" value={g.montant_type} onChange={(e) => majGeste(t, { montant_type: e.target.value as "montant" | "pourcentage" })}>
                        <option value="montant">{unite}</option>
                        <option value="pourcentage">%</option>
                      </ListeDeroulante>
                    </div>
                  )}
                  {g.type === "plat_offert" && <p className="text-xs text-texte-secondaire sm:pt-7">L&apos;article concerné (une unité) est offert à la prochaine commande.</p>}
                </div>
              </fieldset>
            );
          })}
          <div className="grid gap-3 sm:grid-cols-3">
            <Champ label={`Plafond d'un geste (${unite})`} inputMode="decimal" value={valeur.plafond} onChange={(e) => onChange({ ...valeur, plafond: e.target.value })} aide="Coût maximal ; plafonne aussi un code en %. Au-delà, transfert à l'équipe." />
            <Champ label="Un geste par client tous les (jours)" inputMode="numeric" value={valeur.periode_jours} onChange={(e) => onChange({ ...valeur, periode_jours: e.target.value })} aide={`De ${LIMITES_RECLAMATION.periodeMin} à ${LIMITES_RECLAMATION.periodeMax} jours. Au-delà de la limite, transfert à l'équipe.`} />
            <Champ label="Validité du code (jours)" inputMode="numeric" value={valeur.validite_jours} onChange={(e) => onChange({ ...valeur, validite_jours: e.target.value })} aide={`De ${LIMITES_RECLAMATION.validiteMin} à ${LIMITES_RECLAMATION.validiteMax} jours.`} />
          </div>
          <div className="grid gap-3 rounded-lg border border-bordure p-3 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-end">
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-encre" checked={valeur.valider_gestes} onChange={(e) => onChange({ ...valeur, valider_gestes: e.target.checked })} />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-encre">Valider les gestes avant envoi</span>
                <span className="block text-xs text-texte-secondaire">Recommandé. L&apos;assistant dit au client que sa demande est transmise ; vous validez ou refusez le dossier (articles, photo, geste proposé) d&apos;un clic sur l&apos;écran Commandes, puis le client est prévenu.</span>
              </span>
            </label>
            {valeur.valider_gestes && (
              <ListeDeroulante label="Rappel sans validation après" value={valeur.delai_validation_minutes} onChange={(e) => onChange({ ...valeur, delai_validation_minutes: e.target.value })}>
                {DELAIS_VALIDATION.map((d) => (
                  <option key={d} value={String(d)}>
                    {d < 60 ? `${d} minutes` : `${d / 60} h`}
                  </option>
                ))}
              </ListeDeroulante>
            )}
          </div>
        </div>
      )}

      {valeur.mode !== "equipe" && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Champ label="Transfert à l'équipe au-delà de (réclamations)" inputMode="numeric" value={valeur.frequence_max} onChange={(e) => onChange({ ...valeur, frequence_max: e.target.value })} aide="Pour un même client. L'historique de ses réclamations est joint au transfert." />
          <Champ label="Sur une période de (jours)" inputMode="numeric" value={valeur.frequence_jours} onChange={(e) => onChange({ ...valeur, frequence_jours: e.target.value })} aide={`De ${LIMITES_RECLAMATION.frequenceJoursMin} à ${LIMITES_RECLAMATION.frequenceJoursMax} jours.`} />
        </div>
      )}

      <div className="mt-4 rounded-lg bg-brume p-3 text-xs text-texte-secondaire">
        <p className="font-medium text-encre">Toujours transmis à votre équipe, quel que soit le mode</p>
        <p className="mt-1">Réaction allergique, malaise ou intoxication ; client très mécontent ou insultes ; menace d&apos;avis négatif ou de recours ; demande de remboursement (jamais automatique : la commande payée en ligne passe « À rembourser ») ; article cité absent de la commande, si le client insiste ; pas de photo pour un problème de qualité ou une erreur ; plafond ou limite dépassés ; geste refusé par le client ; réclamations fréquentes.</p>
      </div>
    </Carte>
  );
}
