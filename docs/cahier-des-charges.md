# Cahier des charges — AkilAI Social

Dec 5, 2026 · @Mohamed

AkilAI Sénégal devient la plateforme qui centralise toute la relation client et la présence sur les réseaux sociaux d'une entreprise : un seul assistant IA répond sur tous les canaux, les publications sont planifiées au même endroit, et ceux qui le souhaitent sont accompagnés par l'IA pour leur stratégie.

Ce document sert de référence pour développer la plateforme : il décrit ce qui existe déjà, ce qu'il faut construire, les règles à respecter et l'ordre de développement. Chaque phase sera découpée en prompts pour Claude Code.

## Contexte et état d'avancement

Toutes les validations Meta et Twilio pour WhatsApp sont obtenues ; il reste à coder et tester l'inscription des clients (Embedded Signup) avant de brancher les premiers comptes.

**Entité et statut**

- Entité juridique : NEOSEN GROUP SAS (Dakar, Sénégal), qui exploite la marque AkilAI. Site : akilai.fr (mentions légales au nom de NEOSEN GROUP SAS).
- Entreprise vérifiée par Meta le 9 novembre 2026.
- App Meta approuvée (permissions whatsapp\_business\_messaging et whatsapp\_business\_management, accès avancé) : AkilAI est **WhatsApp Tech Provider**, connecté à Twilio par une Partner Solution active.
- Profil Twilio Trust Hub de NEOSEN GROUP SAS approuvé le 14 octobre 2026.

**Identifiants (aucun n'est secret ; les clés et jetons restent dans les variables d'environnement Vercel)**

| Élément | Valeur |
| --- | --- |
| Portefeuille business Meta (vérifié) | 1286700383352730 |
| App Meta « AkilAI » (WhatsApp uniquement, mode Live) | 26979608948403278 |
| Configuration Embedded Signup | 1873346594019418 |
| Partner Solution « AkilAI <> Twilio » | 1188662563624465 |
| Compte WhatsApp (WABA) d'AkilAI | 2360715844684737 |
| Numéro WhatsApp d'AkilAI (Sender Twilio) | +33 7 58 73 44 84 |
| Compte WhatsApp de test de l'app | 1553294126821177 (numéro +1 555 136 5892) |
| Compte Twilio (Account SID) | dans la variable d'environnement TWILIO_ACCOUNT_SID (Vercel) |

**Configuration Embedded Signup** : variante « Inscription intégrée WhatsApp », produit WhatsApp Cloud API uniquement, token de 60 jours, permissions whatsapp\_business\_management et whatsapp\_business\_messaging. Le token sert uniquement pendant l'inscription ; ensuite tout passe par les API Twilio.

