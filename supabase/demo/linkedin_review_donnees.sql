-- ============================================================================
-- Compte de DÉMONSTRATION pour l'examen LinkedIn (Community Management API,
-- accès Standard, app « AkilAI », pages entreprise).
--
-- Compte : linkedin-review@akilai.sn, client normal (pas admin, pas compte
-- de test : publication RÉELLE, aucune simulation). Créé à part, e-mail
-- confirmé ; le mot de passe n'est écrit dans aucun fichier : seule son
-- empreinte bcrypt est enregistrée dans auth.users.
--
-- Ce script, à jouer après la création du compte (SQL Editor ou MCP) :
--   1. règle le parcours d'examen « linkedin » dans app_metadata (réglable
--      seulement côté serveur, voir src/lib/auth/parcours-examen.ts) : le
--      dashboard n'affiche que Publications, Médiathèque et Paramètres
--      (LinkedIn page seulement) ; WhatsApp, Facebook/Instagram, campagnes,
--      crédits, CRM, etc. sont cachés, leurs pages redirigées et leurs
--      actions refusées par le serveur ;
--   2. active le module « Publication et calendrier », sans simulation et
--      sans validation obligatoire (l'examinateur planifie directement) ;
--      l'assistant WhatsApp par défaut est mis en pause ;
--   3. crée deux publications LinkedIn en anglais : un brouillon et une
--      publication à programmer. Aucune statistique fictive.
--   4. PARTIE 2 (à rejouer après la connexion de la page LinkedIn depuis le
--      compte) : relie les publications de démo à la page et programme la
--      seconde dans 3 jours à 10:00 (heure de Dakar). Elle sera alors
--      réellement publiée sur la page à cette heure-là, sauf annulation.
-- Rejouable sans doublon. Ne contient aucun secret.
-- Suppression complète : supabase/demo/linkedin_review_suppression.sql.
-- ============================================================================

-- --- Partie 1 : compte, modules, publications -------------------------------
do $$
declare
  g uuid;
  p_brouillon uuid;
  p_programmee uuid;
begin
  select id into g from auth.users where email = 'linkedin-review@akilai.sn';
  if g is null then
    raise exception 'Compte linkedin-review@akilai.sn introuvable : le créer d''abord.';
  end if;

  -- Parcours d'examen (jamais modifiable par l'utilisateur lui-même).
  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"parcours_examen": "linkedin"}'::jsonb,
         raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"compte_demo": "linkedin_review"}'::jsonb
   where id = g;

  -- Profil (le déclencheur crée parametres_compte et l'assistant par défaut).
  insert into public.profils (id, nom, telephone, notes, est_admin, compte_test)
  values (g, 'AkilAI Demo', '000000000',
    'COMPTE DE DÉMONSTRATION pour l''examen LinkedIn (Community Management API). Suppression : supabase/demo/linkedin_review_suppression.sql',
    false, false)
  on conflict (id) do update set nom = excluded.nom, notes = excluded.notes;
  if exists (select 1 from public.profils where id = g and (est_admin or compte_test)) then
    raise exception 'Le compte de démo doit être un client normal (ni admin ni compte de test).';
  end if;

  update public.parametres_compte
     set modules_actifs = array['publication'],
         publication_simulation = false,
         validation_publication = false,
         fuseau_horaire = 'Africa/Dakar'
   where gestionnaire_id = g;
  update public.automatisations set statut = 'inactif' where gestionnaire_id = g;

  -- Publications de démo (une seule fois).
  if exists (select 1 from public.publications where gestionnaire_id = g and theme = 'demo') then
    raise notice 'Publications de démo déjà présentes.';
    return;
  end if;

  insert into public.publications (gestionnaire_id, titre, texte_commun, theme, statut, prevue_le, fuseau_horaire, auteur_id, validation_requise)
  values (g, 'Draft: customer service tips',
    'Three ways small businesses can answer customers faster without hiring more staff.',
    'demo', 'brouillon', null, 'Africa/Dakar', g, false)
  returning id into p_brouillon;
  insert into public.publication_versions (publication_id, gestionnaire_id, reseau, format, texte, hashtags, statut)
  values (p_brouillon, g, 'linkedin', 'post',
    $t$Three ways small businesses can answer customers faster, without hiring more staff:

1. Reply to common questions instantly with an AI assistant.
2. Hand complex requests over to a human, with the full conversation history.
3. Keep every channel in one inbox.

What is your biggest customer service challenge?$t$,
    array['SmallBusiness', 'CustomerService'], 'brouillon');

  insert into public.publications (gestionnaire_id, titre, texte_commun, theme, statut, prevue_le, fuseau_horaire, auteur_id, validation_requise)
  values (g, 'Scheduled: AkilAI introduction',
    'AkilAI helps businesses in Senegal answer their customers on WhatsApp, 24/7.',
    'demo', 'brouillon', (date_trunc('day', now() at time zone 'Africa/Dakar') + interval '3 days 10 hours') at time zone 'Africa/Dakar', 'Africa/Dakar', g, false)
  returning id into p_programmee;
  insert into public.publication_versions (publication_id, gestionnaire_id, reseau, format, texte, hashtags, statut)
  values (p_programmee, g, 'linkedin', 'post',
    $t$Meet AkilAI 👋

AkilAI helps businesses in Senegal answer their customers on WhatsApp, 24/7, with an AI assistant they configure themselves: opening hours, products, prices, appointments.

When a request needs a person, the conversation is handed over to the team, with the full history.

Learn more at akilai.sn$t$,
    array['AI', 'Senegal', 'WhatsApp'], 'brouillon');

  raise notice 'Compte de démo LinkedIn prêt : %', g;
end $$;

-- --- Partie 2 : après la connexion de la page LinkedIn ----------------------
-- Sans page connectée, ne fait rien. Avec une page : la relie aux
-- publications de démo et programme la seconde (planifiée, publication réelle).
do $$
declare
  g uuid;
  page uuid;
  p uuid;
begin
  select id into g from auth.users where email = 'linkedin-review@akilai.sn';
  if g is null then return; end if;
  select id into page from public.channel_accounts
   where gestionnaire_id = g and canal = 'linkedin' and type_compte = 'page' and statut = 'en_ligne'
   order by created_at limit 1;
  if page is null then
    raise notice 'Aucune page LinkedIn connectée : rejouer ce script après la connexion.';
    return;
  end if;

  update public.publication_versions v
     set channel_account_id = page
    from public.publications pub
   where pub.id = v.publication_id and pub.gestionnaire_id = g and pub.theme = 'demo'
     and v.reseau = 'linkedin' and v.channel_account_id is null and v.statut = 'brouillon';

  select id into p from public.publications
   where gestionnaire_id = g and theme = 'demo' and titre = 'Scheduled: AkilAI introduction' and statut = 'brouillon' and prevue_le > now();
  if p is not null then
    update public.publications set statut = 'planifie', updated_at = now() where id = p;
    -- Comme le code de planification : premier passage à l'heure prévue.
    update public.publication_versions v
       set statut = 'planifie', prochain_essai_le = pub.prevue_le, tentatives = 0, updated_at = now()
      from public.publications pub
     where pub.id = p and v.publication_id = p;
    insert into public.publication_validations (publication_id, gestionnaire_id, action, auteur_id)
    values (p, g, 'planification', g);
    raise notice 'Publication de démo programmée.';
  end if;
end $$;
