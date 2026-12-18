-- ============================================================================
-- Migration 038 : profil de l'entreprise (questionnaire d'accueil) et
-- démarrage guidé.
--
-- Une ligne par compte (gestionnaire) :
--   - réponses du questionnaire : secteur (code STABLE + libellé ; pour
--     « autre », le libellé est le texte saisi), taille, site ou page,
--     objectifs et langues des clients (codes), servira à pré-configurer
--     l'assistant par métier ;
--   - questionnaire_rempli_le / questionnaire_passe_le : le questionnaire
--     n'est plus proposé dès que l'une des deux est renseignée ;
--   - demarrage_masque_le / demarrage_termine_vu_le : carte « Démarrage » de
--     l'Accueil masquée par le client, ou félicitations vues.
-- Lecture par le client de sa propre ligne ; écritures par le serveur
-- (service_role) uniquement, comme toutes les tables métier depuis la 019.
--
-- Les comptes admin, les comptes de test et les comptes de démonstration
-- des examens (meta-review, linkedin-review) sont marqués « déjà remplis »
-- pour ne jamais voir le questionnaire ; les comptes de démonstration ont
-- aussi le démarrage masqué (mêmes écrans qu'avant pour les examinateurs).
-- ============================================================================

create table if not exists public.profils_entreprise (
  gestionnaire_id uuid primary key references public.profils(id) on delete cascade,
  secteur_code text check (secteur_code is null or secteur_code in (
    'commerce', 'ecommerce', 'restauration', 'beaute_bien_etre', 'sante', 'immobilier',
    'hotellerie_tourisme', 'education_formation', 'services_professionnels', 'artisanat_btp',
    'agence_marketing', 'evenementiel', 'transport_logistique', 'association_ong', 'autre')),
  secteur_libelle text check (secteur_libelle is null or char_length(secteur_libelle) <= 120),
  taille text check (taille is null or taille in ('1', '2_10', '11_50', '51_200', 'plus_200')),
  site_web text check (site_web is null or (char_length(site_web) <= 300 and site_web ~* '^https?://')),
  objectifs text[] not null default '{}' check (objectifs <@ array[
    'repondre_vite', 'rendez_vous', 'vendre_commandes', 'publier_reseaux', 'relancer_fideliser']::text[]),
  langues text[] not null default '{}' check (langues <@ array['fr', 'wo', 'en', 'autre']::text[]),
  langue_autre text check (langue_autre is null or char_length(langue_autre) <= 60),
  questionnaire_rempli_le timestamptz,
  questionnaire_passe_le timestamptz,
  demarrage_masque_le timestamptz,
  demarrage_termine_vu_le timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profils_entreprise is 'Profil de l''entreprise (questionnaire d''accueil) et état du démarrage guidé ; une ligne par compte.';
comment on column public.profils_entreprise.secteur_code is 'Code stable du secteur (ne jamais renommer : sert à pré-configurer l''assistant par métier).';
comment on column public.profils_entreprise.secteur_libelle is 'Libellé du secteur au moment de la saisie ; texte libre si secteur_code = autre.';

alter table public.profils_entreprise enable row level security;

drop policy if exists "profils_entreprise lecture du gestionnaire" on public.profils_entreprise;
create policy "profils_entreprise lecture du gestionnaire" on public.profils_entreprise
  for select to authenticated using ((select auth.uid()) = gestionnaire_id);

revoke all on public.profils_entreprise from anon, authenticated;
grant select on public.profils_entreprise to authenticated;
grant select, insert, update, delete on public.profils_entreprise to service_role;

-- Comptes qui ne doivent jamais voir le questionnaire : admin et test.
insert into public.profils_entreprise (gestionnaire_id, questionnaire_passe_le)
select p.id, now() from public.profils p
where p.est_admin or coalesce(p.compte_test, false)
on conflict (gestionnaire_id) do update
  set questionnaire_passe_le = coalesce(public.profils_entreprise.questionnaire_passe_le, excluded.questionnaire_passe_le);

-- Comptes de démonstration des examens : questionnaire et démarrage masqués.
insert into public.profils_entreprise (gestionnaire_id, questionnaire_passe_le, demarrage_masque_le)
select u.id, now(), now() from auth.users u
join public.profils p on p.id = u.id
where u.email in ('meta-review@akilai.sn', 'linkedin-review@akilai.sn')
on conflict (gestionnaire_id) do update
  set questionnaire_passe_le = coalesce(public.profils_entreprise.questionnaire_passe_le, excluded.questionnaire_passe_le),
      demarrage_masque_le = coalesce(public.profils_entreprise.demarrage_masque_le, excluded.demarrage_masque_le);
