-- Plan 169, stage 4b — non-secret consent fields on bank_accounts: written by
-- bank_feed_create_session for new and renewed rows, readable by the
-- household, never client-writable; RPC grants unchanged. Fictional fixtures.
begin;

create extension if not exists pgtap with schema extensions;
select plan(17);

insert into auth.users(id, email) values
  ('69130000-0000-4000-8000-000000000001', 'consent-owner@example.invalid'),
  ('69130000-0000-4000-8000-000000000002', 'consent-partner@example.invalid');
insert into public.households(id, name) values
  ('69130000-0000-4000-8000-0000000000a1', 'Consent fixture household');
insert into public.household_members(household_id, user_id, role) values
  ('69130000-0000-4000-8000-0000000000a1', '69130000-0000-4000-8000-000000000001', 'owner'),
  ('69130000-0000-4000-8000-0000000000a1', '69130000-0000-4000-8000-000000000002', 'member');

-- ---------------------------------------------------------------------------
-- Schema + grants
-- ---------------------------------------------------------------------------
select has_column('public', 'bank_accounts', 'aspsp_name', 'bank_accounts has aspsp_name');
select has_column('public', 'bank_accounts', 'aspsp_country', 'bank_accounts has aspsp_country');
select has_column('public', 'bank_accounts', 'consent_valid_until', 'bank_accounts has consent_valid_until');
select hasnt_column('public', 'bank_accounts', 'eb_session_id', 'the EB session id is never copied to bank_accounts');
select ok(
  not has_column_privilege('authenticated', 'public.bank_accounts', 'aspsp_name', 'update')
  and not has_column_privilege('authenticated', 'public.bank_accounts', 'aspsp_country', 'update')
  and not has_column_privilege('authenticated', 'public.bank_accounts', 'consent_valid_until', 'update'),
  'clients have no UPDATE privilege on the consent fields');
select ok(
  has_column_privilege('authenticated', 'public.bank_accounts', 'display_name', 'update')
  and has_column_privilege('authenticated', 'public.bank_accounts', 'fronted_by', 'update')
  and not has_table_privilege('authenticated', 'public.bank_accounts', 'insert'),
  'the client column grants are unchanged (display_name, fronted_by; no insert)');
select ok(
  not has_function_privilege('anon', 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)', 'execute')
  and not has_function_privilege('public', 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)', 'execute'),
  'create_session is still service_role only');
select ok(
  (select prosecdef and proconfig @> array['search_path=""'] from pg_proc
    where oid = 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)'::regprocedure),
  'create_session is still SECURITY DEFINER with an empty search_path');

-- ---------------------------------------------------------------------------
-- First link: new rows carry the session's bank, country and expiry.
-- ---------------------------------------------------------------------------
set local role service_role;
select is(
  public.bank_feed_create_session('69130000-0000-4000-8000-000000000001', 'fict-consent-session-1',
    'Fiktiv Bank', 'SE', '2026-12-20T10:00:00Z', 'a',
    '[{"eb_account_uid":"c-uid-1","display_name":"Fiktivt kort","masked_identifier":null,"currency":"SEK","identification_hash":"fict-consent-hash-1"},
      {"eb_account_uid":"c-uid-2","display_name":"Utan hash","masked_identifier":null,"currency":"SEK"}]'::jsonb),
  '{"linked_new":2,"renewed":0,"stale_eb_session_ids":[]}'::jsonb,
  'the first link inserts two accounts');
reset role;

select is(
  (select count(*)::integer from public.bank_accounts
    where user_id = '69130000-0000-4000-8000-000000000001'
      and aspsp_name = 'Fiktiv Bank' and aspsp_country = 'SE'
      and consent_valid_until = '2026-12-20T10:00:00Z'::timestamptz),
  2, 'new rows carry the session aspsp_name, aspsp_country and valid_until');

-- ---------------------------------------------------------------------------
-- Renewal: the matched row takes the NEW session's values.
-- ---------------------------------------------------------------------------
set local role service_role;
select is(
  public.bank_feed_create_session('69130000-0000-4000-8000-000000000001', 'fict-consent-session-2',
    'Fiktiv Bank Norge', 'NO', '2027-06-01T10:00:00Z', 'a',
    '[{"eb_account_uid":"c-uid-1b","display_name":"Fiktivt kort","masked_identifier":null,"currency":"SEK","identification_hash":"fict-consent-hash-1"}]'::jsonb),
  '{"linked_new":0,"renewed":1,"stale_eb_session_ids":[]}'::jsonb,
  'renewal re-points the hashed account');
reset role;

select is(
  (select row(aspsp_name, aspsp_country, consent_valid_until)::text from public.bank_accounts
    where identification_hash = 'fict-consent-hash-1'),
  row('Fiktiv Bank Norge', 'NO', '2027-06-01T10:00:00Z'::timestamptz)::text,
  'the renewed row carries the new session bank, country and valid_until');
select is(
  (select consent_valid_until from public.bank_accounts
    where user_id = '69130000-0000-4000-8000-000000000001' and identification_hash is null),
  '2026-12-20T10:00:00Z'::timestamptz,
  'the unmatched account keeps its own session expiry');

-- ---------------------------------------------------------------------------
-- Client access. The rows are picked by bank name: clients cannot filter on
-- identification_hash (plan 170 F4), and doing so here would refuse the
-- updates below for the wrong reason.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"69130000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$update public.bank_accounts set consent_valid_until = '2099-01-01T00:00:00Z' where aspsp_name = 'Fiktiv Bank Norge'$$,
  '42501', null, 'the owner cannot extend consent_valid_until');
select throws_ok(
  $$update public.bank_accounts set aspsp_name = 'Annan bank', aspsp_country = 'SE' where aspsp_name = 'Fiktiv Bank Norge'$$,
  '42501', null, 'the owner cannot change aspsp_name/aspsp_country');

set local request.jwt.claims to '{"sub":"69130000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(
  (select row(aspsp_name, aspsp_country, consent_valid_until)::text from public.bank_accounts
    where aspsp_name = 'Fiktiv Bank Norge'),
  row('Fiktiv Bank Norge', 'NO', '2027-06-01T10:00:00Z'::timestamptz)::text,
  'the partner can read the consent fields');
reset role;

select throws_ok(
  $$update public.bank_accounts set aspsp_country = 'DK' where identification_hash = 'fict-consent-hash-1'$$,
  '23514', null, 'aspsp_country is limited to SE/NO');

select * from finish();
rollback;
