-- ============================================================================
-- INSTANTANÉ DE RÉFÉRENCE — NE JAMAIS REJOUER SUR LA PROD
-- ============================================================================
-- Schéma réel du projet Supabase « Akilai » (ref yzcrpwbnpgkyadnspvuo), schéma
-- public + policies Storage, relevé le 8 décembre 2026 depuis le catalogue
-- Postgres (pg_class, pg_constraint, pg_indexes, pg_policies, information_schema,
-- pg_proc, pg_trigger, storage.buckets), AVANT la migration 019 (sécurité).
--
-- Rôle de ce fichier : documenter l'état réel de la prod, que les anciens
-- fichiers supabase/migration_NNN_*.sql ne décrivaient pas complètement.
-- Ce n'est PAS une migration : il est volontairement hors de
-- supabase/migrations/ et la garde ci-dessous fait échouer toute exécution.
-- Pour l'état actuel, lire ce fichier PUIS les migrations postérieures
-- (supabase/migration_019_* et suivantes).
-- ============================================================================

do $$
begin
  raise exception 'supabase/reference/000_schema_reference_prod_2026-12-08.sql est un instantané de référence : ne jamais l''exécuter.';
end
$$;

-- ----------------------------------------------------------------------------
-- Historique des migrations appliquées en prod (supabase_migrations.schema_migrations)
-- ----------------------------------------------------------------------------
-- 20260831114805 automatisations_programmations
-- 20260831114825 revoke_execute_trigger_functions
-- 20260831114917 revoke_execute_trigger_functions_public
-- 20260831120111 integrations
-- 20260831131902 crm_tickets
-- 20260831152103 tickets_support_model_fix
-- 20260831153813 notifications_factures
-- 20260831153910 revoke_execute_notification_triggers
-- 20260831214356 integrations_cles_api
-- 20260831220350 crm_actif
-- 20260831223433 plan_compte
-- 20260901091010 parametres_compte_defaut
-- 20260901091028 fix_permissions_creer_parametres_compte
-- 20260901101456 integrations_config
-- 20260902153837 migration_012_whatsapp_embedded_signup
-- 20260902231259 migration_013_admin_backoffice
-- 20260903092134 migration_014_renommer_plans_grille_reelle
-- 20260903093146 migration_015_facturation_abonnements
-- 20260903094313 migration_016_crm_commercial_leads
-- 20260903132928 migration_017_finances_couts_infrastructure
-- 20260916212626 assistants_whatsapp_multiples
-- (schema_akilai.sql a été joué hors de cet historique.)

-- ============================================================================
-- 1. Tables
-- ============================================================================

