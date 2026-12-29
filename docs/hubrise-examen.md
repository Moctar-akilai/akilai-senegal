# AkilAI × HubRise — notes pour l'examen d'intégration

AkilAI est une solution de commande en ligne (catégorie « Online Ordering
Solutions ») : un assistant prend les commandes des clients d'un restaurant sur
WhatsApp et les transmet à la caisse du restaurant via HubRise. Chaque
établissement relie son propre point de vente HubRise.

## Permissions demandées

`location[orders.write,customer_list.write,catalog.read,inventory.read]`

| Permission | Usage |
|---|---|
| `orders.write` | Créer les commandes passées sur WhatsApp, relayer les changements de statut faits dans AkilAI, recevoir les statuts de la caisse (callback `order.update`). |
| `customer_list.write` | Créer le client à sa première commande, le mettre à jour juste avant chaque commande, l'anonymiser quand il demande « oublie mes informations » ou quand le restaurant supprime le contact. |
| `catalog.read` | Importer le menu de la caisse (automatique sur `catalog.update` ou manuel, au choix du restaurant) et garder les ref codes des produits, options et frais. |
| `inventory.read` | **Afficher la disponibilité des produits pour ne jamais vendre sur WhatsApp un article en rupture dans la caisse.** Les ruptures (`stock = 0`) des produits et des options sont appliquées au menu proposé par l'assistant, à la réception du callback `inventory` et à chaque synchronisation ; une rupture levée dans la caisse remet l'article en vente (sauf rupture posée à la main dans AkilAI). Aucune écriture d'inventaire. |

## Callback actif

`order: ["update"]`, `inventory: ["update", "patch"]`, `location: ["update"]`,
plus `catalog: ["update"]` quand le restaurant a choisi l'import automatique du
catalogue. Le callback est réenregistré (`POST /callback`) à chaque connexion,
changement d'import, activation des horaires de la caisse et « Relire depuis
HubRise ». Signature `X-HubRise-Hmac-SHA256` vérifiée, réponse 200 immédiate,
traitement en tâche de fond.

## Ref codes

- Menu importé de HubRise : le `sku_ref` de chaque produit, le `ref` de chaque
  option, de la charge de livraison et de la charge « service » sont gardés et
  renvoyés dans chaque commande ; les produits sans ref sont signalés à l'import.
- Menu géré dans AkilAI : chaque plat, option et formule a un champ facultatif
  « Référence caisse » renvoyé comme ref. L'écran Connexions liste les éléments
  sans référence et recommande d'importer le menu depuis HubRise.
- Commande refusée dans la caisse (`rejected` ou `cancelled`) : décision du
  restaurant (dans OrderLine, « Rejetée » est le bouton normal de refus, avec
  un « Message pour le client », et une commande acceptée ne propose pas
  « Annulée ») : commande refusée dans AkilAI, client prévenu à la première
  personne, remboursement automatique si elle était payée en ligne.
