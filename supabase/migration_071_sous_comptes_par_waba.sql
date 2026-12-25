-- Migration 071 : un sous-compte Twilio par WABA (et non plus par gestionnaire).
-- Twilio n'accepte qu'un compte WhatsApp Business par compte ou sous-compte
-- (erreur 63102 « Account already linked with another WABA ID »). Un client
-- qui relie un numéro d'un autre WABA reçoit donc un sous-compte de plus.
-- Rien d'existant n'est migré : chaque sous-compte garde ses numéros ; on
-- note seulement le WABA de ceux qui ont déjà un Sender.

alter table public.sous_comptes_twilio add column if not exists waba_id text;

alter table public.sous_comptes_twilio
  add constraint sous_comptes_twilio_waba_id_check check (waba_id is null or waba_id ~ '^[0-9]{5,25}$');

-- WABA des sous-comptes déjà utilisés : celui du numéro qui y a un Sender.
update public.sous_comptes_twilio s
set waba_id = c.waba_id
from public.channel_accounts c
where c.canal = 'whatsapp'
  and c.twilio_sous_compte_sid = s.account_sid
  and c.twilio_sender_sid is not null
  and c.waba_id ~ '^[0-9]{5,25}$'
  and s.waba_id is null;

-- Plusieurs sous-comptes par gestionnaire : la clé devient le SID.
alter table public.sous_comptes_twilio drop constraint sous_comptes_twilio_pkey;
alter table public.sous_comptes_twilio drop constraint sous_comptes_twilio_account_sid_key;
alter table public.sous_comptes_twilio add constraint sous_comptes_twilio_pkey primary key (account_sid);
create index if not exists sous_comptes_twilio_gestionnaire_idx on public.sous_comptes_twilio (gestionnaire_id);
-- Un WABA n'a qu'un sous-compte.
create unique index if not exists sous_comptes_twilio_waba_unique on public.sous_comptes_twilio (waba_id) where waba_id is not null;

-- Droits inchangés : table du backoffice, service_role seulement (RLS sans policy).

-- Jeton de gestion WhatsApp du client : la contrainte de la migration 022
-- (« aucun jeton sur une ligne whatsapp ») datait d'avant sa conservation et
-- refusait chaque enregistrement (23514, inscription du 25/12 à 01:11). La
-- colonne reste illisible par le navigateur (aucun GRANT de colonne).
alter table public.channel_accounts drop constraint if exists channel_accounts_jeton_hors_whatsapp;