create table public.abonnements (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  montant_mensuel numeric not null,
  date_signature date not null default CURRENT_DATE,
  date_prochain_paiement date not null,
  statut_paiement text not null default 'a_jour'::text,
  sante_paiement text not null default 'A'::text,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

create table public.automatisations (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  nom text not null,
  type text not null default 'whatsapp'::text,
  statut text not null default 'actif'::text,
  description text,
  created_at timestamp with time zone not null default now(),
  prompt text not null default ''::text,
  ton text not null default 'professionnel'::text,
  langue text not null default 'Français'::text,
  numero_whatsapp text,
  outil_faq_actif boolean not null default true,
  outil_prise_rdv_actif boolean not null default false,
  outil_transfert_humain_actif boolean not null default true,
  outil_infos_pratiques_actif boolean not null default true
);

create table public.contacts (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  telephone text not null,
  nom text,
  premiere_interaction timestamp with time zone not null default now(),
  derniere_interaction timestamp with time zone not null default now(),
  statut text not null default 'prospect'::text,
  notes text,
  email text
);

create table public.conversations_whatsapp (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  contact_id uuid not null,
  direction text not null,
  type_message text not null default 'texte'::text,
  contenu text,
  audio_url text,
  created_at timestamp with time zone not null default now()
);

create table public.couts_infrastructure (
  id uuid not null default gen_random_uuid(),
  mois date not null,
  poste text not null,
  montant numeric not null,
  created_at timestamp with time zone not null default now()
);

create table public.depenses_acquisition (
  mois date not null,
  montant numeric not null default 0,
  updated_at timestamp with time zone not null default now()
);

create table public.factures (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  numero text not null,
  montant numeric not null,
  statut text not null default 'en_attente'::text,
  date_emission date not null default CURRENT_DATE,
  date_echeance date not null,
  pdf_chemin text,
  created_at timestamp with time zone not null default now()
);

create table public.integrations (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  fournisseur text not null,
  statut text not null default 'non_connecte'::text,
  connecte_le timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  cle_api_chiffree text,
  derniere_verification timestamp with time zone,
  message_erreur text,
  config jsonb
);

create table public.leads (
  id uuid not null default gen_random_uuid(),
  nom text not null,
  entreprise text,
  telephone text,
  email text,
  statut text not null default 'prospect'::text,
  source text,
  notes text,
  raison_perte text,
  plan_estime text,
  gestionnaire_id_converti uuid,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

create table public.notifications (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  type text not null,
  titre text not null,
  message text,
  lien text,
  lu boolean not null default false,
  created_at timestamp with time zone not null default now()
);

create table public.parametres_compte (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  assistant_whatsapp_actif boolean not null default false,
  numero_whatsapp text,
  assistant_nom text not null default 'Assistant'::text,
  assistant_prompt text not null default ''::text,
  assistant_ton text not null default 'professionnel'::text,
  outil_faq_actif boolean not null default true,
  outil_prise_rdv_actif boolean not null default false,
  outil_transfert_humain_actif boolean not null default true,
  outil_infos_pratiques_actif boolean not null default true,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  langue text not null default 'Français'::text,
  crm_actif text not null default 'crm_akilai'::text,
  plan text not null default 'Essentiel'::text,
  whatsapp_waba_id text,
  whatsapp_phone_number_id text,
  whatsapp_mode_connexion text not null default 'manuel'::text,
  limite_assistants integer not null default 1
);

create table public.profils (
  id uuid not null,
  nom text not null,
  telephone text not null,
  created_at timestamp with time zone not null default now(),
  est_admin boolean not null default false,
  notes text
);

create table public.programmations (
  id uuid not null default gen_random_uuid(),
  automatisation_id uuid not null,
  jours_actifs integer[] not null default '{1,2,3,4,5,6,7}'::integer[],
  heure_debut time without time zone not null default '08:00:00'::time without time zone,
  heure_fin time without time zone not null default '20:00:00'::time without time zone,
  actif boolean not null default false,
  updated_at timestamp with time zone not null default now()
);

create table public.ticket_messages (
  id uuid not null default gen_random_uuid(),
  ticket_id uuid not null,
  auteur text not null,
  contenu text not null,
  created_at timestamp with time zone not null default now()
);

create table public.tickets (
  id uuid not null default gen_random_uuid(),
  gestionnaire_id uuid not null,
  automatisation_id uuid,
  titre text not null,
  description text,
  priorite text not null default 'normale'::text,
  statut text not null default 'ouvert'::text,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  lu_par_gestionnaire boolean not null default true
);

-- ============================================================================
-- 2. Contraintes
-- ============================================================================

alter table public.abonnements add constraint abonnements_pkey PRIMARY KEY (id);
alter table public.abonnements add constraint abonnements_gestionnaire_id_key UNIQUE (gestionnaire_id);
alter table public.abonnements add constraint abonnements_sante_paiement_check CHECK ((sante_paiement = ANY (ARRAY['A'::text, 'B'::text, 'C'::text, 'D'::text])));
alter table public.abonnements add constraint abonnements_statut_paiement_check CHECK ((statut_paiement = ANY (ARRAY['a_jour'::text, 'relance_j7'::text, 'relance_j3'::text, 'en_retard'::text, 'resilie'::text])));
alter table public.abonnements add constraint abonnements_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;
alter table public.automatisations add constraint automatisations_pkey PRIMARY KEY (id);
alter table public.automatisations add constraint automatisations_numero_whatsapp_key UNIQUE (numero_whatsapp);
alter table public.automatisations add constraint automatisations_statut_check CHECK ((statut = ANY (ARRAY['actif'::text, 'inactif'::text, 'erreur'::text])));
alter table public.automatisations add constraint automatisations_ton_check CHECK ((ton = ANY (ARRAY['professionnel'::text, 'amical'::text, 'decontracte'::text])));
alter table public.automatisations add constraint automatisations_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;
alter table public.contacts add constraint contacts_pkey PRIMARY KEY (id);
alter table public.contacts add constraint contacts_gestionnaire_id_telephone_key UNIQUE (gestionnaire_id, telephone);
alter table public.contacts add constraint contacts_statut_check CHECK ((statut = ANY (ARRAY['prospect'::text, 'contacte'::text, 'client'::text, 'inactif'::text])));
alter table public.contacts add constraint contacts_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;
alter table public.conversations_whatsapp add constraint conversations_whatsapp_pkey PRIMARY KEY (id);
alter table public.conversations_whatsapp add constraint conversations_whatsapp_direction_check CHECK ((direction = ANY (ARRAY['entrant'::text, 'sortant'::text])));
alter table public.conversations_whatsapp add constraint conversations_whatsapp_type_message_check CHECK ((type_message = ANY (ARRAY['texte'::text, 'audio'::text])));
alter table public.conversations_whatsapp add constraint conversations_whatsapp_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;
alter table public.conversations_whatsapp add constraint conversations_whatsapp_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;
alter table public.couts_infrastructure add constraint couts_infrastructure_pkey PRIMARY KEY (id);
alter table public.couts_infrastructure add constraint couts_infrastructure_mois_poste_key UNIQUE (mois, poste);
alter table public.couts_infrastructure add constraint couts_infrastructure_poste_check CHECK ((poste = ANY (ARRAY['vercel'::text, 'supabase'::text, 'claude'::text, 'openai'::text, 'twilio'::text, 'autres'::text])));
alter table public.depenses_acquisition add constraint depenses_acquisition_pkey PRIMARY KEY (mois);
alter table public.factures add constraint factures_pkey PRIMARY KEY (id);
alter table public.factures add constraint factures_statut_check CHECK ((statut = ANY (ARRAY['en_attente'::text, 'payee'::text, 'en_retard'::text])));
alter table public.factures add constraint factures_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;
alter table public.integrations add constraint integrations_pkey PRIMARY KEY (id);
alter table public.integrations add constraint integrations_gestionnaire_id_fournisseur_key UNIQUE (gestionnaire_id, fournisseur);
alter table public.integrations add constraint integrations_fournisseur_check CHECK ((fournisseur = ANY (ARRAY['google_calendar'::text, 'calendly'::text, 'crm_akilai'::text, 'hubspot'::text, 'shopify'::text, 'notion'::text, 'airtable'::text, 'google_sheets'::text, 'excel'::text, 'slack'::text, 'teams'::text, 'outlook'::text, 'brevo'::text, 'resend'::text])));
alter table public.integrations add constraint integrations_statut_check CHECK ((statut = ANY (ARRAY['non_connecte'::text, 'connecte'::text, 'erreur'::text])));
alter table public.integrations add constraint integrations_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;
alter table public.leads add constraint leads_pkey PRIMARY KEY (id);
alter table public.leads add constraint leads_plan_estime_check CHECK ((plan_estime = ANY (ARRAY['Essentiel'::text, 'Croissance'::text, 'Pro'::text])));
alter table public.leads add constraint leads_statut_check CHECK ((statut = ANY (ARRAY['prospect'::text, 'contacte'::text, 'demo_planifiee'::text, 'proposition_envoyee'::text, 'gagne'::text, 'perdu'::text])));
alter table public.leads add constraint leads_gestionnaire_id_converti_fkey FOREIGN KEY (gestionnaire_id_converti) REFERENCES public.profils(id) ON DELETE SET NULL;
alter table public.notifications add constraint notifications_pkey PRIMARY KEY (id);
alter table public.notifications add constraint notifications_type_check CHECK ((type = ANY (ARRAY['reponse_ticket'::text, 'ticket_resolu'::text, 'rappel_paiement'::text, 'automatisation_activee'::text])));
alter table public.notifications add constraint notifications_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;
alter table public.parametres_compte add constraint parametres_compte_pkey PRIMARY KEY (id);
alter table public.parametres_compte add constraint parametres_compte_gestionnaire_id_key UNIQUE (gestionnaire_id);
alter table public.parametres_compte add constraint parametres_compte_numero_whatsapp_key UNIQUE (numero_whatsapp);
alter table public.parametres_compte add constraint parametres_compte_assistant_ton_check CHECK ((assistant_ton = ANY (ARRAY['professionnel'::text, 'amical'::text, 'decontracte'::text])));
alter table public.parametres_compte add constraint parametres_compte_crm_actif_check CHECK ((crm_actif = ANY (ARRAY['crm_akilai'::text, 'hubspot'::text, 'notion'::text, 'airtable'::text])));
alter table public.parametres_compte add constraint parametres_compte_plan_check CHECK ((plan = ANY (ARRAY['Essentiel'::text, 'Croissance'::text, 'Pro'::text])));
alter table public.parametres_compte add constraint parametres_compte_whatsapp_mode_connexion_check CHECK ((whatsapp_mode_connexion = ANY (ARRAY['manuel'::text, 'embedded_signup'::text])));
alter table public.parametres_compte add constraint parametres_compte_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;
alter table public.profils add constraint profils_pkey PRIMARY KEY (id);
alter table public.profils add constraint profils_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.programmations add constraint programmations_pkey PRIMARY KEY (id);
alter table public.programmations add constraint programmations_automatisation_id_fkey FOREIGN KEY (automatisation_id) REFERENCES public.automatisations(id) ON DELETE CASCADE;
alter table public.ticket_messages add constraint ticket_messages_pkey PRIMARY KEY (id);
alter table public.ticket_messages add constraint ticket_messages_auteur_check CHECK ((auteur = ANY (ARRAY['client'::text, 'support'::text])));
alter table public.ticket_messages add constraint ticket_messages_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.tickets(id) ON DELETE CASCADE;
alter table public.tickets add constraint tickets_pkey PRIMARY KEY (id);
alter table public.tickets add constraint tickets_priorite_check CHECK ((priorite = ANY (ARRAY['basse'::text, 'normale'::text, 'haute'::text, 'urgente'::text])));
alter table public.tickets add constraint tickets_statut_check CHECK ((statut = ANY (ARRAY['ouvert'::text, 'en_cours'::text, 'resolu'::text, 'ferme'::text])));
alter table public.tickets add constraint tickets_automatisation_id_fkey FOREIGN KEY (automatisation_id) REFERENCES public.automatisations(id) ON DELETE SET NULL;
alter table public.tickets add constraint tickets_gestionnaire_id_fkey FOREIGN KEY (gestionnaire_id) REFERENCES public.profils(id) ON DELETE CASCADE;

-- ============================================================================
-- 3. Index (hors index portés par une contrainte)
-- ============================================================================

CREATE INDEX idx_abonnements_gestionnaire ON public.abonnements USING btree (gestionnaire_id);
CREATE INDEX idx_automatisations_gestionnaire ON public.automatisations USING btree (gestionnaire_id);
CREATE INDEX idx_contacts_derniere_interaction ON public.contacts USING btree (derniere_interaction DESC);
CREATE INDEX idx_contacts_gestionnaire ON public.contacts USING btree (gestionnaire_id);
CREATE INDEX idx_conversations_contact ON public.conversations_whatsapp USING btree (contact_id);
CREATE INDEX idx_conversations_created_at ON public.conversations_whatsapp USING btree (created_at DESC);
CREATE INDEX idx_conversations_gestionnaire ON public.conversations_whatsapp USING btree (gestionnaire_id);
CREATE INDEX idx_factures_gestionnaire ON public.factures USING btree (gestionnaire_id);
CREATE INDEX idx_integrations_gestionnaire ON public.integrations USING btree (gestionnaire_id);
CREATE INDEX idx_leads_statut ON public.leads USING btree (statut);
CREATE INDEX idx_notifications_created_at ON public.notifications USING btree (created_at DESC);
CREATE INDEX idx_notifications_gestionnaire ON public.notifications USING btree (gestionnaire_id);
CREATE INDEX idx_notifications_gestionnaire_lu ON public.notifications USING btree (gestionnaire_id, lu);
CREATE INDEX idx_parametres_compte_numero ON public.parametres_compte USING btree (numero_whatsapp);
CREATE UNIQUE INDEX idx_programmations_automatisation ON public.programmations USING btree (automatisation_id);
CREATE INDEX idx_ticket_messages_ticket ON public.ticket_messages USING btree (ticket_id);
CREATE INDEX idx_tickets_gestionnaire ON public.tickets USING btree (gestionnaire_id);
CREATE INDEX idx_tickets_statut ON public.tickets USING btree (statut);

-- ============================================================================
-- 4. Row Level Security et policies
-- ============================================================================

alter table public.abonnements enable row level security;
alter table public.automatisations enable row level security;
alter table public.contacts enable row level security;
alter table public.conversations_whatsapp enable row level security;
alter table public.couts_infrastructure enable row level security;
alter table public.depenses_acquisition enable row level security;
alter table public.factures enable row level security;
alter table public.integrations enable row level security;
alter table public.leads enable row level security;
alter table public.notifications enable row level security;
alter table public.parametres_compte enable row level security;
alter table public.profils enable row level security;
alter table public.programmations enable row level security;
alter table public.ticket_messages enable row level security;
alter table public.tickets enable row level security;
-- abonnements, couts_infrastructure, depenses_acquisition, leads : RLS sans policy.

create policy "automatisations du gestionnaire" on public.automatisations as permissive for all to public using ((auth.uid() = gestionnaire_id)) with check ((auth.uid() = gestionnaire_id));
create policy "contacts du gestionnaire" on public.contacts as permissive for all to public using ((auth.uid() = gestionnaire_id)) with check ((auth.uid() = gestionnaire_id));
create policy "conversations du gestionnaire" on public.conversations_whatsapp as permissive for all to public using ((auth.uid() = gestionnaire_id)) with check ((auth.uid() = gestionnaire_id));
create policy "factures visibles par leur gestionnaire" on public.factures as permissive for select to public using ((auth.uid() = gestionnaire_id));
create policy "integrations du gestionnaire" on public.integrations as permissive for all to public using ((auth.uid() = gestionnaire_id)) with check ((auth.uid() = gestionnaire_id));
create policy "notifications du gestionnaire" on public.notifications as permissive for all to public using ((auth.uid() = gestionnaire_id)) with check ((auth.uid() = gestionnaire_id));
create policy "parametres du gestionnaire" on public.parametres_compte as permissive for all to public using ((auth.uid() = gestionnaire_id)) with check ((auth.uid() = gestionnaire_id));
create policy "profil insérable par son propriétaire" on public.profils as permissive for insert to public with check ((auth.uid() = id));
create policy "profil modifiable par son propriétaire" on public.profils as permissive for update to public using ((auth.uid() = id));
create policy "profil visible par son propriétaire" on public.profils as permissive for select to public using ((auth.uid() = id));
create policy "programmations via automatisation du gestionnaire" on public.programmations as permissive for all to public using ((EXISTS ( SELECT 1
   FROM automatisations a
  WHERE ((a.id = programmations.automatisation_id) AND (a.gestionnaire_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM automatisations a
  WHERE ((a.id = programmations.automatisation_id) AND (a.gestionnaire_id = auth.uid())))));
create policy "messages via ticket du gestionnaire" on public.ticket_messages as permissive for all to public using ((EXISTS ( SELECT 1
   FROM tickets t
  WHERE ((t.id = ticket_messages.ticket_id) AND (t.gestionnaire_id = auth.uid()))))) with check ((EXISTS ( SELECT 1
   FROM tickets t
  WHERE ((t.id = ticket_messages.ticket_id) AND (t.gestionnaire_id = auth.uid())))));
create policy "tickets du gestionnaire" on public.tickets as permissive for all to public using ((auth.uid() = gestionnaire_id)) with check ((auth.uid() = gestionnaire_id));

-- ============================================================================
-- 5. GRANT (état réel)
-- ============================================================================
-- Aucun GRANT explicite dans les migrations : les privilèges viennent des
-- privilèges par défaut du schéma public (pg_default_acl), qui accordent TOUT
-- (arwdDxtm = INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER,
-- MAINTAIN) à anon, authenticated et service_role sur toute nouvelle table,
-- et EXECUTE sur toute nouvelle fonction, séquence rwU.
-- Résultat relevé sur les 15 tables du schéma public, sans exception :
--   anon          : DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE
--   authenticated : DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE
--   service_role  : DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE
-- Aucun privilège par colonne.

-- ============================================================================
-- 6. Fonctions (toutes SECURITY DEFINER, EXECUTE réservé à postgres/service_role)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.creer_automatisation_whatsapp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.automatisations (gestionnaire_id, nom, type, statut, description)
  values (
    new.id,
    'Assistant WhatsApp',
    'whatsapp',
    'inactif',
    'Répond automatiquement aux messages WhatsApp entrants selon la configuration de l''assistant.'
  );
  return new;
end;
$function$;
-- ACL: postgres=X/postgres service_role=X/postgres

CREATE OR REPLACE FUNCTION public.creer_parametres_compte_par_defaut()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.parametres_compte (gestionnaire_id)
  values (new.id);
  return new;
end;
$function$;
-- ACL: postgres=X/postgres service_role=X/postgres

CREATE OR REPLACE FUNCTION public.notifier_automatisation_activee()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.statut = 'actif' and (old.statut is distinct from 'actif') then
    insert into public.notifications (gestionnaire_id, type, titre, message, lien)
    values (
      new.gestionnaire_id,
      'automatisation_activee',
      'Automatisation activée',
      new.nom,
      '/dashboard/automatisations'
    );
  end if;
  return new;
end;
$function$;
-- ACL: postgres=X/postgres service_role=X/postgres

CREATE OR REPLACE FUNCTION public.notifier_reponse_ticket()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_gestionnaire_id uuid;
  v_titre_ticket text;
begin
  if new.auteur = 'support' then
    select gestionnaire_id, titre into v_gestionnaire_id, v_titre_ticket
    from public.tickets
    where id = new.ticket_id;

    if v_gestionnaire_id is not null then
      insert into public.notifications (gestionnaire_id, type, titre, message, lien)
      values (
        v_gestionnaire_id,
        'reponse_ticket',
        'Nouvelle réponse à votre ticket',
        v_titre_ticket,
        '/dashboard/tickets/' || new.ticket_id
      );
    end if;
  end if;
  return new;
end;
$function$;
-- ACL: postgres=X/postgres service_role=X/postgres

CREATE OR REPLACE FUNCTION public.notifier_ticket_resolu()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.statut = 'resolu' and (old.statut is distinct from 'resolu') then
    insert into public.notifications (gestionnaire_id, type, titre, message, lien)
    values (
      new.gestionnaire_id,
      'ticket_resolu',
      'Ticket résolu',
      new.titre,
      '/dashboard/tickets/' || new.id
    );
  end if;
  return new;
end;
$function$;
-- ACL: postgres=X/postgres service_role=X/postgres

-- ============================================================================
-- 7. Déclencheurs
-- ============================================================================

CREATE TRIGGER trg_creer_automatisation_whatsapp AFTER INSERT ON public.profils FOR EACH ROW EXECUTE FUNCTION creer_automatisation_whatsapp();
CREATE TRIGGER trg_creer_parametres_compte_par_defaut AFTER INSERT ON public.profils FOR EACH ROW EXECUTE FUNCTION creer_parametres_compte_par_defaut();
CREATE TRIGGER trg_notifier_automatisation_activee AFTER UPDATE OF statut ON public.automatisations FOR EACH ROW EXECUTE FUNCTION notifier_automatisation_activee();
CREATE TRIGGER trg_notifier_reponse_ticket AFTER INSERT ON public.ticket_messages FOR EACH ROW EXECUTE FUNCTION notifier_reponse_ticket();
CREATE TRIGGER trg_notifier_ticket_resolu AFTER UPDATE OF statut ON public.tickets FOR EACH ROW EXECUTE FUNCTION notifier_ticket_resolu();

-- ============================================================================
-- 8. Commentaires
-- ============================================================================

comment on table public.abonnements is 'Suivi des abonnements clients (backoffice admin uniquement, /admin/facturation). Chaque paiement encaissé est enregistré comme une ligne dans factures (statut=''payee'') plutôt que dans une table séparée.';
comment on column public.abonnements.sante_paiement is 'Indicateur qualitatif A/B/C/D, purement informatif pour l''instant : aucune action de ce chantier ne le modifie (toujours ''A'' à la création).';
comment on column public.abonnements.statut_paiement is 'Recalculé (et réécrit) à chaque chargement de /admin/facturation à partir de date_prochain_paiement, sauf ''resilie'' qui est un état terminal manuel jamais recalculé automatiquement.';
comment on table public.couts_infrastructure is 'Coûts d''infrastructure mensuels par poste (backoffice admin, /admin/finances). mois est toujours le premier jour du mois (ex: 2026-09-01).';
comment on table public.depenses_acquisition is 'Dépense d''acquisition (marketing/commercial) saisie manuellement par mois — sert uniquement au calcul du CAC sur /admin/finances, distincte de couts_infrastructure.';
comment on column public.integrations.cle_api_chiffree is 'Clé API chiffrée (AES-256-GCM, voir src/lib/integrations/chiffrement.ts). Jamais stockée ni renvoyée en clair.';
comment on column public.integrations.config is 'Configuration spécifique au fournisseur, ex. Notion : {"database_id": "...", "mapping": {"nom": "...", "telephone": "...", "email": "...", "statut": "..."}}. Null si non applicable/non configurée.';
comment on column public.integrations.derniere_verification is 'Horodatage de la dernière tentative de vérification de la clé API (appel whoami/infos de compte côté fournisseur), quand ce fournisseur en propose une.';
comment on column public.integrations.message_erreur is 'Message d''erreur de la dernière vérification échouée. La clé reste stockée (statut=''erreur'') pour permettre une correction.';
comment on table public.leads is 'CRM commercial interne (pipeline de prospects AkilAI, /admin/crm) — distinct du CRM client (table contacts) qui gère les contacts WhatsApp de chaque gestionnaire.';
comment on column public.leads.gestionnaire_id_converti is 'Renseigné une fois le lead converti en client réel via "Convertir en client" (/api/admin/write, action lead.convertir). Null tant que non converti.';
comment on column public.leads.source is 'Origine libre du lead (ex: closer, entrant, recommandation) — pas de liste fermée.';
comment on column public.parametres_compte.crm_actif is 'CRM actif pour ce compte : crm_akilai (natif, par défaut) ou un fournisseur externe connecté (hubspot/notion/airtable). Détermine uniquement l''affichage des cartes Intégrations pour l''instant, pas de bascule fonctionnelle réelle.';
comment on column public.parametres_compte.plan is 'Plan tarifaire choisi par le gestionnaire, affiché en badge dans la sidebar. Purement informatif pour l''instant (pas de logique de limites/facturation associée).';
comment on column public.parametres_compte.whatsapp_mode_connexion is 'Comment numero_whatsapp a été configuré : ''manuel'' (saisi à la main, comportement historique) ou ''embedded_signup'' (WhatsApp Embedded Signup via Twilio Tech Provider, mode coexistence). numero_whatsapp reste la colonne utilisée par le webhook dans les deux cas.';
comment on column public.parametres_compte.whatsapp_phone_number_id is 'Phone Number ID Meta associé au numéro WhatsApp Business connecté via Embedded Signup. Null en mode manuel.';
comment on column public.parametres_compte.whatsapp_waba_id is 'WhatsApp Business Account ID Meta, renseigné automatiquement une fois le flow Embedded Signup terminé (mode embedded_signup). Null en mode manuel.';
comment on column public.profils.est_admin is 'Accès au backoffice admin (/admin/*) — vérifié par le middleware. Jamais modifiable depuis le dashboard client.';
comment on column public.profils.notes is 'Notes internes libres sur ce gestionnaire, éditables et visibles uniquement depuis le backoffice admin (onglet "Notes admin" de la fiche client).';
comment on column public.tickets.lu_par_gestionnaire is 'Passe à false quand un message support est ajouté (voir /api/admin/write, action ticket.addMessageSupport), repasse à true dès que le gestionnaire consulte la fiche ticket côté client (/dashboard/tickets/[id]).';

-- ============================================================================
-- 9. Storage
-- ============================================================================
-- Buckets : audios-whatsapp (privé), factures (privé) ; aucune limite de taille
-- ni de type MIME.

create policy "lecture des audios par leur propriétaire" on storage.objects as permissive for select to public using (((bucket_id = 'audios-whatsapp'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));
create policy "lecture des factures par leur propriétaire" on storage.objects as permissive for select to public using (((bucket_id = 'factures'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));
-- Aucune policy insert/update/delete : écriture réservée à service_role.