- Vraies erreurs techniques : envoi vers HubRise en échec (4 essais), ou
  commande restée `new` sans réponse de la caisse (alerte après 5 minutes
  pendant l'ouverture, puis refus automatique au délai d'acceptation) :
  alerte au restaurant (notification + carte rouge sur l'écran Commandes),
  aucun message technique au client.

## Commandes

Envoyées à la validation, après confirmation du paiement si le client paie en
ligne ; toujours au moins un paiement (voir « Paiements » : montant 0 tant
que la commande n'est pas payée) ; heures dans le fuseau du point de vente ; `expected_time` futur ou
absent (« dès que possible ») ; options identiques en objets séparés
(`quantity: 1`) ; `private_ref` = identifiant AkilAI de la commande ; alerte si
une commande reste `new` plus de 5 minutes pendant les heures d'ouverture.

## Limites et images

500/min, 2 500/h, 10 000/jour : catalogue relu au plus une fois par minute ;
429 → pause selon `Retry-After` (60 s par défaut), aucun appel non urgent
pendant la pause. Aucune image échangée avec HubRise ; photos du menu ≤ 1 Mo.

## Heure définitive (confirmed_time)

- Statut `accepted` reçu avec `confirmed_time` : l'heure est gardée sur la
  commande (`heure_confirmee_caisse`) et donnée au client sur WhatsApp
  (« Elle arrivera chez toi vers 19:45 »). En livraison, c'est l'heure
  d'arrivée chez le client (heure de préparation = arrivée - trajet) ; en
  retrait ou sur place, l'heure de retrait ou de service.
- `confirmed_time` modifié plus tard (même statut ou statut suivant) : heure
  mise à jour et message au client « Petit changement pour ta commande #012 :
  elle sera prête vers 20:05 » (dans la fenêtre de 24 h WhatsApp ; texte
  modifiable par le restaurant).
- Commande acceptée depuis AkilAI : `confirmed_time` envoyé dans le PATCH
  (heure de retrait, de service ou de livraison selon le mode).

## Point de vente : horaires, temps de préparation, pause

`GET /location` à la connexion, à chaque callback `location.update` et sur
« Relire depuis HubRise » : `opening_hours` (avec `cutoff_time`),
`preparation_time`, `order_acceptance`. Affichés dans Réglages → Connexions ;
avec « Suivre les horaires de la caisse », l'établissement prend les horaires
de commande, le temps de préparation (+ `extra_preparation_time` en mode
`busy`) et la pause (`paused`, jusqu'à `resume_at`) de la caisse. AkilAI
n'écrit jamais le point de vente chez HubRise.

## Statuts et modifications venant de la caisse

`accepted`, `in_preparation`, `awaiting_collection`, `in_delivery`,
`completed` → statut AkilAI et message au client ; `cancelled` et `rejected`
→ commande refusée, client prévenu, remboursement automatique si elle était
payée en ligne. Le message du restaurant sert à choisir le texte envoyé
(affluence, rupture avec bouton « Voir le menu », fermeture avec l'heure de
réouverture, sinon motif libre), jamais recopié tel quel. La doc HubRise ne
définit aucun champ « message pour le client » : AkilAI lit, dans l'ordre,
`custom_fields.epos.rejection.cause` (convention EPOS), `seller_notes`, puis
un champ personnalisé dont le nom évoque un message ou un motif. Au test du
29/12 (#021, « Rejetée » dans OrderLine), aucun de ces champs n'était rempli :
le client a reçu le refus au motif libre. Chaque refus de la caisse est
journalisé (`[hubrise] Commande refusée dans la caisse` : message trouvé ou
non, noms des champs personnalisés présents) pour repérer le champ utilisé
par OrderLine. Articles ajoutés ou retirés (`deleted`),
total, `seller_notes` : résumé « Modifiée dans la caisse » sur la carte de la
commande. L'identifiant HubRise de chaque commande est affiché sur sa carte.

## Paiements et clients

Doc Orders : la somme des paiements doit égaler le total, sinon l'écart va
dans `payment_discrepancy` ; sans paiement, la commande est non payée. Le
guide demande au moins un paiement par commande. Au test du 29/12, #021 et
#022 (« À régler à la livraison ») portaient un paiement du montant total et
OrderLine les affichait « Payé ». Désormais :

| Moyen | Paiement envoyé |
|---|---|
| En ligne, confirmé | `name` « En ligne (carte) », `ref` `AKILAI_STRIPE`…, `amount` = total, `info.transaction_id` + `provider` |
| À la livraison (espèces ou carte : AkilAI ne les distingue pas) | `name` « À régler à la livraison (non payé) », `ref` `AKILAI_LIVRAISON`, `amount` 0 |
| Sur place / au retrait | `name` « À régler sur place (non payé) », `ref` `AKILAI_SUR_PLACE`, `amount` 0 |
| Lien de paiement du restaurant | `name` « Lien de paiement du restaurant (non payé) », `ref` `AKILAI_LIEN`, `amount` 0 |
| Marquée « Payée » dans AkilAI avant l'envoi | même `ref`, nom « … (réglé) », `amount` = total |

Le moyen de paiement reste visible dans la caisse, et `payment_discrepancy`
= total = reste à encaisser. Le champ `type` est obsolète et n'est jamais
envoyé.
Clients : `POST /customer_lists/:id/customers` à la première commande, `PATCH`
juste avant chaque commande, `customer_id` dans la commande, anonymisation sur
demande. Aucun catalogue n'est envoyé vers HubRise : la caisse reste la
référence.

---

# État des lieux par rapport au guide (29/12/2026)

| Point du guide | État |
|---|---|
| Connexion au niveau point de vente, portée minimale | Fait (`inventory.read` en plus, justifié ci-dessus) |
| Callback actif `order.update` | Fait (+ `inventory`, `location`, `catalog` en import auto) |
| Affichage compte, point de vente, catalogue, liste de clients (noms + ID), déconnexion simple | Fait (Réglages → Connexions) |
| ID HubRise des commandes gardés et affichés, `private_ref` | Fait (ID affiché sur la carte depuis le 29/12) |
| Ref codes, options identiques séparées, au moins un paiement, heures dans le fuseau, `expected_time` futur ou nul | Fait |
| Clients créés / mis à jour / rattachés / anonymisés | Fait |
| Commande envoyée après confirmation du paiement en ligne | Fait |
| Statuts reçus + alerte `new` > 5 min | Fait |
| Import du catalogue automatique ou manuel au choix | Fait |
| `confirmed_time` renvoyé au client | **Corrigé le 29/12** : seule la première heure était prise, et en livraison le trajet était ajouté une deuxième fois |
| Horaires et temps de préparation lus depuis HubRise | **Ajouté le 29/12** |
| Modifications de commande faites dans la caisse | **Ajouté le 29/12** (résumé sur la carte) |
| Paiement : `info` avec l'identifiant de transaction, pas de `type` | **Ajusté le 29/12** |

# Scénario de test reproductible avec OrderLine

Prérequis : l'établissement de démonstration (son propre numéro WhatsApp
français, jamais le +221 ni le +33), HubRise connecté (Réglages → Connexions),
« Envoyer les commandes à la caisse » coché, menu importé depuis HubRise,
OrderLine ouvert sur le même point de vente.

1. **Horaires** : dans HubRise, mettre des horaires d'ouverture et un temps de
   préparation (ex. 15 min) sur le point de vente. Dans AkilAI, Réglages →
   Connexions → « Relire depuis HubRise » puis cocher « Suivre les horaires de
   la caisse ». Attendu : horaires et préparation affichés, établissement mis à
   jour.
2. **Commande WhatsApp** : depuis un téléphone de test, écrire « Je veux
   commander » au numéro du restaurant, choisir à emporter, ajouter deux plats
   dont un avec option, confirmer. Attendu : la commande apparaît dans
   OrderLine en quelques secondes (statut `new`), avec ref codes, client et
   paiement ; sur l'écran Commandes d'AkilAI : « Envoyée à la caisse » +
   identifiant HubRise.
3. **Acceptation avec heure** : dans OrderLine, accepter la commande en
   choisissant une heure (ex. dans 25 min). Attendu sur WhatsApp : « on a lancé
   la préparation… Elle sera prête vers HH:MM » avec l'heure choisie ; carte
   AkilAI : « retrait confirmé par la caisse à HH:MM ».
4. **Changement d'heure** (si OrderLine le permet) : modifier l'heure.
   Attendu : « Petit changement pour ta commande… ».
5. **Prête puis terminée** : passer la commande à « Prête » puis « Terminée »
   dans OrderLine. Attendu : « Ta commande est prête, tu peux venir la
   récupérer ! ».
6. **Rupture** : dans l'onglet Inventaire d'OrderLine, mettre un plat à 0.
   Attendu en quelques secondes : plat indisponible dans le menu WhatsApp (menu
   ou « Je veux commander ») ; le remettre en stock le fait revenir.
7. **Refus par la caisse** : passer une deuxième commande (paiement à la
   livraison) ; dans OrderLine, vérifier qu'elle n'est pas affichée « Payé »
   (reste à encaisser = total), puis la passer en « Rejetée » avec un
   « Message pour le client » (ex. « Trop de commandes en ce moment »).
   Attendu : commande « Refusée » dans AkilAI, message au client « Désolé
   [prénom], je ne peux pas prendre ta commande #… tout de suite : j'ai trop
   de commandes en ce moment 😔… ». Avec « Plus de Burger Royal » : texte de
   rupture + bouton « Voir le menu ». Sans message : « Désolé [prénom], je ne
   peux pas prendre ta commande #… cette fois-ci 😔 ». Payée en ligne :
   remboursement automatique annoncé dans le même message.
8. **Livraison** (facultatif) : refaire 2-3 en livraison. Attendu : l'heure
   annoncée est l'heure choisie dans OrderLine, sans trajet ajouté.

# Avant de demander l'audit : journaux propres

1. Côté menu, rien à envoyer : la caisse reste la source du catalogue ; vérifier
   que l'import est en mode voulu (automatique conseillé).
2. Dans Réglages → Connexions, toucher « Relire depuis HubRise » une fois
   (réenregistre le callback avec `location.update` pour la connexion déjà
   existante).
3. Supprimer ou terminer dans OrderLine les vieilles commandes de test restées
   `new` (elles déclenchent l'alerte des 5 minutes et salissent les journaux).
4. Dérouler le scénario ci-dessus en entier, sans commande abandonnée, en
   terminant ou annulant chaque commande.
5. Vérifier dans les journaux HubRise du compte 1ykxg : `POST /callback`,
   `GET /location`, `POST /customer_lists/:id/customers` puis `PATCH`,
   `POST /location/orders` avec `customer_id` et `payments`, `PATCH` de statut
   avec `confirmed_time` quand la commande est acceptée dans AkilAI, réponses
   200 au callback, aucun 4xx répété.
6. Demander l'audit seulement après ce passage propre.
