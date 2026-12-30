"use client";

import { Pastille, type TonPastille } from "@/components/ui";
import { useT } from "@/lib/i18n/contexte";
import { AvatarCompte } from "../AvatarCompte";

// Paramètres → Canaux et réseaux : vue d'ensemble, une carte par canal avec
// l'avatar et le nom du compte connecté et son statut. « Gérer » mène à la
// section détaillée de la même page (#whatsapp, #facebook-instagram,
// #publication), où se trouvent les boutons Connecter / Reconnecter /
// Déconnecter, les limites connues et les erreurs : ces sections et leurs
// flux de connexion sont inchangés.

export type CompteResume = { nom: string | null; avatarUrl: string | null; statut: string };
export type CanalResume = { id: string; libelle: string; canal: string; ancre: string; comptes: CompteResume[] };

const STATUTS: Record<string, { texte: string; ton: TonPastille }> = {
  en_ligne: { texte: "Connecté", ton: "succes" },
  en_cours: { texte: "Connexion en cours", ton: "info" },
  en_attente_verification: { texte: "Vérification en cours", ton: "info" },
  hors_ligne: { texte: "Hors ligne", ton: "attention" },
  a_reconnecter: { texte: "À reconnecter", ton: "attention" },
  erreur: { texte: "Erreur", ton: "erreur" },
};

// Statut le plus important d'abord : une erreur se voit avant un compte en ligne.
const PRIORITE = ["erreur", "a_reconnecter", "hors_ligne", "en_cours", "en_attente_verification", "en_ligne"];

export function ResumeCanaux({ canaux }: { canaux: CanalResume[] }) {
  const t = useT();
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {canaux.map((c) => {
        const principal = [...c.comptes].sort((a, b) => PRIORITE.indexOf(a.statut) - PRIORITE.indexOf(b.statut))[0];
        const statut = principal ? (STATUTS[principal.statut] ?? { texte: "À vérifier", ton: "neutre" as TonPastille }) : null;
        return (
          <li key={c.id}>
            <a href={`#${c.ancre}`} className="flex h-full items-center gap-3 rounded-lg border border-bordure bg-carte p-3 shadow-[var(--shadow-carte)] transition-colors hover:border-bordure-forte">
              <AvatarCompte url={principal?.avatarUrl} nom={principal?.nom ?? c.libelle} canal={c.canal} taille={36} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-encre">{c.libelle}</span>
                <span className="block truncate text-xs text-texte-secondaire">
                  {principal
                    ? `${principal.nom ?? t("Compte connecté")}${c.comptes.length > 1 ? ` ${t(c.comptes.length > 2 ? "et {n} autres" : "et {n} autre", { n: c.comptes.length - 1 })}` : ""}`
                    : t("Aucun compte connecté")}
                </span>
              </span>
              {statut ? (
                <Pastille ton={statut.ton} point className="shrink-0">
                  {t(statut.texte)}
                </Pastille>
              ) : (
                <span className="shrink-0 text-xs font-medium text-bleu-texte">{t("Connecter")}</span>
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
