-- Migration 086 : un seul métier « Commerce » (boutique physique et vente en
-- ligne). Le code « ecommerce » disparaît, « commerce » est celui du module.
-- Seul le métier change : consignes, questions fréquentes, sujets, outils et
-- réglages des assistants ne sont pas touchés. Rejouable.

select set_config('akilai.changement_metier', 'admin', false);
select set_config('akilai.changement_secteur', 'admin', false);

update public.automatisations set metier_code = 'commerce' where metier_code = 'ecommerce';
update public.formulaires_demande set metier_code = 'commerce' where metier_code = 'ecommerce';

update public.profils_entreprise
   set secteur_code = 'commerce', secteur_libelle = 'Commerce'
 where secteur_code = 'ecommerce' or (secteur_code = 'commerce' and secteur_libelle is distinct from 'Commerce');

-- Métiers ouverts : « ecommerce » remplacé, sans doublon ni répétition du secteur.
update public.profils_entreprise p
   set metiers_supplementaires = coalesce((
         select array_agg(m order by rang)
           from (select case when x = 'ecommerce' then 'commerce' else x end as m, min(o) as rang
                   from unnest(p.metiers_supplementaires) with ordinality as t(x, o)
                  group by 1) d
          where m is distinct from p.secteur_code), '{}')
 where 'ecommerce' = any(p.metiers_supplementaires) or p.secteur_code = any(p.metiers_supplementaires);

select set_config('akilai.changement_metier', '', false);
select set_config('akilai.changement_secteur', '', false);

alter table public.profils_entreprise drop constraint if exists profils_entreprise_secteur_code_check;
alter table public.profils_entreprise add constraint profils_entreprise_secteur_code_check check (secteur_code is null or secteur_code in
  ('commerce', 'restauration', 'beaute_bien_etre', 'sante', 'immobilier', 'hotellerie_tourisme', 'education_formation', 'services_professionnels', 'artisanat_btp', 'agence_marketing', 'evenementiel', 'transport_logistique', 'association_ong', 'autre'));

alter table public.automatisations drop constraint if exists automatisations_metier_code_check;
alter table public.automatisations add constraint automatisations_metier_code_check check (metier_code is null or metier_code in
  ('commerce', 'restauration', 'beaute_bien_etre', 'sante', 'immobilier', 'hotellerie_tourisme', 'education_formation', 'services_professionnels', 'artisanat_btp', 'agence_marketing', 'evenementiel', 'transport_logistique', 'association_ong', 'autre'));
