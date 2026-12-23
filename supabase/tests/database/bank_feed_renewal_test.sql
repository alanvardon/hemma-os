-- Plan 169, stage 3b — consent renewal keeps linked accounts: matching by
-- identification_hash, cursor/fronted_by/name/inbox kept, stale session
-- revoked and reported, per-user and current-household scoping, grants.
-- Fictional fixtures only.
begin;

create extension if not exists pgtap with schema extensions;
select plan(27);

-- A (owner) + B (partner) in household 1; C in household 2 who linked the
-- same (fictional) card hash in household 1 before leaving.
insert into auth.users(id, email) values
  ('69120000-0000-4000-8000-000000000001', 'renew-owner@example.invalid'),
  ('69120000-0000-4000-8000-000000000002', 'renew-partner@example.invalid'),
  ('69120000-0000-4000-8000-000000000003', 'renew-leaver@example.invalid');
insert into public.households(id, name) values
  ('69120000-0000-4000-8000-0000000000a1', 'Renewal fixture household'),
  ('69120000-0000-4000-8000-0000000000a2', 'Renewal other household');
insert into public.household_members(household_id, user_id, role) values
  ('69120000-0000-4000-8000-0000000000a1', '69120000-0000-4000-8000-000000000001', 'owner'),
  ('69120000-0000-4000-8000-0000000000a1', '69120000-0000-4000-8000-000000000002', 'member'),
  ('69120000-0000-4000-8000-0000000000a2', '69120000-0000-4000-8000-000000000003', 'owner');

-- C's old link in household 1 (C has since moved to household 2).
insert into private.bank_sessions(id, user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until)
values ('69220000-0000-4000-8000-000000000003', '69120000-0000-4000-8000-000000000003',
        '69120000-0000-4000-8000-0000000000a1', 'fict-renew-session-leaver', 'Fiktiv Bank', 'SE', now() + interval '30 days');
insert into public.bank_accounts(id, user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by,
                                 synced_through, identification_hash)
values ('69320000-0000-4000-8000-000000000003', '69120000-0000-4000-8000-000000000003',
        '69120000-0000-4000-8000-0000000000a1', '69220000-0000-4000-8000-000000000003',
        'fict-leaver-uid', 'Gammalt kort', 'SEK', 'b', '2026-10-01', 'fict-hash-leaver');

-- ---------------------------------------------------------------------------
-- Schema + grants
-- ---------------------------------------------------------------------------
select has_column('public', 'bank_accounts', 'identification_hash', 'bank_accounts has identification_hash');
select ok(
  not has_column_privilege('authenticated', 'public.bank_accounts', 'identification_hash', 'update'),
  'clients cannot update identification_hash');
select ok(
  not has_column_privilege('authenticated', 'public.bank_accounts', 'identification_hash', 'select'),
  'clients cannot read identification_hash (plan 170 F4)');
select ok(
  not has_function_privilege('anon', 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)', 'execute')
  and not has_function_privilege('public', 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)', 'execute'),
  'create_session is still not executable by anon/authenticated/PUBLIC');
select ok(
  has_function_privilege('service_role', 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)', 'execute'),
  'service_role can still execute create_session');
select ok(
  (select prosecdef and proconfig @> array['search_path=""'] from pg_proc
    where oid = 'public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)'::regprocedure),
  'create_session is SECURITY DEFINER with an empty search_path');

-- ---------------------------------------------------------------------------
-- First link: two hashed accounts + one without a hash.
-- ---------------------------------------------------------------------------
set local role service_role;
select is(
  public.bank_feed_create_session('69120000-0000-4000-8000-000000000001', 'fict-renew-session-1',
    'Fiktiv Bank', 'SE', now() + interval '10 days', 'a',
    '[{"eb_account_uid":"old-uid-1","display_name":"Fiktivt kort","masked_identifier":null,"currency":"SEK","identification_hash":"fict-hash-1"},
      {"eb_account_uid":"old-uid-2","display_name":"Fiktivt kort 2","masked_identifier":"•••• 1111","currency":"SEK","identification_hash":"fict-hash-2"},
      {"eb_account_uid":"old-uid-3","display_name":"Utan hash","masked_identifier":null,"currency":"SEK"}]'::jsonb),
  '{"linked_new":3,"renewed":0,"stale_eb_session_ids":[]}'::jsonb,
  'the first link inserts three new accounts');
