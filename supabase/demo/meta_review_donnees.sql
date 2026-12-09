-- ============================================================================
-- Données de DÉMONSTRATION pour l'examen Meta de l'app « AkilAI Social ».
--
-- Remplit le compte meta-review@akilai.sn (créé à part, sans droits admin) :
--   - assistant « Boutique Démo » (commerce fictif, français et anglais) ;
--   - une Page Facebook et un compte Instagram FICTIFS (identifiants
--     « demo-… », aucun jeton : aucune vraie Page n'est connectée, aucun
--     appel à Meta n'est possible depuis ces lignes, et la surveillance les
--     ignore) ;
--   - 2 conversations Messenger, 2 Instagram Direct, 2 fils de commentaires
--     (Facebook et Instagram) avec réponse publique et réponse privée ;
--     l'une est en pause après la réponse d'un humain, une autre est
--     transférée à l'équipe.
-- Tous les contacts sont fictifs et préfixés « [DÉMO] » ; chaque message
-- porte metadonnees.demo = true.
--
-- À jouer une seule fois (SQL Editor Supabase ou MCP), après la création du
-- compte. Suppression complète : supabase/demo/meta_review_suppression.sql.
-- Ne contient aucun secret.
-- ============================================================================

do $$
declare
  g uuid;
  a uuid;
  fb uuid;
  ig uuid;
  t timestamptz := now();
  -- contacts
  k_awa uuid; k_john uuid; k_fatou uuid; k_emma uuid; k_moussa uuid; k_lucas uuid;
  -- conversations
  v_awa uuid; v_john uuid; v_fatou uuid; v_emma uuid; v_moussa uuid; v_lucas uuid;
  demo jsonb := '{"demo": true, "fournisseur": "meta"}';
begin
  select id into g from auth.users where email = 'meta-review@akilai.sn';
  if g is null then
    raise exception 'Compte meta-review@akilai.sn introuvable : le créer d''abord.';
  end if;
  if exists (select 1 from public.profils where id = g and est_admin) then
    raise exception 'Le compte de démo ne doit pas être administrateur.';
  end if;
  if exists (select 1 from public.contacts where gestionnaire_id = g) then
    raise exception 'Données de démo déjà présentes : lancer d''abord meta_review_suppression.sql.';
  end if;

  -- --- Assistant « Boutique Démo » -------------------------------------------
  select id into a from public.automatisations where gestionnaire_id = g order by created_at limit 1;
  update public.automatisations set
    nom = 'Boutique Démo',
    description = 'Assistant de démonstration (commerce fictif) pour l''examen Meta.',
    statut = 'actif',
    ton = 'amical',
    langue = 'Français',
    outil_prise_rdv_actif = false,
    outil_transfert_humain_actif = true,
    delai_reprise_ia_minutes = 120,
    prompt = $p$Tu es l'assistant de « Boutique Démo », une boutique FICTIVE de démonstration à Dakar (Sénégal) qui vend des sacs et accessoires en tissu wax.
Réponds dans la langue du client : en français s'il écrit en français, en anglais s'il écrit en anglais.
Ton : courtois, chaleureux et bref.

Informations de la boutique (fictives) :
- Horaires : du lundi au samedi, de 9 h à 19 h ; fermé le dimanche.
- Adresse : 12 rue de la Démo, Plateau, Dakar.
- Produits : sac cabas en wax (15 000 FCFA), pochette en wax (7 500 FCFA), trousse (5 000 FCFA), sac sur mesure (à partir de 25 000 FCFA, délai 10 jours).
- Livraison à Dakar sous 48 h (2 000 FCFA) ; retrait gratuit en boutique.
- Paiement : espèces ou mobile money à la livraison.

