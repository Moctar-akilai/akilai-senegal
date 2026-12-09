# AkilAI Sénégal — instructions pour Claude Code

## Le projet

- Plateforme SaaS (marque AkilAI, NEOSEN GROUP SAS) : un assistant IA configurable répond aux clients des entreprises sur WhatsApp, avec CRM, agenda, tickets et factures.
- Deux espaces : le dashboard client (`/dashboard/*`) et le backoffice interne (`/admin/*`, réservé à `profils.est_admin = true`).
- WhatsApp passe par Twilio (AkilAI est WhatsApp Tech Provider, inscription des clients par Embedded Signup en coexistence).
- Objectif : devenir une plateforme multi-canal (messageries, commentaires, publication, accompagnement IA, prospection).
- **Référence fonctionnelle complète : [`docs/cahier-des-charges.md`](docs/cahier-des-charges.md).** Le lire avant toute nouvelle fonctionnalité.

## Stack et conventions observées dans le code

- **Next.js 16, App Router**, React 19, TypeScript strict, Tailwind CSS v4 (couleurs nommées en français : `encre`, `argile-forte`, `bordure`, `texte-secondaire`…). Alias `@/*` → `src/*`.
- **Code et noms en français** : fonctions, variables, routes, colonnes (`gestionnaire_id`, `ecrireDashboard`, `getGestionnaireActuel`). Commentaires en français. Garder ce style.
- Un « compte client » = un utilisateur Supabase Auth = une ligne `profils` (même `id`), appelé **gestionnaire**. Toutes les tables métier portent `gestionnaire_id`. Pas encore d'équipes ni de multi-utilisateurs.
- **Clients Supabase** (`src/lib/supabase/`) :
  - `server.ts` (`createClient`) : client anon + cookies, sert surtout à lire la session ;
  - `service.ts` (`createServiceClient`) : clé `service_role`, **contourne la RLS**, utilisé presque partout côté serveur ;
  - `client.ts` : client navigateur, utilisé seulement pour la connexion.