reset role;

create temporary table renew_ids on commit drop as
  select eb_account_uid as uid, id from public.bank_accounts where user_id = '69120000-0000-4000-8000-000000000001';
grant select on renew_ids to service_role;

-- History on account 1: cursor, user edits, an error, a dismissed inbox row.
update public.bank_accounts
   set synced_through = '2026-11-20', display_name = 'Mitt kort', fronted_by = 'b', last_sync_error = 'consent_expired'
 where id = (select id from renew_ids where uid = 'old-uid-1');
insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge, state, decided_at)
values ('69120000-0000-4000-8000-000000000001', (select id from renew_ids where uid = 'old-uid-1'),
        'fict-ext-1', '2026-11-15', 'Fiktiv butik', 199.00, 'dismissed', now());

-- ---------------------------------------------------------------------------
-- Renewal: hashes 1 and 2 return with new uids, plus a new hashed account.
-- ---------------------------------------------------------------------------
set local role service_role;
select is(
  public.bank_feed_create_session('69120000-0000-4000-8000-000000000001', 'fict-renew-session-2',
    'Fiktiv Bank', 'SE', now() + interval '180 days', 'a',
    '[{"eb_account_uid":"new-uid-1","display_name":"Bankens namn","masked_identifier":"•••• 4821","currency":"SEK","identification_hash":"fict-hash-1"},
      {"eb_account_uid":"new-uid-2","display_name":"Bankens namn 2","masked_identifier":"•••• 2222","currency":"SEK","identification_hash":"fict-hash-2"},
      {"eb_account_uid":"new-uid-4","display_name":"Nytt kort","masked_identifier":null,"currency":"SEK","identification_hash":"fict-hash-4"}]'::jsonb),
  '{"linked_new":1,"renewed":2,"stale_eb_session_ids":[]}'::jsonb,
  'renewal re-points two accounts and links one new; old session still holds the hashless account');
reset role;

select is(
  (select row(eb_account_uid, synced_through, display_name, fronted_by, last_sync_error)::text
     from public.bank_accounts where id = (select id from renew_ids where uid = 'old-uid-1')),
  row('new-uid-1', '2026-11-20'::date, 'Mitt kort', 'b', null::text)::text,
  'the renewed account keeps id, cursor, name and fronted_by; gets the new uid; error cleared');
select is(
  (select s.eb_session_id from public.bank_accounts a join private.bank_sessions s on s.id = a.session_id
    where a.id = (select id from renew_ids where uid = 'old-uid-1')),
  'fict-renew-session-2', 'the renewed account points at the new session');
select is(
  (select masked_identifier from public.bank_accounts where id = (select id from renew_ids where uid = 'old-uid-1')),
  '•••• 4821', 'a missing masked identifier is filled in on renewal');
select is(
  (select masked_identifier from public.bank_accounts where id = (select id from renew_ids where uid = 'old-uid-2')),
  '•••• 1111', 'an existing masked identifier is kept');
select is(
  (select state from public.bank_inbox where ext_id = 'fict-ext-1'),
  'dismissed', 'the inbox row survives renewal and stays dismissed');

set local role service_role;
select is(
  public.bank_feed_insert_inbox('69120000-0000-4000-8000-000000000001', (select id from renew_ids where uid = 'old-uid-1'),
    '[{"ext_id":"fict-ext-1","date_purchased":"2026-11-15","description":"Fiktiv butik","charge":199}]'::jsonb),
  0, 're-fetching the dismissed transaction after renewal inserts nothing');
select is(
  (select array_agg(eb_account_uid order by eb_account_uid)
     from public.bank_feed_syncable_accounts('69120000-0000-4000-8000-000000000001')),
  array['new-uid-1', 'new-uid-2', 'new-uid-4', 'old-uid-3'],
  'the syncable set is the renewed + new accounts and the untouched hashless one');
reset role;

select is(
  (select count(*) from public.bank_accounts where user_id = '69120000-0000-4000-8000-000000000001'),
  4::bigint, 'no duplicate rows were created for the renewed accounts');
select ok(
  (select revoked_at is null from private.bank_sessions where eb_session_id = 'fict-renew-session-1'),
  'a previous session that still has an account is not revoked');