Pour une réclamation, un remboursement ou une commande sur mesure complexe, transfère la conversation à l'équipe.$p$
  where id = a;

  -- --- Page Facebook et compte Instagram FICTIFS (aucun jeton) --------------
  insert into public.channel_accounts (gestionnaire_id, canal, fournisseur, statut, etape, page_id, nom, automatisation_id, meta_connecte_le, en_ligne_le, repondre_commentaires)
  values (g, 'facebook', 'meta', 'en_ligne', 'termine', 'demo-page-boutique', 'Boutique Démo (DEMO)', a, t - interval '3 days', t - interval '3 days', true)
  returning id into fb;
  insert into public.channel_accounts (gestionnaire_id, canal, fournisseur, statut, etape, page_id, ig_user_id, ig_username, nom, automatisation_id, meta_connecte_le, en_ligne_le, repondre_commentaires)
  values (g, 'instagram', 'meta', 'en_ligne', 'termine', 'demo-page-boutique', 'demo-ig-boutique', 'boutique_demo', '@boutique_demo (DEMO)', a, t - interval '3 days', t - interval '3 days', true)
  returning id into ig;

  -- --- Contacts fictifs ----------------------------------------------------
  insert into public.contacts (gestionnaire_id, nom, canal_origine, identifiant_externe, notes, premiere_interaction, derniere_interaction)
  values (g, '[DÉMO] Awa Ndiaye', 'messenger', 'demo-psid-awa', 'Contact fictif de démonstration.', t - interval '2 days', t - interval '20 hours')
  returning id into k_awa;
  insert into public.contacts (gestionnaire_id, nom, canal_origine, identifiant_externe, notes, premiere_interaction, derniere_interaction)
  values (g, '[DÉMO] John Carter', 'messenger', 'demo-psid-john', 'Contact fictif de démonstration.', t - interval '5 hours', t - interval '4 hours')
  returning id into k_john;
  insert into public.contacts (gestionnaire_id, nom, nom_utilisateur, canal_origine, identifiant_externe, notes, premiere_interaction, derniere_interaction)
  values (g, '[DÉMO] Fatou Sow', 'demo_fatou', 'instagram', 'demo-igsid-fatou', 'Contact fictif de démonstration.', t - interval '1 day', t - interval '23 hours')
  returning id into k_fatou;
  insert into public.contacts (gestionnaire_id, nom, nom_utilisateur, canal_origine, identifiant_externe, notes, premiere_interaction, derniere_interaction)
  values (g, '[DÉMO] Emma Wilson', 'demo_emma', 'instagram', 'demo-igsid-emma', 'Contact fictif de démonstration.', t - interval '3 hours', t - interval '2 hours')
  returning id into k_emma;
  insert into public.contacts (gestionnaire_id, nom, canal_origine, identifiant_externe, notes, premiere_interaction, derniere_interaction)
  values (g, '[DÉMO] Moussa Diallo', 'facebook', 'demo-psid-moussa', 'Contact fictif de démonstration.', t - interval '6 hours', t - interval '5 hours')
  returning id into k_moussa;
  insert into public.contacts (gestionnaire_id, nom, nom_utilisateur, canal_origine, identifiant_externe, notes, premiere_interaction, derniere_interaction)
  values (g, '[DÉMO] Lucas Martin', 'demo_lucas', 'instagram', 'demo-igsid-lucas', 'Contact fictif de démonstration.', t - interval '8 hours', t - interval '7 hours')
  returning id into k_lucas;

  -- --- 1. Messenger (FR) : question simple, réponse de l'assistant ----------
  insert into public.conversations (gestionnaire_id, contact_id, channel_account_id, canal, statut, ia_active, dernier_message_le, dernier_message_apercu, dernier_entrant_le, non_lus, etiquettes)
  values (g, k_awa, fb, 'messenger', 'resolu', true, t - interval '20 hours', 'Avec plaisir ! Bonne journée 😊', t - interval '20 hours' - interval '2 minutes', 0, array['démo'])
  returning id into v_awa;
  insert into public.messages (conversation_id, gestionnaire_id, contact_id, canal, direction, auteur, contenu, identifiant_fournisseur, statut_livraison, metadonnees, created_at) values
    (v_awa, g, k_awa, 'messenger', 'entrant', 'client', 'Bonjour, vous êtes ouverts le samedi ?', 'demo:awa:1', 'recu', demo, t - interval '20 hours' - interval '6 minutes'),
    (v_awa, g, k_awa, 'messenger', 'sortant', 'ia', 'Bonjour Awa ! Oui, la boutique est ouverte le samedi de 9 h à 19 h, au 12 rue de la Démo (Plateau). Fermé le dimanche.', 'demo:awa:2', 'livre', demo, t - interval '20 hours' - interval '5 minutes'),
    (v_awa, g, k_awa, 'messenger', 'entrant', 'client', 'Parfait, merci !', 'demo:awa:3', 'recu', demo, t - interval '20 hours' - interval '2 minutes'),
    (v_awa, g, k_awa, 'messenger', 'sortant', 'ia', 'Avec plaisir ! Bonne journée 😊', 'demo:awa:4', 'livre', demo, t - interval '20 hours');

  -- --- 2. Messenger (EN) : transférée à l'équipe ---------------------------
  insert into public.conversations (gestionnaire_id, contact_id, channel_account_id, canal, statut, ia_active, ia_pause_raison, ia_pause_le, ia_reprise_prevue_le, dernier_message_le, dernier_message_apercu, dernier_entrant_le, non_lus, etiquettes)
  values (g, k_john, fb, 'messenger', 'ouvert', false, 'transfert_outil', t - interval '4 hours', null, t - interval '4 hours', 'I''m passing your request on to the team…', t - interval '4 hours' - interval '1 minute', 2, array['démo', 'réclamation'])
  returning id into v_john;
  insert into public.messages (conversation_id, gestionnaire_id, contact_id, canal, direction, auteur, contenu, identifiant_fournisseur, statut_livraison, metadonnees, created_at) values
    (v_john, g, k_john, 'messenger', 'entrant', 'client', 'Hi, the tote bag I received yesterday has a torn strap.', 'demo:john:1', 'recu', demo, t - interval '4 hours' - interval '3 minutes'),
    (v_john, g, k_john, 'messenger', 'entrant', 'client', 'I would like a refund or a replacement please.', 'demo:john:2', 'recu', demo, t - interval '4 hours' - interval '1 minute'),
    (v_john, g, k_john, 'messenger', 'sortant', 'ia', 'I''m sorry about that, John. I''m passing your request on to the team, someone will get back to you shortly.', 'demo:john:3', 'livre', demo || '{"transfert": true}', t - interval '4 hours');
  insert into public.notifications (gestionnaire_id, type, titre, message, lien)
  values (g, 'transfert_humain', 'Conversation transférée à l''équipe',
    '[DÉMO] John Carter attend une réponse de l''équipe (sujet sensible) : article abîmé, demande de remboursement. L''assistant est en pause sur cette conversation.',
    '/dashboard/messages?c=' || v_john);

  -- --- 3. Instagram Direct (FR) : réponse de l'assistant -------------------
  insert into public.conversations (gestionnaire_id, contact_id, channel_account_id, canal, statut, ia_active, dernier_message_le, dernier_message_apercu, dernier_entrant_le, non_lus, etiquettes)
  values (g, k_fatou, ig, 'instagram', 'ouvert', true, t - interval '23 hours', 'Oui ! La pochette en wax est disponible…', t - interval '23 hours' - interval '1 minute', 0, array['démo'])
  returning id into v_fatou;
  insert into public.messages (conversation_id, gestionnaire_id, contact_id, canal, direction, auteur, contenu, identifiant_fournisseur, statut_livraison, metadonnees, created_at) values
    (v_fatou, g, k_fatou, 'instagram', 'entrant', 'client', 'Salut ! La pochette en wax de votre dernière publication est encore dispo ?', 'demo:fatou:1', 'recu', demo, t - interval '23 hours' - interval '1 minute'),
    (v_fatou, g, k_fatou, 'instagram', 'sortant', 'ia', 'Oui ! La pochette en wax est disponible à 7 500 FCFA. Livraison à Dakar sous 48 h (2 000 FCFA) ou retrait gratuit en boutique. Voulez-vous que je vous la réserve ?', 'demo:fatou:2', 'livre', demo, t - interval '23 hours');

  -- --- 4. Instagram Direct (EN) : en pause après la réponse d'un humain -----
  insert into public.conversations (gestionnaire_id, contact_id, channel_account_id, canal, statut, ia_active, ia_pause_raison, ia_pause_le, ia_reprise_prevue_le, dernier_message_le, dernier_message_apercu, dernier_entrant_le, non_lus, etiquettes)
  values (g, k_emma, ig, 'instagram', 'en_attente', false, 'echo_humain', t - interval '2 hours', null, t - interval '2 hours', 'Hi Emma, this is Mariama from the shop…', t - interval '2 hours' - interval '20 minutes', 0, array['démo', 'sur mesure'])
  returning id into v_emma;
  insert into public.messages (conversation_id, gestionnaire_id, contact_id, canal, direction, auteur, contenu, identifiant_fournisseur, statut_livraison, metadonnees, created_at) values
    (v_emma, g, k_emma, 'instagram', 'entrant', 'client', 'Hello! Can you make a custom bag with my own fabric?', 'demo:emma:1', 'recu', demo, t - interval '2 hours' - interval '25 minutes'),
    (v_emma, g, k_emma, 'instagram', 'sortant', 'ia', 'Hello Emma! Yes, we make custom bags from 25,000 FCFA, ready in about 10 days. Would you like a member of our team to discuss the details with you?', 'demo:emma:2', 'livre', demo, t - interval '2 hours' - interval '24 minutes'),
    (v_emma, g, k_emma, 'instagram', 'entrant', 'client', 'Yes please, I have 2 metres of fabric.', 'demo:emma:3', 'recu', demo, t - interval '2 hours' - interval '20 minutes'),
    (v_emma, g, k_emma, 'instagram', 'sortant', 'humain', 'Hi Emma, this is Mariama from the shop. 2 metres is perfect for a large tote. Can you drop the fabric off on Thursday?', 'demo:emma:4', 'lu', demo || '{"source": "dashboard"}', t - interval '2 hours');

  -- --- 5. Fil de commentaires Facebook (FR) : réponse publique + privée -----
  insert into public.conversations (gestionnaire_id, contact_id, channel_account_id, canal, statut, ia_active, ia_pause_raison, ia_pause_le, dernier_message_le, dernier_message_apercu, dernier_entrant_le, non_lus, etiquettes, publication_id, publication_lien, publication_apercu)
  values (g, k_moussa, fb, 'facebook', 'ouvert', false, 'echo_humain', t - interval '5 hours', t - interval '5 hours', 'Bonjour Moussa, voici le détail des prix…', t - interval '6 hours', 0, array['démo'],
    'demo-post-fb-1', null, '[DÉMO] Nouvelle collection : sacs cabas en wax, disponibles en boutique !')
  returning id into v_moussa;
  insert into public.messages (conversation_id, gestionnaire_id, contact_id, canal, direction, auteur, contenu, identifiant_fournisseur, statut_livraison, metadonnees, created_at) values
    (v_moussa, g, k_moussa, 'facebook', 'entrant', 'client', 'C''est combien le grand modèle ?', 'demo:commentaire:fb-1', 'recu',
      demo || '{"commentaire": true, "commentaire_id": "demo-comment-fb-1", "publication_id": "demo-post-fb-1"}', t - interval '6 hours'),
    (v_moussa, g, k_moussa, 'facebook', 'sortant', 'ia', 'Bonjour Moussa ! Le grand cabas est à 15 000 FCFA. Nous vous envoyons les détails en message privé 😊', 'demo:commentaire:fb-1-r', 'envoye',
      demo || '{"reponse_publique": true, "commentaire_id": "demo-comment-fb-1"}', t - interval '5 hours' - interval '50 minutes'),
    (v_moussa, g, k_moussa, 'facebook', 'sortant', 'humain', 'Bonjour Moussa, voici le détail des prix : grand cabas 15 000 FCFA, pochette assortie 7 500 FCFA. Livraison à Dakar sous 48 h.', 'demo:prive:fb-1', 'envoye',
      demo || '{"reponse_privee": true, "commentaire_id": "demo-comment-fb-1", "source": "dashboard"}', t - interval '5 hours');
  insert into public.comments (gestionnaire_id, channel_account_id, conversation_id, contact_id, canal, commentaire_id, publication_id, texte, commentaire_le, reponse_publique_id, reponse_publique_le, reponse_privee_le, reponse_privee_id)
  values (g, fb, v_moussa, k_moussa, 'facebook', 'demo-comment-fb-1', 'demo-post-fb-1', 'C''est combien le grand modèle ?', t - interval '6 hours',
    'demo-comment-fb-1-r', t - interval '5 hours' - interval '50 minutes', t - interval '5 hours', 'demo-prive-fb-1');

  -- --- 6. Fil de commentaires Instagram (EN) : réponse publique + privée ----
  insert into public.conversations (gestionnaire_id, contact_id, channel_account_id, canal, statut, ia_active, ia_pause_raison, ia_pause_le, dernier_message_le, dernier_message_apercu, dernier_entrant_le, non_lus, etiquettes, publication_id, publication_lien, publication_apercu)
  values (g, k_lucas, ig, 'instagram', 'ouvert', false, 'echo_humain', t - interval '7 hours', t - interval '7 hours', 'Hi Lucas, yes we deliver…', t - interval '8 hours', 1, array['démo'],
    'demo-post-ig-1', null, '[DÉMO] Reel : comment nous fabriquons nos pochettes en wax')
  returning id into v_lucas;
  insert into public.messages (conversation_id, gestionnaire_id, contact_id, canal, direction, auteur, contenu, identifiant_fournisseur, statut_livraison, metadonnees, created_at) values
    (v_lucas, g, k_lucas, 'instagram', 'entrant', 'client', 'Love this! Do you ship outside Dakar?', 'demo:commentaire:ig-1', 'recu',
      demo || '{"commentaire": true, "commentaire_id": "demo-comment-ig-1", "publication_id": "demo-post-ig-1", "type_media": "REELS"}', t - interval '8 hours'),
    (v_lucas, g, k_lucas, 'instagram', 'sortant', 'ia', 'Thank you Lucas! We''ve sent you the delivery details by private message 🙏', 'demo:commentaire:ig-1-r', 'envoye',
      demo || '{"reponse_publique": true, "commentaire_id": "demo-comment-ig-1"}', t - interval '7 hours' - interval '40 minutes'),
    (v_lucas, g, k_lucas, 'instagram', 'sortant', 'humain', 'Hi Lucas, yes we deliver across Senegal within 3 to 5 days. Which city are you in?', 'demo:prive:ig-1', 'envoye',
      demo || '{"reponse_privee": true, "commentaire_id": "demo-comment-ig-1", "source": "dashboard"}', t - interval '7 hours');
  insert into public.comments (gestionnaire_id, channel_account_id, conversation_id, contact_id, canal, commentaire_id, publication_id, texte, commentaire_le, reponse_publique_id, reponse_publique_le, reponse_privee_le, reponse_privee_id)
  values (g, ig, v_lucas, k_lucas, 'instagram', 'demo-comment-ig-1', 'demo-post-ig-1', 'Love this! Do you ship outside Dakar?', t - interval '8 hours',
    'demo-comment-ig-1-r', t - interval '7 hours' - interval '40 minutes', t - interval '7 hours', 'demo-prive-ig-1');

  -- Un second commentaire Instagram, sans réponse, pour montrer les boutons
  -- « Répondre publiquement » / « Répondre en privé » encore disponibles.
  insert into public.messages (conversation_id, gestionnaire_id, contact_id, canal, direction, auteur, contenu, identifiant_fournisseur, statut_livraison, metadonnees, created_at) values
    (v_lucas, g, k_lucas, 'instagram', 'entrant', 'client', 'Also, is the blue pattern still available?', 'demo:commentaire:ig-2', 'recu',
      demo || '{"commentaire": true, "commentaire_id": "demo-comment-ig-2", "publication_id": "demo-post-ig-1", "type_media": "REELS"}', t - interval '30 minutes');
  insert into public.comments (gestionnaire_id, channel_account_id, conversation_id, contact_id, canal, commentaire_id, publication_id, texte, commentaire_le)
  values (g, ig, v_lucas, k_lucas, 'instagram', 'demo-comment-ig-2', 'demo-post-ig-1', 'Also, is the blue pattern still available?', t - interval '30 minutes');
  update public.conversations set dernier_message_le = t - interval '30 minutes', dernier_message_apercu = 'Also, is the blue pattern still available?', dernier_entrant_le = t - interval '30 minutes' where id = v_lucas;

  raise notice 'Données de démo créées pour %', g;
end $$;