- **Patron d'accès aux données** : le gestionnaire courant vient TOUJOURS de `getGestionnaireActuel()` (session) ou `getAdminActuel()` (session + `est_admin`), jamais d'une valeur envoyée par le navigateur. Chaque requête avec `createServiceClient()` doit filtrer explicitement par `.eq("gestionnaire_id", gestionnaire.id)`.
- **Écritures du dashboard** : passent par une route unique `POST /api/dashboard/write` (`{ action, ...payload }`, appelée via `ecrireDashboard()` dans `src/lib/dashboard/ecrire.ts`) ; idem `POST /api/admin/write` pour le backoffice. Ajouter une nouvelle action = un `case` avec validation des entrées et vérification d'appartenance.
- **Réponses API** : `{ ok: true, data } | { ok: false, error }` avec un statut HTTP adapté ; messages d'erreur en français pour l'utilisateur ; `console.error("[module] contexte…", erreur)` pour les journaux serveur.
- Clients externes (OpenAI, Twilio) instanciés paresseusement au premier appel, jamais au chargement du module (sinon le build casse).
- `src/middleware.ts` protège `/dashboard`, `/admin` et `/login`, **pas `/api/*`** : chaque route API vérifie elle-même l'authentification ou une signature.
- **Base de prod : projet Supabase « Akilai », ref `yzcrpwbnpgkyadnspvuo`.** Instantané du schéma réel au 8 décembre 2026 (avant la migration 019) : `supabase/reference/000_schema_reference_prod_2026-12-08.sql` (référence en lecture, ne jamais le rejouer sur la prod). Types générés : `src/types/supabase.ts`.
- SQL : fichiers `supabase/migration_NNN_*.sql` joués à la main ou via le MCP Supabase ; les nouvelles migrations suivent la même convention (prochaine : `migration_028_*`). Les anciennes migrations du dépôt ne reflètent pas tout le schéma réel (012 à 014 reconstituées après coup depuis l'historique de la prod) : partir de l'instantané de référence et du schéma de la base, pas des anciens fichiers.
- **WhatsApp (Twilio)** : `src/lib/whatsapp/reception.ts` (signature, enregistrement dans `webhook_events`, 200 immédiat, traitement via `after()`), `traitement.ts` (message entrant / écho de coexistence / rappel de statut), `envoi.ts` (**seul point d'envoi** : API Twilio, compte en paramètre, refus hors fenêtre de 24 h calculée sur `conversations.dernier_entrant_le`, traçage dans `messages`). Routes : `/api/whatsapp/webhook` (entrants), `/api/whatsapp/statut` (StatusCallback), `/api/whatsapp/reprise` (reprise, appelée par pg_cron, migration 021). Journaux : identifiants techniques seulement, jamais de numéro ni de contenu de message.
- **Numéros WhatsApp des clients (migration 022)** : `channel_accounts` (un numéro = un seul gestionnaire ; lecture de ses lignes par le client, écritures par `service_role` uniquement) et `sous_comptes_twilio` (backoffice seulement). Inscription : `meta-inscription.ts` (échange du code Meta, vérification WABA/numéro, jeton jamais stocké), `connexion.ts` (sous-compte → Sender → rattachement à l'assistant, rejouable, suivi du statut par la reprise pg_cron), `sous-comptes.ts`, `twilio-senders.ts`. Signature des webhooks des sous-comptes : option A, le jeton du sous-compte est lu via l'API Accounts avec les identifiants principaux, gardé 5 min en mémoire, jamais stocké ni journalisé ; un `AccountSid` inconnu est refusé. `envoi.ts` envoie depuis le sous-compte propriétaire du numéro `from`. `parametres_compte.numero_whatsapp` n'existe plus.
- **Webhooks Meta de la coexistence (migration 023)** : Twilio ne transmet pas les échos de coexistence. Route `/api/meta/webhook` (`meta-reception.ts` : GET avec `META_WEBHOOK_VERIFY_TOKEN`, POST signé `X-Hub-Signature-256`/`META_APP_SECRET`, `webhook_events` fournisseur `meta`) ; `meta-traitement.ts` : `smb_message_echoes` → sortant « humain » sans IA, `history` et `smb_app_state_sync` → historique et contacts `importe = true`, `account_update` (PARTNER_REMOVED) → numéro hors ligne. Le champ `messages` n'est pas abonné : **Twilio reste la seule source des messages entrants**. À l'inscription, `meta-coexistence.ts` abonne l'app au WABA et lance `smb_app_data` (contacts puis historique, une seule fois chacun, sous 24 h) avec le jeton échangé, jamais stocké ; résultats dans `channel_accounts`. **Déconnexion depuis l'app WhatsApp Business (migration 024)** : `PARTNER_REMOVED` retire aussi Twilio du WABA (le Sender reste « ONLINE » mais ne reçoit plus rien) → `hors_ligne` + `sender_a_reenregistrer` ; à la reconnexion Meta suivante, `poursuivreConnexion` supprime puis recrée le Sender dans le même sous-compte (jamais sur le compte principal). Chaque connexion réussie remet `meta_connecte_le` et le délai de 24 h à zéro. `smb_app_data` refusé avec le code 10 → `synchro_prise_en_charge_le` (le client n'a plus de bouton ; détail et `meta_diagnostic`, sans secret, dans la fiche admin).
- **Socle multi-canal (phase 1a, migration 025)** : tables `conversations` (une par contact × canal × numéro : statut ouvert/en_attente/resolu, `ia_active` + raison/date de pause + `ia_reprise_prevue_le`, dernier message, `dernier_entrant_le`, non lus, étiquettes), `messages` (format commun : direction, auteur client/ia/humain/systeme, type, contenu, média + transcription, `identifiant_fournisseur` unique, statut de livraison, `importe`, `metadonnees` JSON dont la publicité d'origine, `ancien_id`) et `notes_conversation`. Client : `SELECT` de ses lignes ; écritures serveur seulement. `conversations_whatsapp` est une **archive en lecture seule** (migration 026) : ne plus jamais y écrire ni la lire dans le code. Code : `src/lib/canaux/` (`types.ts` interface `Connecteur` + `MessageCommun` + `CapacitesCanal`, `conversations.ts` enregistrement + pause/reprise, `whatsapp/` connecteur qui regroupe réception Twilio, événements Meta et `envoi.ts`), `src/lib/assistant/` (`ia.ts` GPT-4o/Whisper indépendant du canal, outil `transferer_a_un_humain`, `repondre.ts` ordre des règles : pause → inactif → horaires → IA → transfert). Un nouveau canal = un connecteur dans `src/lib/canaux/index.ts`.
- **Passage de main** : écho de l'app WhatsApp Business → IA en pause (`echo_humain`), chaque message humain repousse la reprise ; outil de transfert → phrase fixe, pause `transfert_outil`, notification `transfert_humain` ; pause manuelle (`conversation.pauseIa`) sans reprise automatique. Reprise : `conversation.reprendreIa`, statut `resolu`, ou délai `automatisations.delai_reprise_ia_minutes` (120 par défaut, 0 = jamais) via `/api/whatsapp/reprise`. Pendant la pause : message enregistré, non lu +1, aucune réponse (pas même hors horaires).
- **Boîte de réception (phase 1b, migration 027)** : `/dashboard/messages` (liste + conversation choisie par `?c=<id>` ; téléphone : l'une OU l'autre en plein écran ; `/dashboard/messages/[contactId]` redirige vers la dernière conversation du contact). Tri : transférées non traitées (`ia_pause_raison = transfert_outil`, non résolues) d'abord, puis plus récentes (`src/lib/canaux/boite.ts`). Temps réel : Supabase Realtime (`conversations` et `messages` dans la publication `supabase_realtime`, filtrés par la RLS) → `router.refresh()`, relecture toutes les 30 s si le canal tombe. Réponse humaine : `src/lib/canaux/reponse-humaine.ts` (action `conversation.repondre` : propriété, fenêtre 24 h → 409 avec le texte fixe, envoi par `envoi.ts` depuis le numéro de la conversation, auteur `humain` + `metadonnees.source = dashboard`, puis même pause que l'écho). Pièces jointes : `conversation.preparerPieceJointe` délivre une URL d'envoi signée dans `medias-messages/{gestionnaire}/sortants/{conversation}/` (limite de corps Vercel), le serveur revérifie type et taille réels avant d'envoyer une URL signée 1 h à Twilio ; limites par canal dans `CapacitesCanal.mediasSortants`. Images et documents reçus : bucket privé `medias-messages` (`{gestionnaire}/{contact}/{MessageSid}.ext`, 16 Mo), vocaux : `audios-whatsapp`. Buckets avec limites de taille et de types (`factures` : PDF 10 Mo). Réglages de l'assistant : sujets sensibles et délai de reprise en heures ; le réglage « notifier le transfert sur WhatsApp » reste caché (dépend des modèles). Layout du dashboard responsive (tiroir `MenuMobile` sous 1024 px, en-tête `h-14`).
- **Surveillance des numéros** (`src/lib/whatsapp/surveillance.ts`) : `channel_accounts.dernier_entrant_twilio_le` / `dernier_echo_meta_le` ; alerte admin `alerte_numero` (une fois) si échos Meta sans entrant Twilio depuis 6 h, ou aucun entrant 1 h après une (re)connexion Sender ONLINE ; job pg_cron `akilai-surveillance-numeros` toutes les 10 min. Le numéro AkilAI a une ligne `channel_accounts` `numero_interne = true` (compte principal) : jamais traitée par `connexion.ts`, cachée au client.
- Le dossier `.claude/` (skills Claude Code) est exclu du lint et du déploiement Vercel.
- Code hérité de l'ancien produit de gestion locative (`/dashboard/biens`, tables `biens`, `locataires`, `baux`, `paiements`, absentes de la prod) : ne pas l'étendre. Les routes héritées d'envoi WhatsApp (quittances, relances, cron) ont été supprimées.

## Règles obligatoires

1. **Toute nouvelle table du schéma `public`** reçoit dans la même migration ses `GRANT` explicites (`anon`, `authenticated`, `service_role` selon le besoin), `enable row level security` et ses policies. Une table réservée au backoffice : RLS activée sans policy pour les clients, et aucun `GRANT` à `anon`/`authenticated`. Les fonctions `security definer` : `revoke execute … from public, anon, authenticated`. Depuis la migration 019 : `anon` n'a aucun droit sur les tables métier, `authenticated` n'a que `SELECT` sur ses propres lignes (aucune écriture depuis le navigateur), les privilèges par défaut ne donnent plus rien à `anon`/`authenticated` (sans `GRANT`, une nouvelle table est inaccessible au client), et des déclencheurs refusent au client toute modification de `profils.est_admin`/`notes`, de `parametres_compte.plan`/`limite_assistants`/`numero_whatsapp`/`whatsapp_*`, de `automatisations.numero_whatsapp` et tout `ticket_messages` dont l'auteur n'est pas `client`.
2. **Aucun secret, clé ou jeton dans le code ni côté navigateur** : tout passe par les variables d'environnement Vercel. Seuls les identifiants publics peuvent être en `NEXT_PUBLIC_*`. Les jetons d'accès des clients (Meta, Google, etc.) sont **chiffrés en base** avec `src/lib/integrations/chiffrement.ts` (AES-256-GCM, `ENCRYPTION_KEY`) et ne sont jamais renvoyés au navigateur.
3. **Chaque webhook entrant vérifie la signature du fournisseur** (Twilio : `validerSignatureTwilio`, Meta : `X-Hub-Signature-256`), **répond immédiatement** (200) et traite le reste en asynchrone (file d'attente / tâche de fond), avec dédoublonnage sur l'identifiant du message du fournisseur.
4. **L'app Meta 26979608948403278 est réservée à WhatsApp** : ne jamais y ajouter d'autres produits ou permissions. Messenger, Instagram et Pages iront sur une app Meta n°2.
5. **Jamais de message WhatsApp hors fenêtre de 24 h sans modèle approuvé.** Pas de WhatsApp à froid : les campagnes ne partent que vers des contacts dont l'opt-in est enregistré.
6. **WhatsApp : un sous-compte Twilio par client.** Le numéro d'AkilAI reste sur le compte Twilio principal. Aucun auth token de sous-compte en base sauf nécessité ; dans ce cas il est chiffré, jamais écrit dans les logs ni envoyé au navigateur.
7. **Les réponses WhatsApp partent via l'API Twilio** (plus de réponse TwiML). Le webhook répond 200 immédiatement, traite en asynchrone et dédoublonne par `MessageSid`.
8. **Toutes les pages doivent fonctionner sur mobile** (la majorité des commerçants utilisent un smartphone) : tester à 390 px de large.
9. **Interface en français.**
10. Un échange de code OAuth contre un jeton se fait **toujours côté serveur**, jamais dans le navigateur ; toute donnée renvoyée par un flux côté navigateur (ex. `waba_id`) est revérifiée côté serveur avant d'être enregistrée.

## Commandes

Scripts de `package.json` :

```bash
npm run dev      # serveur de développement
npm run build    # build de production (Turbopack)
npm run lint     # ESLint
npm test         # tests (vitest, dossier tests/)
```

Pas de script dédié pour ces deux-là :

```bash
npx tsc --noEmit   # vérification des types
```

```bash
npx supabase gen types typescript --project-id yzcrpwbnpgkyadnspvuo > src/types/supabase.ts   # régénérer après chaque migration
```

Le build a besoin des variables listées dans `.env.example` (sinon il échoue sur la création du client Supabase).
