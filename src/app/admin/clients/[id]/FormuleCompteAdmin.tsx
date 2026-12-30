"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { afficherMessage } from "@/components/ui";
import { ecrireAdmin } from "@/lib/admin/ecrire";
import { formaterPrix, metierFacture, prixCommande, prixMensuel, type DeviseFacturation, type Offre } from "@/lib/abonnements/offres-commun";

const champ = "rounded-lg border border-bordure bg-carte px-3 py-2 text-sm outline-none focus:border-bleu";

// Fiche client (backoffice) : formule d'abonnement et devise de facturation.
export function FormuleCompteAdmin({
  gestionnaireId,
  plan,
  devise,
  offres,
  typeClient,
  numeroTva,
  facturationActive,
  adresseFacturation,
}: {
  gestionnaireId: string;
  plan: string;
  devise: DeviseFacturation;
  offres: Offre[];
  typeClient: string | null;
  numeroTva: string | null;
  facturationActive: boolean;
  adresseFacturation: string | null;
}) {
  const router = useRouter();
  const [p, setP] = useState(plan);
  const [d, setD] = useState<DeviseFacturation>(devise);
  const [enCours, setEnCours] = useState(false);
  const [type, setType] = useState(typeClient ?? "");
  const [tva, setTva] = useState(numeroTva ?? "");
  const [enCoursFiscal, setEnCoursFiscal] = useState(false);
  const [active, setActive] = useState(facturationActive);
  const [adresse, setAdresse] = useState(adresseFacturation ?? "");
  const [enCoursActive, setEnCoursActive] = useState(false);

  async function enregistrerActive() {
    if (active && !facturationActive && !window.confirm("Activer la facturation de ce compte ? Le 1er du mois, sa facture sera émise et numérotée si les mentions légales et la TVA sont remplies.")) return;
    setEnCoursActive(true);
    const r = await ecrireAdmin("client.facturationActive", { gestionnaireId, facturationActive: active, adresseFacturation: adresse });
    setEnCoursActive(false);
    afficherMessage(r.ok ? { ok: true, texte: "Facturation enregistrée" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }
  const choisies = offres.filter((o) => o.actif || o.code === plan);
  const offre = offres.find((o) => o.code === p);
  const mensuel = offre ? prixMensuel(offre, d) : null;
  const parCommande = offre && metierFacture(offre) ? prixCommande(offre, d) : 0;

  async function enregistrer() {
    setEnCours(true);
    const r = await ecrireAdmin("client.changerOffre", { gestionnaireId, plan: p, devise: d });
    setEnCours(false);
    afficherMessage(r.ok ? { ok: true, texte: "Formule enregistrée" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  async function enregistrerFiscal() {
    setEnCoursFiscal(true);
    const r = await ecrireAdmin("client.facturation", { gestionnaireId, typeClient: type || null, numeroTva: tva });
    setEnCoursFiscal(false);
    afficherMessage(r.ok ? { ok: true, texte: "Client facturé enregistré" } : { ok: false, texte: r.error });
    if (r.ok) router.refresh();
  }

  return (
    <div id="facturation" className="space-y-2">
      <p className="text-sm font-medium text-encre">Formule d&apos;abonnement</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <select aria-label="Formule" value={p} onChange={(e) => setP(e.target.value)} className={champ}>
          {choisies.map((o) => (
            <option key={o.code} value={o.code}>
              {o.nom}
              {o.actif ? "" : " (désactivée)"}
            </option>
          ))}
        </select>
        <select aria-label="Devise de facturation" value={d} onChange={(e) => setD(e.target.value as DeviseFacturation)} className={champ}>
          <option value="XOF">F CFA</option>
          <option value="EUR">Euros</option>
        </select>
        <button type="button" onClick={enregistrer} disabled={enCours || (p === plan && d === devise) || mensuel === null} className="rounded-lg border border-bordure px-3 py-2 text-sm text-encre hover:bg-bordure/60 disabled:opacity-50">
          {enCours ? "Enregistrement…" : "Enregistrer"}
        </button>
      </div>
      <p className="text-xs text-texte-secondaire">
        {mensuel === null
          ? `Cette formule n'est pas proposée en ${d === "EUR" ? "euros" : "F CFA"}.`
          : `${formaterPrix(mensuel, d)} par mois${parCommande > 0 ? ` + ${formaterPrix(parCommande, d)} par commande` : ""}.`}
      </p>
      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
        <select aria-label="Type de client" value={type} onChange={(e) => setType(e.target.value)} className={champ}>
          <option value="">Type de client à préciser</option>
          <option value="professionnel">Professionnel</option>
          <option value="particulier">Particulier</option>
        </select>
        <input aria-label="Numéro de TVA" value={tva} onChange={(e) => setTva(e.target.value)} placeholder="N° de TVA (facultatif)" maxLength={24} className={champ} />
        <button type="button" onClick={enregistrerFiscal} disabled={enCoursFiscal || (type === (typeClient ?? "") && tva === (numeroTva ?? ""))} className="rounded-lg border border-bordure px-3 py-2 text-sm text-encre hover:bg-bordure/60 disabled:opacity-50">
          {enCoursFiscal ? "Enregistrement…" : "Enregistrer"}
        </button>
      </div>
      <p className="text-xs text-texte-secondaire">Le pays du client vient de son profil d&apos;entreprise ; type et numéro de TVA choisissent la règle de TVA de ses factures.</p>
      <div className="space-y-2 border-t border-bordure pt-3">
        <label className="block text-xs text-texte-secondaire">
          Adresse de facturation (imprimée sur les factures)
          <textarea value={adresse} onChange={(e) => setAdresse(e.target.value)} rows={2} maxLength={300} className={`${champ} mt-1 w-full`} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-encre">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Facturation active (factures émises et numérotées automatiquement)
          </label>
          <button type="button" onClick={enregistrerActive} disabled={enCoursActive || (active === facturationActive && adresse === (adresseFacturation ?? ""))} className="rounded-lg border border-bordure px-3 py-2 text-sm text-encre hover:bg-bordure/60 disabled:opacity-50">
            {enCoursActive ? "Enregistrement…" : "Enregistrer"}
          </button>
        </div>
        <p className="text-xs text-texte-secondaire">Sans cela, la facture du mois reste un brouillon visible seulement dans Facturation → Factures d&apos;abonnement.</p>
      </div>
    </div>
  );
}