**Un sous-compte Twilio par client (consigne Twilio, 8 déc. 2026) :** à la fin de l'Embedded Signup, la plateforme crée un sous-compte Twilio pour le client s'il n'en a pas encore, puis enregistre son numéro WhatsApp comme Sender dans ce sous-compte avec l'API Senders (sender\_id « whatsapp:+numéro », waba\_id reçu de l'inscription).

- Pourquoi : consommation séparée par client (facturation et crédits plus simples), un problème sur un client ne touche pas les autres ; tout reste facturé sur le compte principal NEOSEN.
- Stockage par client : SID du sous-compte, SID du Sender, numéro, waba\_id, phone\_number\_id, statut du Sender (affiché dans le dashboard). Pas d'auth token de sous-compte en base sauf nécessité, et alors chiffré, jamais loggé ni envoyé côté client.
- Webhook entrant du Sender vers la route WhatsApp existante, avec vérification de la signature Twilio (gérer le cas des requêtes venant d'un sous-compte).
- Routage inchangé par le numéro « To » ; les réponses partent via le sous-compte du client.
- Le numéro d'AkilAI (+33 7 58 73 44 84) reste sur le compte principal.

**Stack et environnements**

- Code : dépôt GitHub Moctar-akilai/akilai-senegal (Next.js).
- Hébergement : Vercel, projet akilai-senegal (équipe Akilai).
- Base de données : Supabase, projet akilai-senegal. Plan gratuit limité à 2 projets actifs et mise en pause après 7 jours d'inactivité : passage au plan Pro à prévoir avant d'avoir des clients en production.
- IA : OpenAI (GPT-4o pour l'assistant, Whisper pour les vocaux) ; tester ElevenLabs Scribe pour la transcription des vocaux en wolof.
- WhatsApp : Twilio (Senders, webhooks), coexistence avec l'app WhatsApp Business des clients.
- Règle Supabase depuis le 30 octobre 2026 : toute nouvelle table du schéma public doit recevoir ses GRANT explicites et la RLS dans la même migration.

**Déjà construit dans AkilAI Sénégal**

- Dashboard client : Vue d'ensemble, Messages (bulles et audio), Assistants (prompt, ton, langue, outils activables), Programmation, Intégrations (Notion avec mapping CRM, Google Calendar en OAuth avec prise, report et annulation de rendez-vous par l'assistant), Agenda, CRM, Tickets, Notifications, Mes factures.
- Plusieurs assistants par compte, limite fixée depuis le backoffice.
- Backoffice admin (/admin) : clients, support et tickets, facturation et paiements, CRM commercial (pipeline Kanban), finances (MRR, marge, LTV/CAC).
- Premier client réel déjà créé : Youssou Samb.
- Code d'Embedded Signup partiellement écrit, à auditer et compléter.

**Prochaines étapes immédiates**

1. Brancher l'Embedded Signup avec coexistence (prompt Claude Code prêt), puis pour chaque nouveau client : création de son sous-compte Twilio et enregistrement de son numéro comme Sender dans ce sous-compte (complément de prompt prêt).
2. Ajouter le domaine du dashboard dans Meta (Facebook Login for Business → Paramètres : domaines autorisés et URI de redirection).
3. Tester de bout en bout avec un numéro WhatsApp Business autre que celui d'AkilAI : message reçu sur le téléphone et dans AkilAI, réponse de l'assistant visible sur le téléphone, message envoyé depuis le téléphone visible dans AkilAI.
4. Brancher le premier client.

**Règles de la coexistence à communiquer aux clients** : app WhatsApp Business à jour sur leur téléphone, à ouvrir au moins une fois toutes les deux semaines ; les groupes ne passent pas par l'assistant (l'API Groupes est interdite aux numéros WhatsApp Business app) ; les listes de diffusion de l'app sont désactivées et remplacées par les envois groupés d'AkilAI avec modèles approuvés ; messages éphémères, vue unique et position en direct désactivés ; appels gérés sur le téléphone ; historique importable une seule fois à la connexion.

## Vision et périmètre

La promesse : **tout centraliser sur une seule plateforme**. Messageries, commentaires, publications, calendrier, stratégie et statistiques au même endroit, avec **un seul assistant IA** qui répond sur tous les canaux.

La cible va des TPE/PME aux grandes entreprises. Le petit commerçant y trouve un outil simple et, s'il le souhaite, un accompagnement par l'IA. L'entreprise structurée y trouve une plateforme d'équipe : plusieurs utilisateurs, plusieurs marques, circuit de validation et statistiques consolidées.

**Un seul assistant pour tous les canaux.** L'assistant se configure une fois (prompt, ton, langues, outils, connaissances, CRM) et répond partout : WhatsApp, Messenger, Instagram, commentaires. Le canal n'est qu'une porte d'entrée ; seule la mise en forme de la réponse s'adapte aux règles de chaque réseau (longueur, boutons, fenêtre de réponse).

La plateforme réunit cinq modules qui partagent ce même assistant, le même CRM et le même compte :

| Module | Ce qu'il fait | Pour qui |
| --- | --- | --- |
| 1. Boîte de réception unifiée | Tous les messages et commentaires au même endroit, l'assistant unique qui répond, passage de main à un humain, campagnes WhatsApp, automatisations façon ManyChat | Tous les clients |
| 2. Publication et calendrier | Planning visuel, programmation et publication automatique sur plusieurs réseaux, circuit de validation | Tous les clients |
| 3. Accompagnement IA (option) | Stratégie, calendrier proposé, rédaction des posts, visuels générés | Ceux qui le souhaitent, petites structures comme équipes marketing |
| 4. Prospection par agent IA | Trouve des prospects, les contacte par e-mail, qualifie les réponses et prend les rendez-vous ; les échanges arrivent dans la boîte unifiée | Entreprises qui vendent à d'autres entreprises, agences, indépendants |
| 5. Assistant vocal (option) | Le même assistant répond au téléphone et aux appels WhatsApp, prend les rendez-vous et les commandes, transfère à un humain ; chaque appel arrive résumé dans la boîte unifiée | Commerces et services qui reçoivent beaucoup d'appels : restaurants, salons, cliniques, agences immobilières |

WhatsApp reste le premier canal en production. Les autres canaux s'ajoutent par connecteurs, sans réécrire l'assistant ni le CRM.

**Modules à la carte.** Le client choisit les modules qu'il active : un restaurant peut ne prendre que la messagerie, une agence peut prendre la publication et l'accompagnement IA, une entreprise B2B peut ajouter la prospection. Un module non activé n'apparaît pas dans son dashboard.

## Parcours d'accompagnement IA (option)

Ce parcours est proposé aux clients qui veulent être accompagnés ; les autres planifient et publient eux-mêmes avec le module 2. L'utilisateur ne remplit pas de formulaire marketing : il parle de son activité, et la plateforme fait le reste jusqu'à la publication.

1. **Il raconte son idée**, à l'écrit ou en message vocal, en français ou en wolof. Exemple : « Je tiens un restaurant à Dakar, je veux plus de clients le midi, je fais du thiéboudienne et des jus locaux. »
2. **L'IA reformule et complète** avec 3 à 5 questions courtes si besoin : clientèle visée, objectif, ton, réseaux utilisés, fréquence réaliste, photos disponibles.
3. **Elle propose une stratégie d'une page** : objectif principal, 3 à 5 thèmes de contenu (plat du jour, coulisses, avis clients, promotions…), réseaux prioritaires, rythme de publication. Le commerçant valide ou demande des changements en langage naturel.
4. **Elle génère un calendrier** sur 2 ou 4 semaines : pour chaque publication, la date et l'heure, le réseau, le texte, les hashtags et le visuel prévu.
5. **Elle prépare les visuels** : photos du commerçant retouchées et recadrées en priorité, sinon images générées par fal.ai, déclinées au format de chaque réseau.
6. **Le commerçant valide** le calendrier entier ou post par post. Il peut modifier un texte, regénérer une image, déplacer une date par glisser-déposer ou supprimer un post.
7. **Tout se publie automatiquement** aux dates prévues. Exception : TikTok demande une confirmation par publication, envoyée en notification (WhatsApp ou dans l'app).
8. **Bilan et ajustement** (phase ultérieure) : chaque fin de période, l'IA résume les résultats et propose le calendrier suivant en tenant compte de ce qui a marché.

À tout moment, le commerçant peut reprendre la main : écrire lui-même un post, ajouter une publication hors calendrier ou mettre la publication automatique en pause.

## Module 1 — Boîte de réception unifiée et automatisations

Toutes les conversations arrivent dans une seule liste, quel que soit le canal, et c'est le même assistant qui répond partout : une seule configuration (prompt, ton, langues, outils, base de connaissances), un seul CRM, un seul historique par client.

**Canaux, par ordre d'arrivée :**

- WhatsApp (en production, coexistence via Twilio)
- Messenger (messages privés des Pages Facebook)
- Instagram : messages privés
- Commentaires Facebook et Instagram
- LinkedIn : commentaires sur les posts d'une page, si LinkedIn valide l'accès
- TikTok : en attente d'ouverture de l'API de messagerie
- YouTube : commentaires sous les vidéos et les Shorts (YouTube n'a pas de messagerie privée)
- E-mail : l'adresse publique de l'entreprise (contact@entreprise.com, bonjour@…) connectée par Gmail / Google Workspace, Outlook / Microsoft 365 ou IMAP/SMTP pour les autres hébergeurs (OVH, Zimbra…). Les e-mails reçus arrivent dans la boîte unifiée et l'assistant y répond depuis la même adresse, avec les mêmes règles que les autres canaux.

**Fonctions de la boîte :**

- Vue par conversation avec l'icône du canal, filtres par canal, statut (ouvert, en attente, résolu) et étiquettes.
- Passage de main à un humain : l'assistant transfère la conversation à un membre de l'équipe quand il ne sait pas répondre, quand le client demande à parler à quelqu'un, ou sur les sujets définis comme sensibles (réclamation, remboursement, gros montant). L'équipe est prévenue (notification dans le dashboard et, en option, sur WhatsApp), l'IA se met en pause sur cette conversation et reprend quand l'humain la clôt. Un bouton permet aussi de couper ou de relancer l'IA à la main.
- Fiche contact unique : un même client vu sur WhatsApp et Instagram est rattaché au même contact CRM quand c'est possible (numéro, nom, rapprochement manuel).
- Historique complet, notes internes, assignation à un membre de l'équipe.

**Comment l'assistant répond :** par défaut, l'assistant répond à **tous** les messages, sur tous les canaux activés, sans mot-clé : il comprend la demande et répond avec sa configuration et ses outils. Les automatisations ci-dessous sont des **règles optionnelles** qui complètent l'assistant quand l'utilisateur veut un comportement précis et toujours identique (une campagne marketing, un jeu concours, une réponse imposée). Quand une règle se déclenche, elle passe avant la réponse libre de l'assistant ; sinon, l'assistant répond normalement.

**Automatisations optionnelles façon ManyChat :**

- Mots-clés : un message contenant « prix », « menu » ou « horaires » déclenche une réponse ou un scénario.
- Commentaire vers message privé : un commentaire sous un post déclenche une réponse publique courte et un message privé (une seule réponse privée par commentaire, règle Meta).
- Scénarios simples : suite de messages avec boutons, collecte d'informations (nom, date, commande), puis enregistrement dans le CRM ou l'agenda.
- Relances : uniquement avec un modèle de message approuvé hors de la fenêtre de 24 heures (WhatsApp) ; pas de relance hors fenêtre sur Messenger et Instagram, sauf exceptions prévues par Meta.

**Campagnes WhatsApp :** envoi d'un message à une liste de contacts (promotion, nouveauté, rappel, relance de panier ou de crédit).

- Uniquement avec un modèle de message approuvé par Meta (catégorie marketing ou utilitaire) et uniquement aux contacts qui ont donné leur accord (opt-in enregistré dans le CRM, avec date et source).
- Ciblage par étiquettes, segments CRM ou import de liste ; variables personnalisées (prénom, montant, date).
- Programmation à une date et une heure, envoi progressif pour respecter les limites de messages de Meta (250, puis 2 000 destinataires par 24 h au départ).
- Désinscription en un mot (« STOP ») : le contact passe en liste d'exclusion et ne reçoit plus de campagnes.
- Statistiques : envoyés, délivrés, lus, réponses, désinscriptions. Les réponses arrivent dans la boîte unifiée et l'assistant les traite comme les autres messages.
- Le coût des messages de campagne est facturé par Meta à chaque envoi : il est décompté en crédits et affiché avant l'envoi.

**Suivi des publicités « clic vers WhatsApp / Messenger / Instagram » :** quand un client arrive par une publicité Meta, la conversation est marquée avec la publicité d'origine (identifiant et nom de la pub, transmis par Meta dans le premier message). Le dashboard montre combien de conversations, de rendez-vous et de ventes chaque publicité a apportés. Ce suivi prépare un futur module Meta Ads (création des campagnes et pixel), pas encore inclus.

## Module 2 — Publication et calendrier

Le commerçant voit et contrôle toutes ses publications dans un calendrier, et la plateforme publie à l'heure prévue sans qu'il ait à se connecter.

**Réseaux de publication :** Facebook (Page), Instagram (compte professionnel), TikTok, LinkedIn (profil personnel d'abord, page entreprise si l'accès est validé), YouTube (vidéos et Shorts : titre, description, miniature, publication programmée native).

**Calendrier :**

- Vues mois, semaine et liste ; filtre par réseau.
- Glisser-déposer pour changer la date d'un post.
- Statuts : brouillon, à valider, planifié, en cours de publication, publié, échec, en attente de confirmation (TikTok), annulé.
- Code couleur par réseau et par thème de contenu.

**Éditeur de publication :**

- Un texte commun, puis une version adaptée par réseau (longueur, hashtags, ton plus pro sur LinkedIn).
- Médias : photo, carrousel, vidéo ; import depuis le téléphone ou la bibliothèque ; génération IA.
- Aperçu fidèle par réseau (rendu fil Instagram, story, post Facebook…).
- Choix de la date ou « meilleur moment » suggéré.

**Publication automatique :**

- Une tâche planifiée vérifie chaque minute les posts dus et les publie via l'API de chaque réseau.
- En cas d'échec : 3 nouvelles tentatives espacées, puis statut « échec » et alerte au commerçant avec la raison en clair (jeton expiré, format refusé…).
- Lien vers le post publié et récupération des premières statistiques (portée, réactions, commentaires).

**Bibliothèque de médias :** toutes les images et vidéos du compte, avec étiquettes (produit, ambiance, promotion) pour que l'IA réutilise les vraies photos du commerçant.

## Module 3 — Accompagnement IA (option)

Module optionnel, activable par compte : l'IA transforme quelques phrases en stratégie, calendrier, textes et visuels prêts à publier, et l'utilisateur garde toujours la validation finale. Il sert autant au petit commerçant qui débute qu'à une équipe marketing qui veut gagner du temps sur la production.

**Profil de marque (créé à l'onboarding, modifiable) :** activité, ville et quartier, produits ou services phares, clientèle visée, ton (chaleureux, premium, humoristique…), langues (français, wolof, mélange), couleurs et logo, réseaux connectés, contraintes (jours de fermeture, sujets à éviter).

**Génération :**

- Stratégie : objectif, thèmes de contenu, rythme par réseau, en une page lisible.
- Calendrier : liste de posts datés avec réseau, thème, texte, hashtags et description du visuel.
- Textes : adaptés à chaque réseau, avec appel à l'action vers WhatsApp quand c'est pertinent (« Commandez sur WhatsApp »), ce qui relie la publication à la boîte de réception.
- Moteur texte : OpenAI (déjà utilisé par l'assistant).

**Visuels :**

1. Priorité aux vraies photos du commerçant : recadrage, retouche légère, ajout du logo ou d'un bandeau texte.
2. Sinon, génération par fal.ai à partir de la description du visuel et du profil de marque (couleurs, style).
3. Les images générées servent aux visuels d'ambiance, d'annonce ou de promotion ; on évite de représenter un produit précis (un plat, un article) qui ne ressemblerait pas au vrai.
4. Option vidéo (phase ultérieure) : courte vidéo animée à partir d'une image pour TikTok, Reels et stories, plus coûteuse.

**Formats produits automatiquement pour chaque visuel :**

| Usage | Format | Taille en pixels |
| --- | --- | --- |
| Instagram et Facebook, fil | 4:5 | 1080 × 1350 |
| Instagram et Facebook, carré | 1:1 | 1080 × 1080 |
| Stories, Reels, TikTok | 9:16 | 1080 × 1920 |
| LinkedIn et lien Facebook | 1,91:1 | 1200 × 628 |

Le recadrage garde le sujet au centre et laisse une marge de sécurité pour le texte ajouté (les interfaces des stories et de TikTok masquent le haut et le bas).

## Module 4 — Prospection par agent IA

L'agent trouve des prospects, leur écrit, relance, qualifie les réponses et prend les rendez-vous ; la boucle commerciale est complète : prospection, conversation dans la boîte unifiée, qualification par l'assistant, rendez-vous dans l'agenda, suivi dans le CRM.

**Parcours :**

1. **Cible** : l'utilisateur décrit son client idéal en langage naturel (secteur, ville ou pays, taille, signaux). Exemple : « Restaurants et salons de coiffure à Dakar, sans site web ou avec peu d'avis Google. »
2. **Recherche** : l'agent collecte des entreprises à partir de données professionnelles publiques (Google Maps via Apify, annuaires, sites web, pages publiques).
3. **Enrichissement** : site, e-mail professionnel, téléphone, réseaux, note et nombre d'avis, présence en ligne ; dédoublonnage avec les contacts déjà connus.
4. **Scoring** : note de 1 à 10 selon l'adéquation à la cible et les signaux d'intérêt, avec la raison en une phrase.
5. **Message personnalisé** : l'IA rédige un premier e-mail adapté au secteur et aux points visibles du prospect, plus 2 relances.
6. **Validation** : l'utilisateur valide la campagne (échantillon de messages, volume, dates) avant tout envoi.
7. **Séquence** : envoi J0, relances J+3 et J+7, arrêt automatique dès qu'un prospect répond, se désinscrit ou que l'e-mail rebondit.
8. **Réponses** : elles arrivent dans la boîte unifiée ; l'assistant les classe (intéressé, pas maintenant, pas intéressé, désinscription), répond aux questions et propose un créneau dans l'agenda.
9. **Suivi** : chaque prospect devient une fiche CRM avec son statut dans le pipeline.

**Canaux et règles :**

| Canal | Usage dans le module | Règle |
| --- | --- | --- |
| E-mail | Canal principal de prospection automatisée | B2B uniquement, message lié à l'activité du destinataire, lien de désinscription, source des données indiquée |
| LinkedIn | Mode assisté : l'IA prépare l'invitation ou le message, l'utilisateur l'envoie lui-même | Pas d'automatisation des envois : contraire aux conditions de LinkedIn, risque de restriction du compte |
| WhatsApp | Uniquement pour les prospects qui ont donné leur accord (réponse à un e-mail, formulaire, QR code, publicité Click-to-WhatsApp) | Jamais de message WhatsApp à froid : interdit par Meta, dégrade la qualité du numéro et met en danger le statut Tech Provider |
| Téléphone | Numéro affiché sur la fiche pour un appel manuel | — |

**Délivrabilité des e-mails :**

- Envois depuis des **domaines dédiés à la prospection** (par exemple un domaine proche de celui du client), jamais depuis son domaine principal.
- SPF, DKIM et DMARC configurés ; préchauffage progressif des boîtes ; volume limité par boîte et par jour (ordre de grandeur : quelques dizaines d'e-mails).
- Les services d'e-mails transactionnels (dont Resend) interdisent en général la prospection à froid dans leurs conditions : utiliser des boîtes dédiées (Google Workspace, Zoho…) ou un service spécialisé dans l'e-mail de prospection, à choisir avant le développement. L'agent de prospection interne existant utilise Resend : à revoir.
- Liste de suppression globale par compte : une personne désinscrite n'est plus jamais contactée.

**Tableau de bord du module :** prospects trouvés, envoyés, ouverts, réponses, intéressés, rendez-vous pris, clients signés ; par campagne et par période.

**Base existante :** un agent de prospection a déjà été construit pour AkilAI (Apify, scoring, séquences J0/J+3/J+7, Airtable, fonctions Netlify). Il peut servir de référence pour la logique, mais le module doit être réécrit dans la nouvelle plateforme (Supabase, Vercel). En attendant, cet agent sert à trouver les premiers clients d'AkilAI.

## Module 5 — Assistant vocal (option)

Le même assistant que sur les messageries répond aussi à la voix. Il a la même configuration, les mêmes informations sur l'entreprise, les mêmes outils (agenda, commandes, CRM) : le client ne configure rien deux fois.

**Canaux :**

- Appels téléphoniques classiques sur un numéro dédié fourni par AkilAI, ou par renvoi d'appel depuis le numéro existant de l'entreprise (renvoi si occupé, si pas de réponse, ou permanent).
- Appels WhatsApp reçus sur le numéro connecté, si l'API d'appels WhatsApp Business est disponible pour le pays et le compte.

**Ce que fait l'assistant au téléphone :**

- Décroche, se présente comme l'assistant de l'entreprise, comprend la demande et répond : horaires, prix, disponibilités, suivi de commande.
- Prend un rendez-vous ou une commande directement dans l'agenda ou le CRM, puis envoie la confirmation par WhatsApp ou SMS.
- Transfère l'appel à un humain (numéro de l'équipe) quand le client le demande ou quand il ne sait pas répondre ; si personne ne décroche, il prend un message.
- Chaque appel arrive dans la boîte unifiée sous forme de conversation : résumé, transcription complète, enregistrement audio si activé, actions réalisées.
- Appels sortants (rappel d'un rendez-vous, rappel d'un client qui a laissé un message) uniquement vers des contacts qui ont donné leur accord.

**Langues :** français dès le départ ; wolof à tester (compréhension et voix) avant de le proposer ; détection automatique de la langue de l'appelant quand c'est possible.

**Réglages dans le dashboard :** voix (choix parmi quelques voix), message d'accueil, horaires où l'assistant décroche, numéros de transfert, sujets à transférer obligatoirement, durée maximale d'un appel.

**Technique :** moteur vocal temps réel à choisir après tests (Vapi, ElevenLabs Conversational AI ou OpenAI Realtime). La téléphonie passe par une **couche d'abstraction** (un connecteur « opérateur ») : le code est développé et testé avec un numéro Twilio de test, puis on branche plus tard Twilio, un fournisseur SIP ou un opérateur local sans réécrire l'assistant. Nouvelle table d'appels (durée, coût, transcription, résumé, enregistrement, contact, issue, opérateur). Les minutes d'appel sont décomptées en crédits, avec un coût affiché par minute.

**Conformité :** l'assistant annonce au début de l'appel qu'il est une IA ; si l'appel est enregistré, l'appelant en est informé ; les enregistrements suivent les mêmes règles de conservation et de suppression que les messages.

**Décision (8 déc. 2026) :** on développe d'abord le code de l'assistant vocal ; la faisabilité côté opérateurs (numéros sénégalais chez Twilio ou chez Orange, Free, Expresso, coût par minute) est traitée ensuite par Mohamed, sans bloquer le développement. **Restent à trancher :** opérateur retenu, qualité réelle du wolof à l'oral, fournisseur vocal retenu, prix de revient par minute.

## Équipes et entreprises

Pour les entreprises structurées, la plateforme doit fonctionner comme un outil d'équipe, pas comme un compte individuel.

| Besoin | Fonction |
| --- | --- |
| Plusieurs utilisateurs | Invitations par e-mail, un compte par personne |
| Rôles | Administrateur, responsable marketing, community manager, agent support, lecture seule |
| Répartition du travail | Assignation des conversations, files par équipe ou par canal, notes internes |
| Circuit de validation | Rédaction, puis validation par un responsable, puis publication ; historique de qui a validé quoi |
| Plusieurs marques | Plusieurs Pages, comptes Instagram et numéros WhatsApp par compte, chacun avec ses réglages ; l'assistant peut avoir une variante par marque |
| Statistiques consolidées | Temps de première réponse, volume par canal, taux de résolution par l'IA, performance des posts ; exports CSV |
| Contrôle et sécurité | Journal des actions, double authentification, révocation des accès d'un membre |

Les conditions commerciales de ces fonctions seront définies plus tard.

**Mode agence et community managers.** Un community manager indépendant ou une agence gère plusieurs entreprises clientes depuis un seul accès.

- **Espace agence** : un compte agence regroupe plusieurs comptes clients, chacun avec ses propres canaux, son assistant, son CRM, son calendrier et ses données, strictement séparés.
- **Connexion des comptes du client** : deux façons. L'agence connecte elle-même les Pages, comptes Instagram, TikTok et LinkedIn auxquels elle a déjà accès ; ou elle envoie au client un lien d'invitation pour qu'il connecte ses comptes (obligatoire pour WhatsApp, car c'est le client qui valide son numéro).
- **Passage d'un client à l'autre** en un clic, et une **vue consolidée** : messages en attente, posts à valider et alertes de tous les clients.
- **Rôles croisés** : les membres de l'agence ont accès aux clients qu'on leur attribue ; le client peut avoir son propre accès, par exemple pour valider les publications ou suivre les statistiques.
- **Validation par le client** : l'agence prépare le calendrier, le client valide depuis son accès ou par un lien reçu par e-mail ou WhatsApp.
- **Fin de collaboration** : le client peut retirer l'accès de l'agence à tout moment, sans perdre ses données ni ses connexions.

## Règles et limites par réseau

Chaque réseau impose ses propres règles : le produit doit les respecter dès la conception, sinon les validations seront refusées.

| Réseau | Messagerie | Commentaires | Publication | Contraintes clés | Accès |
| --- | --- | --- | --- | --- | --- |
| WhatsApp | Oui | — | — | Fenêtre de 24 h, modèles approuvés au-delà | Obtenu (Tech Provider) |
| Messenger | Oui | — | — | Fenêtre de 24 h, pas de relance hors fenêtre sauf exceptions Meta | Nouvelle app review Meta |
| Instagram | Oui (DM) | Oui, une réponse privée par commentaire | Photos, carrousels, Reels, stories ; comptes pro uniquement | Pas de planification native : la plateforme publie à l'heure ; environ 100 posts API par 24 h | Nouvelle app review Meta |
| Facebook | Via Messenger | Oui, une réponse privée par commentaire | Texte, photo, vidéo, lien ; planification native possible | Pages uniquement, pas de profils personnels | Nouvelle app review Meta |
| TikTok | Non (partenaires agréés uniquement) | Non confirmé | Vidéos et photos | Par défaut, brouillon envoyé dans la boîte de réception TikTok, à finaliser dans l'app ; publication directe en option, uniquement « moi seulement » et compte privé tant que l'audit n'est pas passé (5 utilisateurs par 24 h) | App TikTok + audit (plusieurs semaines) |
| LinkedIn | Non | Pages entreprise, sur validation | Texte, image, vidéo. Profil : app « AkilAI Profil » (Share on LinkedIn, libre-service) ; page entreprise : app « AkilAI » (Community Management API, seule dans son app) | Niveau Development : comptes de test seulement ; statistiques de page seulement (pas de statistiques de profil) | Demande du niveau Standard (vidéo de chaque cas d'usage) |
| YouTube | Non | Oui | Vidéos et Shorts (titre, description, miniature) ; publication programmée native | Quota par projet Google Cloud : 100 envois de vidéos par jour par défaut (compteur à part) et 10 000 unités par jour pour le reste (miniature 50, lectures 1). Le verrouillage en privé des vidéos envoyées par un projet non audité n'existe plus (historique de révision de l'API YouTube, novembre 2026). En mode test de l'écran de consentement : 100 utilisateurs et reconnexion tous les 7 jours | Projet Google Cloud (YouTube Data API v3) + vérification OAuth Google + audit de l'API |

À revérifier au moment de chaque développement : ces règles évoluent souvent, surtout chez TikTok, LinkedIn et YouTube.

## Écrans à construire

Dix-sept écrans couvrent les quatre modules, le travail en équipe et le mode agence ; ils s'ajoutent au dashboard existant (Vue d'ensemble, Assistants, CRM, Agenda, Intégrations…).

| Écran | Contenu principal | Module |
| --- | --- | --- |
| Connexion des comptes | Boutons « Connecter » par réseau, état de chaque connexion, renouvellement des accès | Tous |
| Boîte de réception | Liste des conversations multi-canal, filtres, reprise en main humaine | 1 |
| Automatisations | Règles optionnelles qui complètent l'assistant (il répond à tout sans elles) : mots-clés, commentaire vers message privé, scénarios guidés ; chaque règle s'active canal par canal | 1 |
| Éditeur de scénario | Suite de messages, boutons, conditions simples, aperçu | 1 |
| Calendrier | Vues mois, semaine, liste ; glisser-déposer ; statuts | 2 |
| Éditeur de publication | Texte commun et versions par réseau, médias, aperçus, date | 2 |
| Bibliothèque de médias | Photos et vidéos, étiquettes, import, images générées | 2 |
| Assistant stratégie | Conversation écrite ou vocale pour expliquer son idée, questions de l'IA | 3 |
| Stratégie proposée | Objectif, thèmes, rythme ; boutons Valider et Modifier | 3 |
| Calendrier proposé | Liste des posts générés avec visuels ; validation globale ou post par post ; regénération | 3 |
| Profil de marque | Activité, ton, langues, couleurs, logo, contraintes | 3 |
| Équipe et rôles | Invitations, rôles, marques accessibles par membre, circuit de validation | Entreprise |
| Statistiques | Temps de réponse, volume par canal, résolution par l'IA, performance des posts, exports | Tous |
| Campagnes de prospection | Liste des campagnes, cible décrite en langage naturel, séquence, statistiques, pause et reprise | 4 |
| Prospects | Liste filtrable avec score et raison, fiche prospect, aperçu et validation des messages, liste de suppression | 4 |
| Boîtes d'envoi | Connexion des boîtes et domaines dédiés, état SPF/DKIM/DMARC, préchauffage, volume quotidien | 4 |
| Espace agence | Liste des comptes clients gérés, passage d'un client à l'autre, vue consolidée (messages en attente, posts à valider), invitations des clients | Agences |

Toutes les pages doivent fonctionner sur téléphone : la majorité des commerçants géreront leurs réseaux depuis leur smartphone.

## Architecture technique et données

La stack actuelle d'AkilAI Sénégal reste la base (Next.js sur Vercel, Supabase, OpenAI, Twilio pour WhatsApp) ; on ajoute une couche de connecteurs par réseau et un planificateur.

**Principe des connecteurs :** chaque réseau a un module qui traduit ses messages, commentaires et publications dans un format commun. L'assistant, le CRM, les automatisations et le calendrier ne connaissent que ce format. Ajouter un réseau = ajouter un connecteur.

**Nouvelles tables Supabase (à affiner par Claude Code) :**

| Table | Rôle |
| --- | --- |
| channel\_accounts | Comptes connectés par client et par réseau, jetons chiffrés, date d'expiration, état |
| conversations | Une conversation par contact et par canal, statut, assigné, IA active ou non |
| messages | Messages entrants et sortants au format commun (texte, média, canal, horodatage) |
| comments | Commentaires reçus sous les posts, réponse publique et privée associées |
| automations | Scénarios, déclencheurs (mot-clé, commentaire), canaux, état |
| brand\_profiles | Profil de marque utilisé par l'IA |
| strategies | Stratégies proposées et validées, avec leur période |
| posts | Publications : texte commun, versions par réseau, date, statut, lien publié, statistiques |
| media\_assets | Médias (importés ou générés), formats déclinés, étiquettes, origine IA ou non |
| usage\_counters | Registre des crédits par compte : solde, mouvements, motif, module, coût réel chez le fournisseur |
| prospects | Entreprises trouvées : coordonnées, source des données, score et raison, statut, lien vers le contact CRM |
| campaigns | Campagnes : cible, séquence (étapes, délais, modèles), boîtes utilisées, volume, statut |
| campaign\_steps\_sent | Envois réels par prospect et par étape : date, ouverture, réponse, rebond |
| sending\_mailboxes | Boîtes et domaines d'envoi dédiés, accès chiffrés, limite quotidienne, état du préchauffage |
| suppression\_list | Adresses à ne plus jamais contacter (désinscription, rebond définitif, demande) |

**Planificateur :** une tâche toutes les minutes (cron Vercel ou Supabase) prend les posts « planifié » arrivés à échéance, les publie via le connecteur, met à jour le statut et gère les nouvelles tentatives. Les générations longues (calendrier complet, images) tournent en tâche de fond avec un statut visible.

**Webhooks entrants :** un point d'entrée par fournisseur (Twilio, Meta, TikTok, LinkedIn, YouTube), avec vérification de signature, réponse immédiate et traitement en file d'attente.

**Apps chez les plateformes :**

- App Meta n°1 (existante, 26979608948403278) : WhatsApp uniquement, on n'y touche pas.
- App Meta n°2 (à créer) : Messenger, Instagram (DM, commentaires, publication), Pages Facebook.
- App TikTok : publication.
- App LinkedIn : partage sur profil, puis Community Management si validé.
- Projet Google Cloud : YouTube Data API v3 (publication de vidéos et Shorts, commentaires), dans un projet séparé « AkilAI YouTube » (jamais celui de Google Agenda), avec écran de consentement OAuth vérifié par Google et audit de l'API pour augmenter le quota.

## Crédits et ressources consommables

Les prix, forfaits et quotas seront définis plus tard ; le code doit seulement prévoir de quoi les appliquer sans refonte.

**Principe retenu (à confirmer) : un système de crédits** pour tout ce qui coûte à l'usage chez un fournisseur externe :

- génération d'images et de vidéos (fal.ai) ;
- génération de stratégie et de calendrier complets ;
- recherche et enrichissement de prospects (Apify ou autre) ;
- tout autre outil payant à l'unité ajouté plus tard.

Chaque action affiche son coût en crédits avant d'être lancée (« Générer 3 visuels : 6 crédits »). Le solde est visible dans le dashboard, et une alerte prévient quand il devient faible.

**Ce que le code doit prévoir dès maintenant :**

- un registre des crédits par compte (solde, mouvements, motif, module) ;
- une table de coûts paramétrable depuis le backoffice (coût en crédits de chaque action), sans valeur figée dans le code ;
- un blocage propre quand le solde est insuffisant, avec un message clair ;
- l'enregistrement du coût réel chez le fournisseur pour chaque action, afin de fixer plus tard des prix rentables ;
- la possibilité d'ajouter des quotas par module ou par forfait si on choisit cette voie plutôt que les crédits.

## Conformité et sécurité

La plateforme publie et répond au nom des commerçants : la validation humaine et la protection des accès sont non négociables.

- **Validation avant publication :** rien n'est publié sans que le commerçant ait validé le calendrier ou le post. Un mode « validation post par post » est proposé par défaut au début.
- **Contenus générés par l'IA :** signaler les images réalistes générées par l'IA comme l'exigent Meta et TikTok ; ne pas générer de personnes réelles, de logos de tiers ni de faux avis clients ; filtre de contenu sur les textes et images avant validation.
- **Jetons d'accès :** chiffrés en base, jamais exposés côté navigateur, renouvelés automatiquement, révocables par le client en un clic.
- **Données personnelles :** les messages des clients finaux sont traités pour le compte du commerçant ; durée de conservation définie, suppression sur demande, sous-traitants listés dans la politique de confidentialité (ajouter fal.ai, TikTok, LinkedIn, Google pour YouTube, et pour le géocodage des adresses de livraison : IGN / Géoplateforme (API Adresse de l'État), Geoapify et la fondation OpenStreetMap (Nominatim)).
- **Fidélisation du module Restaurant (R4, migration 056) :**
  - *Avis Google* : un message par commande livrée ou terminée, au plus une fois tous les 30 jours par client, jamais après une commande refusée, annulée, remboursée, signalée en réclamation ou suivie d'un transfert à l'équipe. Même texte pour tous les clients, sans filtre de satisfaction ni contrepartie (règles de Google). Base légale : intérêt légitime de l'entreprise (message de service lié à la commande, modèle utilitaire hors fenêtre). Données gardées dans `restaurant_avis` : commande, contact, date d'envoi, moyen (texte ou modèle), jeton aléatoire du lien et clics (date du premier, nombre) ; aucune note ni contenu d'avis (l'avis est déposé chez Google, que AkilAI ne lit pas). Le lien suivi passe par `app.akilai.sn/api/restaurant/avis/<jeton>` (sans numéro ni nom dans l'adresse, sans référent transmis à Google).
  - *Segments automatiques* (nouveaux clients, habitués, inactifs, gros paniers, par établissement) : profilage simple calculé à la volée sur l'historique des commandes de l'entreprise, sans décision automatisée produisant d'effet juridique ; aucune donnée nouvelle n'est stockée (seuls les critères du segment le sont). Utilisés seulement par l'entreprise pour ses propres campagnes.
  - *Relances* (« Ça fait longtemps ! ») : campagnes marketing soumises aux mêmes règles que les autres : accord marketing `oui` obligatoire, STOP et bouton « Arrêter les promos » respectés et revérifiés à chaque envoi, modèle marketing approuvé par Meta, test et confirmation par l'entreprise, coût en crédits affiché. Commande passée dans les 7 jours après une relance rattachée à la campagne (`restaurant_commandes.campagne_id`) pour la statistique.
  - *Codes promo de relance* : à usage unique par client (vérifié sur ses commandes) et à durée limitée ; gardés dans les réglages de l'établissement, sans lien nominatif avant leur utilisation.
  - *Message de bonne réception (migration 059)* : quand l'entreprise l'active, il remplace la demande d'avis seule : 20 minutes (réglable de 10 min à 24 h) après « livrée » ou « terminée », ou après l'heure d'arrivée estimée si la commande n'est jamais passée en terminée, un seul message par commande, identique pour tous, au ton de l'établissement (« Ta commande est bien arrivée ? S'il y a le moindre souci, réponds-moi ici… »), personnalisable dans Réglages → Expérience → Messages de suivi. Le lien d'avis Google n'y est ajouté que s'il est configuré et qu'aucun avis n'a été demandé au client depuis 30 jours ; sans lien, la phrase qui le contient est retirée. Mêmes exclusions que la demande d'avis (refus, annulation, remboursement, réclamation, transfert). Hors fenêtre de 24 h : le modèle d'avis s'il est permis, sinon rien. La réponse du client est lue pendant 48 h : un problème signalé (« il manque… », « froid », « pas reçu »…) marque la commande « Réclamation », transfère la conversation à l'équipe et la prévient (notification `reclamation_commande`) ; aucune réponse n'est filtrée selon la satisfaction.
  - *Réclamations (migration 060)* : chaque établissement choisit dans Réglages → Expérience → Réclamations : « Par l'équipe » (par défaut : excuses, réclamation enregistrée, transfert, assistant en pause), « Mixte » (l'assistant demande ce qui s'est passé, les plats concernés et une photo si utile, confirme au client que l'équipe revient vers lui, puis transfère avec un résumé sur la carte de la commande et dans la notification) ou « Par l'assistant » (même recueil, puis geste choisi par le restaurant pour ce type de problème : code de réduction en montant ou en pourcentage plafonné, plat offert ou livraison offerte à la prochaine commande, plafond par geste et un geste par client sur une période, 30 jours par défaut). Le geste accepté devient un code personnel à usage unique et à durée limitée, appliqué tout seul à la commande suivante du client dans l'établissement ; l'équipe est toujours notifiée avec le résumé et le geste. Toujours à l'équipe, quel que soit le mode : réaction allergique, malaise ou intoxication, client très mécontent, insultes, menace d'avis négatif ou de recours, plafond ou limite dépassés, geste refusé, demande de remboursement (jamais automatique ; commande payée en ligne → « À rembourser »). Tout ce que le client lit est écrit par le serveur : l'IA ne peut ni inventer un geste ni promettre un remboursement. La réclamation reste enregistrée (type, plats, mots du client, nombre de photos, geste, motif du transfert) et bloque la demande d'avis Google. Statistiques : réclamations par type, gestes accordés et leur coût estimé, part traitée sans l'équipe.
  - *Réclamations vérifiées (migration 061, après le test réel du 23/12 à 21:11)* : comme sur les applications de livraison, l'assistant affiche les articles de la commande concernée et le client choisit ceux qui posaient problème ; un article cité qui n'est pas dans la commande est signalé poliment (« Je ne vois pas de boisson dans ta commande #006 : 1 × Burger Royal. ») sans aucun geste, et la conversation passe à l'équipe si le client insiste. Le geste est plafonné au prix des articles concernés (et au plafond du restaurant) ; « plat offert » offre l'article concerné. Photo obligatoire pour un problème de qualité ou une erreur de commande, sinon l'équipe. Réglage « Valider les gestes avant envoi » (activé par défaut) : le client est informé que sa demande est transmise, l'équipe voit le dossier (articles, photo, geste proposé, historique) en tête de l'écran Commandes, valide ou refuse d'un clic, puis le client est prévenu ; rappel à l'équipe sans validation après un délai réglable (30 minutes par défaut). Au-delà de 2 réclamations sur 90 jours pour un même client (réglable), transfert systématique avec l'historique. Un code accordé peut être annulé tant qu'il n'a pas servi.
  - *Conservation* : mêmes durées que les commandes et les conversations de l'entreprise ; suppression d'un contact → ses demandes d'avis détachées de lui (contact mis à null), suppression d'une commande → sa demande d'avis supprimée, droit d'opposition aux messages marketing par STOP à tout moment, droit d'opposition au profilage sur demande auprès de l'entreprise.
- **Mémoire client (migration 057, tous modules, utilisée d'abord par le module Restaurant) :**
  - *Ce qui est gardé* (`contacts.memoire`, sur la fiche du contact, visible par l'entreprise dans « Retenu par l'assistant ») : la dernière adresse de livraison confirmée par le client, les allergies et préférences qu'il a dites lui-même (« allergique aux arachides », « sans oignon » ; 10 au plus, texte court), l'origine du nom (profil WhatsApp ou réponse du client) et la date d'une éventuelle demande d'oubli. Rien n'est déduit ni inféré : seules les paroles du client sont gardées.
  - *Nom* : le nom de profil WhatsApp pré-remplit le nom du contact seulement s'il ressemble à un prénom (pas un emoji seul, ni « Maman », ni un numéro) et si le contact n'a pas encore de nom ; sinon le prénom est demandé une seule fois, au récapitulatif. Il apparaît sur la commande transmise à l'établissement, à HubRise et à la caisse.
  - *Usage* : proposer l'adresse habituelle et la commande habituelle (dernière commande valide, refaite avec le menu et les prix du jour) ; rappeler les allergies et préférences à l'assistant, et ajouter les allergies en remarque de la commande. Les allergies sont des données de santé dites par le client : elles servent uniquement à sa propre commande, ne sont jamais utilisées pour des segments ni des campagnes, et l'assistant ne garantit jamais l'absence d'allergène au-delà des informations du menu (sinon transfert à l'équipe).
  - *Droit à l'effacement par le client lui-même* : « oublie mes informations » (ou « supprimez mes données », « forget my data ») efface immédiatement l'adresse, les préférences, la commande habituelle et le résumé des échanges (les commandes antérieures ne sont plus proposées), retire l'adresse du panier en cours, et l'assistant le confirme par un message fixe, sans IA. Les commandes elles-mêmes, le nom et les conversations restent chez l'entreprise (obligations comptables et suivi), selon les mêmes durées de conservation ; leur suppression complète se demande à l'entreprise.
  - *Résumé client (migration 058)* : après chaque conversation terminée (aucun message depuis 2 h), gpt-4o-mini écrit un résumé de 2 lignes au plus des informations utiles pour la suite (demandes, habitudes, préférences, allergies alimentaires, ce qui reste à faire), sans donnée sensible (santé hors allergies et intolérances alimentaires, religion, opinions, origine, vie sexuelle, finances, données bancaires, pièces d'identité) ni coordonnées. Il remplace le précédent, est visible et modifiable par l'entreprise sur la fiche du contact, donné à l'assistant au début des conversations suivantes et effacé par « oublie mes informations » (les messages d'avant l'oubli ne sont plus jamais résumés). Un appel gpt-4o-mini par conversation, sans crédit facturé ; les derniers messages de la conversation sont envoyés à OpenAI pour cela.
  - *Allergie signalée après la commande (migration 059)* : dès qu'une allergie ou une contrainte alimentaire est écrite alors qu'une commande du client est en cours (de l'attente du paiement à la livraison, 12 h au plus), le serveur ajoute « ALLERGIE : … » à la remarque de la commande, garde l'alerte sur la commande (`alertes_allergie`, affichée en rouge sur la carte de l'écran Commandes), prévient l'équipe (notification `allergie_commande` et WhatsApp interne `akilai_alerte_allergie` aux numéros de l'équipe, comme les nouvelles commandes) et répond au client sans IA (« J'ai prévenu la cuisine pour ta commande #004 »). Si un plat de la commande contient l'allergène d'après sa fiche (14 allergènes du menu), il est nommé au client et à l'équipe ; l'absence de traces n'est jamais garantie. Pendant une pause de l'IA, l'équipe est alertée sans réponse au client. Caisse : une commande pas encore transmise à HubRise part avec la remarque ; une commande déjà transmise n'est pas modifiée par AkilAI, l'alerte demande à l'équipe de prévenir la caisse. Les allergies ne servent qu'à la commande du client.
  - *Dernières commandes* : à une nouvelle commande, les 3 dernières commandes différentes du client (doublons fusionnés, contenu résumé, prix du jour, plats indisponibles signalés) sont proposées en liste, sans IA ; une commande reprise en livraison redemande l'adresse (« Livrer au … ? », autre adresse ou à emporter) avant le récapitulatif.
  - *Cloisonnement* : la mémoire et le résumé sont propres au compte de l'entreprise (`gestionnaire_id`) ; ils ne sont jamais partagés entre deux comptes, même pour un même numéro de téléphone.
  - *Sous-traitants* : les préférences et le prénom peuvent figurer dans le texte envoyé à OpenAI pour générer la réponse ; l'adresse et le nom sont transmis aux prestataires de la commande déjà listés (HubRise, caisse, Uber Direct, Stuart, géocodage).
  - *HubRise (migration 062, Integration Guide de HubRise)* : chaque contact qui commande devient un client de la liste de clients HubRise du point de vente (nom, téléphone, adresse de livraison ; aucun accord marketing transmis), mis à jour juste avant chaque commande. Quand le client demande « oublie mes informations », ses fiches HubRise sont anonymisées chez HubRise (définitif, commandes comprises). Une commande payée en ligne n'est transmise qu'une fois le paiement confirmé. Les ruptures de la caisse (inventaire HubRise) sont lues pour ne jamais vendre sur WhatsApp un article indisponible. Supprimer un contact dans le CRM anonymise aussi ses fiches HubRise ; si HubRise ne répond pas, rien n'est supprimé.
- **Règles des plateformes :** respect des fenêtres de messagerie, pas d'envoi en masse non sollicité, une seule réponse privée par commentaire, pas d'utilisation des données Meta hors de l'usage déclaré à l'app review.
- **Mentions commerciales :** pas de « partenaire officiel » de Meta, TikTok ou LinkedIn sans statut correspondant ; logos des réseaux utilisés selon leurs chartes.
- **Cadre légal :** RGPD pour les clients en France, loi 2008-12 et CDP au Sénégal.
- **Prospection :** B2B uniquement ; données professionnelles publiques ; lien de désinscription et source des données dans chaque e-mail ; liste de suppression respectée partout ; aucun WhatsApp à froid ; LinkedIn en mode assisté seulement ; validation de la campagne par l'utilisateur avant envoi.

## Ordre de développement

On termine WhatsApp et on pose l'architecture multi-canal d'abord ; les validations longues (Meta n°2, TikTok, LinkedIn) sont lancées tôt pour avancer en parallèle du développement.

| Phase | Contenu | Condition pour passer à la suite |
| --- | --- | --- |
| 0. WhatsApp en production | Partner Solution Twilio, Embedded Signup en coexistence, sous-compte Twilio et Sender par client, premiers clients branchés | Un client réel connecté et servi par l'assistant |
| 1. Socle multi-canal | Connecteurs, format commun, boîte de réception unifiée, nouvelles tables, WhatsApp migré dessus, passage de main à un humain | WhatsApp fonctionne à l'identique sur le nouveau socle |
| 2. Calendrier et publication | Calendrier, éditeur, bibliothèque de médias, planificateur ; Facebook et Instagram en premier | App Meta n°2 approuvée pour la publication |
| 3. Community manager IA | Profil de marque, assistant stratégie, calendrier proposé, visuels fal.ai, déclinaison des formats | Coûts réels mesurés et système de crédits en place |
| 4. Messenger, DM et commentaires Instagram/Facebook | Connecteurs messagerie Meta et e-mail (Gmail, Outlook, IMAP), automatisations commentaire vers message privé, mots-clés, campagnes WhatsApp, suivi des publicités clic vers WhatsApp | App Meta n°2 approuvée pour la messagerie |
| 5. TikTok, LinkedIn et YouTube | Publication TikTok (avec confirmation), LinkedIn page entreprise, YouTube (vidéos et Shorts, commentaires) | Audit TikTok passé, accès LinkedIn obtenu, vérification OAuth et audit Google passés |
| 6. Analyse et optimisation | Statistiques par post, bilan mensuel IA, calendrier suivant ajusté | — |
| 7. Équipes, entreprises et agences | Rôles avancés, circuit de validation, multi-marques, statistiques consolidées, journal des actions, espace agence avec plusieurs comptes clients | Peut démarrer dès la phase 2 si un grand compte est signé |
| 8. Prospection par agent IA | Recherche et enrichissement, scoring, séquences e-mail, boîtes dédiées, qualification des réponses par l'assistant, tableau de bord | Boîte unifiée et CRM en place (phase 1) ; service d'envoi d'e-mails choisi |
| 9. Assistant vocal | Tests des moteurs vocaux (français puis wolof), numéros, renvoi d'appel, transfert à un humain, appels dans la boîte unifiée, appels WhatsApp si disponibles | Boîte unifiée en place (phase 1) ; code testé avec un numéro de test ; opérateur et moteur vocal choisis ensuite (faisabilité opérateurs gérée par Mohamed) |

**À lancer dès la phase 1, sans attendre :**

- [ ] Créer l'app Meta n°2 et préparer sa review (Pages, publication Instagram, messagerie, commentaires)
- [ ] Créer l'app TikTok for Developers et demander Content Posting API
- [ ] Créer l'app LinkedIn et demander l'accès Community Management
- [ ] Créer le projet Google Cloud séparé « AkilAI YouTube » (YouTube Data API v3), lancer la vérification OAuth et l'audit de l'API
- [ ] Ouvrir un compte fal.ai et tester 3 ou 4 modèles d'image sur des cas réels (restaurant, salon, boutique)
- [ ] Passer Supabase en plan Pro

## Questions ouvertes

- Nom commercial : garder « AkilAI » pour tout, ou un nom par module ?
- Langue des contenus générés : quelle place pour le wolof à l'écrit (posts entièrement en wolof, mélange, français seulement) ?
- Publication 100 % automatique dès le départ, ou validation post par post obligatoire pendant le premier mois ?
- Clients sans Page Facebook ni compte Instagram professionnel : accompagner leur création à l'onboarding ?
- Modèle fal.ai à retenir après tests (qualité, prix, rendu des textes dans l'image).
- Crédits ou quotas : système retenu pour les ressources consommables, et valeur d'un crédit.
- Prospection : service d'envoi d'e-mails à retenir (boîtes dédiées ou service spécialisé).
- Mode agence : faut-il une marque blanche (logo et nom de l'agence dans l'interface vue par ses clients) ?
- Prix, forfaits et offre de lancement : à définir plus tard.
- Plan Supabase Pro : date de passage avant les premiers clients en production.
