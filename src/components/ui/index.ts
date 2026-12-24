// Composants de l'interface, charte Akilai v2.0 (voir src/app/globals.css).
export { Bouton, BoutonLien, classesBouton, type VarianteBouton, type TailleBouton, type EtatBouton } from "./Bouton";
export { Champ, ListeDeroulante, CLASSES_CHAMP } from "./Champ";
export { Pastille, Compteur, type TonPastille } from "./Pastille";
export { Carte, EnTeteCarte, EnTetePage } from "./Carte";
export { Tableau, TableauEnTete, TableauLigne, TableauCellule } from "./Tableau";
export { Onglets } from "./Onglets";
export { Modale } from "./Modale";
export { PageVide } from "./PageVide";
export { Logo } from "./Logo";
export { ZoneNotifications, useElementsMasques } from "./Notifications";
export { Masquable } from "./Masquable";
export { useAction, useEtatAction, DUREE_ETAT_SUCCES, type OptionsAction } from "./useAction";
export { useModificationsNonEnregistrees, useAvertissementSortie, allerAuPremierChampEnErreur, MESSAGE_QUITTER } from "./useModificationsNonEnregistrees";
export { notifier, supprimerAvecAnnulation, secoursDashboard, secoursAdmin, masquerElement, demasquerElement, afficherErreur, afficherSucces, afficherMessage } from "@/lib/interface/notifications";