-- ---------------------------------------------------------------------------
-- Second renewal covering the rest (hashless account comes back as new).
-- ---------------------------------------------------------------------------
-- Move the hashless account off session 1 the only way possible: a fresh
-- session that renews hash 1/2/4 again leaves session 2 empty.
set local role service_role;
select is(
  public.bank_feed_create_session('69120000-0000-4000-8000-000000000001', 'fict-renew-session-3',
    'Fiktiv Bank', 'SE', now() + interval '180 days', 'a',
    '[{"eb_account_uid":"newer-uid-1","display_name":"x","masked_identifier":null,"currency":"SEK","identification_hash":"fict-hash-1"},
      {"eb_account_uid":"newer-uid-2","display_name":"x","masked_identifier":null,"currency":"SEK","identification_hash":"fict-hash-2"},
      {"eb_account_uid":"newer-uid-4","display_name":"x","masked_identifier":null,"currency":"SEK","identification_hash":"fict-hash-4"}]'::jsonb),
  '{"linked_new":0,"renewed":3,"stale_eb_session_ids":["fict-renew-session-2"]}'::jsonb,
  'a session left without accounts is returned as stale');
reset role;
select ok(
  (select revoked_at is not null from private.bank_sessions where eb_session_id = 'fict-renew-session-2'),
  'the stale session is marked revoked');
select ok(
  (select revoked_at is null from private.bank_sessions where eb_session_id = 'fict-renew-session-1'),
  'the session still holding the hashless account stays live');
select is(
  (select synced_through from public.bank_accounts where id = (select id from renew_ids where uid = 'old-uid-1')),
  '2026-11-20'::date, 'the cursor survives a second renewal');

-- ---------------------------------------------------------------------------
-- Scoping: another user's identical hash; a household the user left.
-- ---------------------------------------------------------------------------
set local role service_role;
select is(
  public.bank_feed_create_session('69120000-0000-4000-8000-000000000002', 'fict-renew-session-partner',
    'Fiktiv Bank', 'SE', now() + interval '180 days', 'b',
    '[{"eb_account_uid":"partner-uid-1","display_name":"Partnerns","masked_identifier":null,"currency":"SEK","identification_hash":"fict-hash-1"}]'::jsonb),
  '{"linked_new":1,"renewed":0,"stale_eb_session_ids":[]}'::jsonb,
  'another user''s identical hash does not match and does not collide');
select is(
  public.bank_feed_create_session('69120000-0000-4000-8000-000000000003', 'fict-renew-session-leaver-2',
    'Fiktiv Bank', 'SE', now() + interval '180 days', 'a',
    '[{"eb_account_uid":"leaver-new-uid","display_name":"Kort","masked_identifier":null,"currency":"SEK","identification_hash":"fict-hash-leaver"}]'::jsonb),
  '{"linked_new":1,"renewed":0,"stale_eb_session_ids":[]}'::jsonb,
  'an account in a household the user left does not match (new row in the current household)');
reset role;
select is(
  (select row(session_id, eb_account_uid, synced_through)::text from public.bank_accounts
    where id = '69320000-0000-4000-8000-000000000003'),
  row('69220000-0000-4000-8000-000000000003'::uuid, 'fict-leaver-uid', '2026-10-01'::date)::text,
  'the left-household account is untouched');
select is(
  (select eb_account_uid from public.bank_accounts where id = (select id from renew_ids where uid = 'old-uid-1')),
  'newer-uid-1', 'A''s account was not taken over by the partner''s link');

-- ---------------------------------------------------------------------------
-- NOK still rejected (D5), atomically.
-- ---------------------------------------------------------------------------
set local role service_role;
select throws_ok(
  $$select public.bank_feed_create_session('69120000-0000-4000-8000-000000000001', 'fict-renew-session-nok',
    'Fiktiv Bank', 'NO', now() + interval '180 days', 'a',
    '[{"eb_account_uid":"nok-uid","display_name":"Norskt","masked_identifier":null,"currency":"NOK","identification_hash":"fict-hash-1"}]'::jsonb)$$,
  '23514', null, 'a NOK account is rejected even when its hash matches an existing row');
reset role;
select ok(
  (select eb_account_uid = 'newer-uid-1' and currency = 'SEK' from public.bank_accounts
    where id = (select id from renew_ids where uid = 'old-uid-1'))
  and not exists (select 1 from private.bank_sessions where eb_session_id = 'fict-renew-session-nok'),
  'the rejected call changed nothing');

select * from finish();
rollback;
