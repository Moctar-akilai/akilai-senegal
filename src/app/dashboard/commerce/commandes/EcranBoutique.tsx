"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bike, Copy, MapPin, MessageCircle, Phone, ShoppingBag, Store } from "lucide-react";
import { ecrireDashboard } from "@/lib/dashboard/ecrire";
import { Bouton, BoutonLien, Carte, Champ, Compteur, ListeDeroulante, Modale, notifier, PageVide, Pastille } from "@/components/ui";
import { formaterPrix } from "@/lib/commandes/prix-commun";
import { dureeCourte, estArticleBoutique, libelleArticle } from "@/lib/commerce/commande-commun";
import { adresseComplete, lienMaps, libellePaiement, montantAEncaisser, numeroCourt, texteCourse, type Commande } from "@/lib/restaurant/commandes-commun";
import { DEFINITIONS_PAIEMENT, nomFournisseur } from "@/lib/commandes/paiements/paiements-commun";
import { LivreurManuel } from "@/app/dashboard/restaurant/commandes/LivreurManuel";
import { useCommandesDirect } from "@/app/dashboard/restaurant/commandes/useCommandesDirect";

export type BoutiqueVue = { id: string; nom: string; fuseau: string; adresse: string | null; actives: boolean; delaiAcceptation: number; delaiLivraison: string | null; delaiRetrait: string | null; livreurs: number };

const GROUPES = [
  { id: "accepter", titre: "À accepter", statuts: ["nouvelle"] },
  { id: "preparer", titre: "À préparer", statuts: ["acceptee", "en_preparation"] },
  { id: "remettre", titre: "Prêtes et en livraison", statuts: ["prete", "en_livraison"] },
  { id: "terminees", titre: "Terminées depuis 24 h", statuts: ["terminee"] },
] as const;

type Fenetre = { type: "accepter"; commande: Commande; delai: string } | { type: "refuser"; commande: Commande; motif: "rupture" | "libre"; produit: string; note: string };

