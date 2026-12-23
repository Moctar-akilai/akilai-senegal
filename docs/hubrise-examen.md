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

`order: ["update"]`, `inventory: ["update", "patch"]`, plus `catalog: ["update"]`
quand le restaurant a choisi l'import automatique du catalogue.

## Ref codes

- Menu importé de HubRise : le `sku_ref` de chaque produit, le `ref` de chaque
  option, de la charge de livraison et de la charge « service » sont gardés et
  renvoyés dans chaque commande ; les produits sans ref sont signalés à l'import.
- Menu géré dans AkilAI : chaque plat, option et formule a un champ facultatif
  « Référence caisse » renvoyé comme ref. L'écran Connexions liste les éléments
  sans référence et recommande d'importer le menu depuis HubRise.
- Commande refusée par la caisse (`rejected`) ou impossible à transmettre :
  alerte immédiate à l'équipe (notification + carte rouge sur l'écran
  Commandes) et message au client : « le restaurant confirme ta commande
  manuellement ».

## Commandes

Envoyées à la validation, après confirmation du paiement si le client paie en
ligne ; toujours au moins un paiement (« À régler sur place / à la livraison »
sinon) ; heures dans le fuseau du point de vente ; `expected_time` futur ou
absent (« dès que possible ») ; options identiques en objets séparés
(`quantity: 1`) ; `private_ref` = identifiant AkilAI de la commande ; alerte si
une commande reste `new` plus de 5 minutes pendant les heures d'ouverture.

## Limites et images

500/min, 2 500/h, 10 000/jour : catalogue relu au plus une fois par minute ;
429 → pause selon `Retry-After` (60 s par défaut), aucun appel non urgent
pendant la pause. Aucune image échangée avec HubRise ; photos du menu ≤ 1 Mo.