export function EcranBoutique({ gestionnaireId, commandes, boutique }: { gestionnaireId: string; commandes: Commande[]; boutique: BoutiqueVue }) {
  const router = useRouter();
  const mode = useCommandesDirect(gestionnaireId);
  const [occupe, setOccupe] = useState<string | null>(null);
  const [fenetre, setFenetre] = useState<Fenetre | null>(null);
  const [maintenant, setMaintenant] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setMaintenant(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  async function agir(action: string, payload: { id: string } & Record<string, unknown>, succes: string) {
    setOccupe(payload.id);
    const r = await ecrireDashboard(`commerce.commande.${action}`, payload);
    setOccupe(null);
    notifier.resultat(r, succes);
    router.refresh();
    return r.ok;
  }

  const remboursements = commandes.filter((c) => c.statut === "refusee" || c.statut === "annulee");
  const carte = (c: Commande) => (
    <CarteCommande
      key={c.id}
      c={c}
      boutique={boutique}
      maintenant={maintenant}
      occupe={occupe === c.id}
      agir={agir}
      accepter={() => setFenetre({ type: "accepter", commande: c, delai: (c.mode === "livraison" ? boutique.delaiLivraison : boutique.delaiRetrait) ?? "" })}
      refuser={() => setFenetre({ type: "refuser", commande: c, motif: "rupture", produit: c.articles.length === 1 ? libelleArticle(c.articles[0]) : "", note: "" })}
    />
  );

  return (
    <div className="space-y-6">
      {!boutique.actives && (
        <Carte>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-encre">L&apos;assistant ne prend pas encore de commande pour {boutique.nom}.</p>
            <BoutonLien href={`/dashboard/commerce/reglages?e=${boutique.id}`} taille="petit">
              Ouvrir les réglages
            </BoutonLien>
          </div>
        </Carte>
      )}
      {mode === "secours" && <p className="text-xs text-texte-secondaire">Actualisation toutes les 15 secondes.</p>}

      {remboursements.length > 0 && (
        <Groupe id="rembourser" titre="À rembourser" nombre={remboursements.length}>
          {remboursements.map(carte)}
        </Groupe>
      )}
      {commandes.length === 0 && boutique.actives && <PageVide icone={<ShoppingBag className="h-5 w-5" strokeWidth={1.75} />} titre="Aucune commande en cours" aide="Les commandes confirmées par vos clients sur WhatsApp arrivent ici." />}
      {GROUPES.map((g) => {
        const liste = commandes.filter((c) => (g.statuts as readonly string[]).includes(c.statut));
        return liste.length ? (
          <Groupe key={g.id} id={g.id} titre={g.titre} nombre={liste.length}>
            {liste.map(carte)}
          </Groupe>
        ) : null;
      })}

      <Modale
        ouvert={fenetre?.type === "accepter"}
        onFermer={() => setFenetre(null)}
        titre={fenetre ? `Accepter la commande ${numeroCourt(fenetre.commande.numero)}` : ""}
        actions={
          <Bouton
            disabled={!!occupe}
            onClick={async () => {
              if (fenetre?.type === "accepter" && (await agir("accepter", { id: fenetre.commande.id, delai: fenetre.delai }, "Commande acceptée"))) setFenetre(null);
            }}
          >
            Accepter et prévenir le client
          </Bouton>
        }
      >
        {fenetre?.type === "accepter" && (
          <Champ
            label={fenetre.commande.mode === "livraison" ? "Délai de livraison annoncé (facultatif)" : "Retrait possible (facultatif)"}
            placeholder={fenetre.commande.mode === "livraison" ? "demain dans la journée" : "à partir de demain 10 h"}
            value={fenetre.delai}
            maxLength={80}
            aide="Ajouté tel quel au message de confirmation."
            onChange={(e) => setFenetre({ ...fenetre, delai: e.target.value })}
          />
        )}
      </Modale>

      <Modale
        ouvert={fenetre?.type === "refuser"}
        onFermer={() => setFenetre(null)}
        titre={fenetre ? `Refuser la commande ${numeroCourt(fenetre.commande.numero)}` : ""}
        actions={
          <Bouton
            variante="danger"
            disabled={!!occupe || (fenetre?.type === "refuser" && fenetre.motif === "rupture" && !fenetre.produit)}
            onClick={async () => {
              if (fenetre?.type !== "refuser") return;
              if (await agir("refuser", { id: fenetre.commande.id, type: fenetre.motif, produit: fenetre.motif === "rupture" ? fenetre.produit : undefined, motif: fenetre.note || undefined }, "Commande refusée")) setFenetre(null);
            }}
          >
            Refuser et prévenir le client
          </Bouton>
        }
      >
        {fenetre?.type === "refuser" && (
          <div className="space-y-4">
            <ListeDeroulante label="Raison" value={fenetre.motif} onChange={(e) => setFenetre({ ...fenetre, motif: e.target.value as "rupture" | "libre" })}>
              <option value="rupture">Article indisponible</option>
              <option value="libre">Autre raison</option>
            </ListeDeroulante>
            {fenetre.motif === "rupture" && (
              <ListeDeroulante label="Article" value={fenetre.produit} onChange={(e) => setFenetre({ ...fenetre, produit: e.target.value })}>
                <option value="">Choisir…</option>
                {fenetre.commande.articles.map((a, i) => (
                  <option key={i} value={libelleArticle(a)}>
                    {libelleArticle(a)}
                  </option>
                ))}
              </ListeDeroulante>
            )}
            <Champ label="Note pour votre équipe (facultatif)" value={fenetre.note} maxLength={200} aide="Jamais envoyée au client." onChange={(e) => setFenetre({ ...fenetre, note: e.target.value })} />
            <p className="text-sm text-texte-secondaire">
              Les articles redeviennent disponibles à la vente{fenetre.commande.paiement_statut === "payee" && fenetre.commande.paiement_mode === "en_ligne" ? " et le client est remboursé" : ""}.
              {fenetre.motif === "rupture" ? " Pensez à corriger la quantité dans Stock." : ""}
            </p>
          </div>
        )}
      </Modale>
    </div>
  );
}

function Groupe({ id, titre, nombre, children }: { id: string; titre: string; nombre: number; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`groupe-${id}`}>
      <h2 id={`groupe-${id}`} className="mb-3 flex items-center gap-2 font-display text-base font-semibold text-encre">
        {titre} <Compteur valeur={nombre} />
      </h2>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

function CarteCommande({
  c,
  boutique,
  maintenant,
  occupe,
  agir,
  accepter,
  refuser,
}: {
  c: Commande;
  boutique: BoutiqueVue;
  maintenant: number;
  occupe: boolean;
  agir: (action: string, payload: { id: string } & Record<string, unknown>, succes: string) => Promise<boolean>;
  accepter: () => void;
  refuser: () => void;
}) {
  const livraison = c.mode === "livraison";
  const prix = (n: number) => formaterPrix(n, c.devise);
  const reste = montantAEncaisser(c);
  const recue = Date.parse(c.recue_le ?? c.created_at);
  const minutesRestantes = boutique.delaiAcceptation - (maintenant - recue) / 60_000;
  const urgente = c.statut === "nouvelle" && minutesRestantes < boutique.delaiAcceptation / 2;
  const maps = c.adresse?.lien_maps ?? lienMaps(c.adresse);
  const ouverte = !["terminee", "refusee", "annulee"].includes(c.statut);
  const petit = { taille: "petit" as const, disabled: occupe };
  return (
    <article className={`flex min-w-0 flex-col rounded-lg border bg-carte p-4 text-sm ${urgente ? "border-attention" : "border-bordure"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-display text-lg font-bold tabular-nums text-encre">{numeroCourt(c.numero)}</p>
          <p className="truncate text-texte-secondaire">
            {c.nom_client || "Client"} · {new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: boutique.fuseau }).format(recue)}
          </p>
        </div>
        <Pastille ton={c.paiement_statut === "payee" ? "succes" : c.paiement_statut === "a_rembourser" ? "erreur" : "neutre"}>
          {c.paiement_statut === "payee" ? "Payée" : c.paiement_statut === "a_rembourser" ? "À rembourser" : c.paiement_statut === "remboursee" ? "Remboursée" : `À régler : ${libellePaiement(c.paiement_mode).toLowerCase()}`}
        </Pastille>
      </div>
      {c.statut === "nouvelle" && <p className={`mt-1 text-xs ${urgente ? "font-medium text-attention-pastel-texte" : "text-texte-secondaire"}`}>{minutesRestantes > 0 ? `Refus automatique dans ${dureeCourte(minutesRestantes)}` : "Refus automatique imminent"}</p>}

      <ul className="mt-3 space-y-1.5">
        {c.articles.map((a, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span className="min-w-0 text-encre">
              <span className="font-semibold tabular-nums">{a.quantite} ×</span> {libelleArticle(a)}
              {estArticleBoutique(a) && a.sku && <span className="block text-xs text-texte-secondaire">Réf. {a.sku}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-texte-secondaire">{prix(a.prix_unitaire * a.quantite)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 flex justify-between gap-3 border-t border-bordure pt-2 font-semibold text-encre">
        <span>Total{c.frais_livraison ? <span className="font-normal text-texte-secondaire"> dont livraison {prix(c.frais_livraison)}</span> : null}</span>
        <span className="tabular-nums">{prix(c.total)}</span>
      </p>

      <div className="mt-3 space-y-1.5 text-encre">
        <p className="flex items-start gap-2">
          {livraison ? <Bike className="mt-0.5 h-4 w-4 shrink-0 text-texte-secondaire" aria-hidden="true" /> : <Store className="mt-0.5 h-4 w-4 shrink-0 text-texte-secondaire" aria-hidden="true" />}
          <span className="min-w-0 break-words">
            {livraison ? adresseComplete(c.adresse) || "Livraison" : "Retrait en boutique"}
            {c.adresse?.zone && livraison ? <span className="text-texte-secondaire"> ({c.adresse.zone})</span> : null}
            {c.delai_annonce ? <span className="block text-xs text-texte-secondaire">Annoncé au client : {c.delai_annonce}</span> : null}
          </span>
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-bleu-texte">
          {livraison && maps && (
            <a href={maps} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1.5">
              <MapPin className="h-4 w-4" aria-hidden="true" /> Itinéraire
            </a>
          )}
          {c.telephone_client && (
            <a href={`tel:${c.telephone_client}`} className="inline-flex min-h-8 items-center gap-1.5">
              <Phone className="h-4 w-4" aria-hidden="true" /> {c.telephone_client}
            </a>
          )}
          {c.conversation_id && (
            <Link href={`/dashboard/messages?c=${c.conversation_id}`} className="inline-flex min-h-8 items-center gap-1.5">
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> Conversation
            </Link>
          )}
        </div>
      </div>
      {ouverte && reste > 0 && c.statut !== "nouvelle" && <p className="mt-2 rounded-md bg-attention-pastel px-3 py-2 text-attention-pastel-texte">À encaisser : {prix(reste)}</p>}
      {c.paiement_statut === "a_rembourser" && (
        <p className="mt-2 rounded-md bg-erreur-pastel px-3 py-2 text-erreur-pastel-texte">
          Remboursez {prix(c.total)} depuis {c.paiement_fournisseur ? <a href={c.paiement_lien_tableau ?? DEFINITIONS_PAIEMENT[c.paiement_fournisseur].tableau} target="_blank" rel="noopener noreferrer" className="font-medium underline">{nomFournisseur(c.paiement_fournisseur)}</a> : "votre compte"}, puis marquez-la remboursée.
        </p>
      )}

      {livraison && ["acceptee", "en_preparation", "prete"].includes(c.statut) && (
        <LivreurManuel nom={c.livreur_nom ?? null} telephone={c.livreur_telephone ?? null} occupe={occupe} onEnregistrer={(v) => void agir("livreur", { id: c.id, ...v }, "Livreur enregistré")} />
      )}

      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        {c.statut === "nouvelle" && (
          <>
            <Bouton {...petit} onClick={accepter}>
              Accepter
            </Bouton>
            <Bouton {...petit} variante="secondaire" onClick={refuser}>
              Refuser
            </Bouton>
          </>
        )}
        {(c.statut === "acceptee" || c.statut === "en_preparation") && (
          <>
            <Bouton {...petit} onClick={() => void agir("statut", { id: c.id, statut: "prete" }, livraison ? "Commande prête à partir" : "Client prévenu : commande prête")}>
              {livraison ? "Prête à partir" : "Prête : prévenir le client"}
            </Bouton>
            <Bouton {...petit} variante="discret" onClick={refuser}>
              Annuler
            </Bouton>
          </>
        )}
        {c.statut === "prete" && livraison && (
          <Bouton {...petit} onClick={() => void agir("statut", { id: c.id, statut: "en_livraison" }, "Client prévenu : commande en route")}>
            Partie en livraison
          </Bouton>
        )}
        {((c.statut === "prete" && !livraison) || c.statut === "en_livraison") && (
          <Bouton {...petit} onClick={() => void agir("statut", { id: c.id, statut: "terminee" }, "Commande terminée")}>
            {livraison ? "Livrée" : "Remise au client"}
          </Bouton>
        )}
        {ouverte && reste > 0 && c.statut !== "nouvelle" && (
          <Bouton {...petit} variante="secondaire" onClick={() => void agir("payee", { id: c.id }, "Commande marquée comme payée")}>
            Marquer payée
          </Bouton>
        )}
        {c.paiement_statut === "a_rembourser" && (
          <Bouton {...petit} variante="secondaire" onClick={() => void agir("remboursee", { id: c.id }, "Remboursement noté")}>
            Remboursée
          </Bouton>
        )}
        {livraison && c.statut === "prete" && (
          <>
            {boutique.livreurs > 0 && (
              <Bouton {...petit} variante="discret" onClick={() => void agir("envoyerLivreurs", { id: c.id }, "Course envoyée aux livreurs")}>
                {c.livreurs_prevenus_le ? "Renvoyer aux livreurs" : "Envoyer aux livreurs"}
              </Bouton>
            )}
            <Bouton
              {...petit}
              variante="discret"
              icone={<Copy className="h-4 w-4" aria-hidden="true" />}
              onClick={async () => {
                await navigator.clipboard.writeText(texteCourse(c, { nom: boutique.nom, adresse: boutique.adresse })).then(() => notifier.succes("Course copiée"), () => notifier.erreur("Copie impossible"));
              }}
            >
              Copier la course
            </Bouton>
          </>
        )}
      </div>
    </article>
  );
}
