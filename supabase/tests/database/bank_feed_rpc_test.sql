-- Plan 169, stage 3 — service-role RPCs of the bank-feed Edge Function:
-- grants, ownership scoping, state lifecycle, household-leave exclusion,
-- idempotent inbox insert, and table CHECKs through the RPCs.
-- Fictional fixtures only.
begin;

create extension if not exists pgtap with schema extensions;
select plan(75);

-- Users: A (owner) + B (partner) in household 1, C alone in household 2,
-- D who linked a card in household 1 and has since moved to household 2.
insert into auth.users(id, email) values
  ('69110000-0000-4000-8000-000000000001', 'rpc-owner@example.invalid'),
  ('69110000-0000-4000-8000-000000000002', 'rpc-partner@example.invalid'),
  ('69110000-0000-4000-8000-000000000003', 'rpc-outsider@example.invalid'),
  ('69110000-0000-4000-8000-000000000004', 'rpc-leaver@example.invalid');
insert into public.households(id, name) values
  ('69110000-0000-4000-8000-0000000000a1', 'RPC fixture household'),
  ('69110000-0000-4000-8000-0000000000a2', 'RPC outsider household');
insert into public.household_members(household_id, user_id, role) values
  ('69110000-0000-4000-8000-0000000000a1', '69110000-0000-4000-8000-000000000001', 'owner'),
  ('69110000-0000-4000-8000-0000000000a1', '69110000-0000-4000-8000-000000000002', 'member'),
  ('69110000-0000-4000-8000-0000000000a2', '69110000-0000-4000-8000-000000000003', 'owner'),
  ('69110000-0000-4000-8000-0000000000a2', '69110000-0000-4000-8000-000000000004', 'member');

-- D's session/account still carry household 1 (linked before leaving).
insert into private.bank_sessions(id, user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until)
values ('69210000-0000-4000-8000-000000000004', '69110000-0000-4000-8000-000000000004',
        '69110000-0000-4000-8000-0000000000a1', 'fictional-rpc-session-leaver', 'Fiktiv Bank', 'SE', now() + interval '90 days');
insert into public.bank_accounts(id, user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by)
values ('69310000-0000-4000-8000-000000000004', '69110000-0000-4000-8000-000000000004',
        '69110000-0000-4000-8000-0000000000a1', '69210000-0000-4000-8000-000000000004',
        'fictional-leaver-acc', 'Lämnat kort', 'SEK', 'b');

-- A's already-revoked session with one leftover account (must not sync).
insert into private.bank_sessions(id, user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until, revoked_at)
values ('69210000-0000-4000-8000-000000000009', '69110000-0000-4000-8000-000000000001',
        '69110000-0000-4000-8000-0000000000a1', 'fictional-rpc-session-revoked', 'Fiktiv Bank', 'SE',
        now() + interval '90 days', now() - interval '1 day');
insert into public.bank_accounts(id, user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by)
values ('69310000-0000-4000-8000-000000000009', '69110000-0000-4000-8000-000000000001',
        '69110000-0000-4000-8000-0000000000a1', '69210000-0000-4000-8000-000000000009',
        'fictional-revoked-acc', 'Återkallat kort', 'SEK', 'a');

-- States: expired (A), stale-household (D, issued for household 1).
insert into private.bank_auth_states(state, user_id, household_id, expires_at) values
  (repeat('e', 64), '69110000-0000-4000-8000-000000000001', '69110000-0000-4000-8000-0000000000a1', now() - interval '1 second'),
  (repeat('d', 64), '69110000-0000-4000-8000-000000000004', '69110000-0000-4000-8000-0000000000a1', now() + interval '10 minutes');

-- ---------------------------------------------------------------------------
-- Grants: service_role only.
-- ---------------------------------------------------------------------------
create temporary table rpc_sigs(sig text) on commit drop;
insert into rpc_sigs values
  ('public.bank_feed_create_auth_state(uuid, text, text, text, text)'),
  ('public.bank_feed_consume_auth_state(uuid, text)'),
  ('public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb)'),
  ('public.bank_feed_syncable_accounts(uuid, uuid)'),
  ('public.bank_feed_record_sync(uuid, uuid, date, text)'),
  ('public.bank_feed_insert_inbox(uuid, uuid, jsonb)'),
  ('public.bank_feed_disconnect(uuid, uuid)');
grant select on rpc_sigs to service_role, authenticated;

select is(
  (select count(*) from rpc_sigs where has_function_privilege('anon', sig, 'execute')),
  0::bigint, 'anon cannot execute any bank_feed RPC');
select is(
  (select count(*) from rpc_sigs where has_function_privilege('authenticated', sig, 'execute')),
  0::bigint, 'authenticated cannot execute any bank_feed RPC');
select is(
  (select count(*) from rpc_sigs where has_function_privilege('public', sig, 'execute')),
  0::bigint, 'PUBLIC cannot execute any bank_feed RPC');
select is(
  (select count(*) from rpc_sigs where has_function_privilege('service_role', sig, 'execute')),
  7::bigint, 'service_role can execute all seven bank_feed RPCs');
select is(
  (select count(*) from rpc_sigs where (select p.prosecdef from pg_proc p where p.oid = sig::regprocedure)),
  7::bigint, 'all seven are SECURITY DEFINER');
select is(
  (select count(*) from rpc_sigs
    where (select p.proconfig from pg_proc p where p.oid = sig::regprocedure) @> array['search_path=""']),
  7::bigint, 'all seven pin an empty search_path');
select ok(
  not has_function_privilege('authenticated', 'private.bank_household_of(uuid)', 'execute')
  and not has_function_privilege('anon', 'private.bank_household_of(uuid)', 'execute'),
  'clients cannot execute the household helper');

-- An authenticated caller is refused at execution, not just on paper.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"69110000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$select * from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000001')$$,
  '42501', null, 'authenticated: syncable_accounts is denied');
select throws_ok(
  $$select public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000001',
      '69310000-0000-4000-8000-000000000009', '[]'::jsonb)$$,
  '42501', null, 'authenticated: insert_inbox is denied');
select throws_ok(
  $$select * from public.bank_feed_disconnect('69110000-0000-4000-8000-000000000001',
      '69310000-0000-4000-8000-000000000009')$$,
  '42501', null, 'authenticated: disconnect is denied');
reset role;
set local role anon;
select throws_ok(
  $$select * from public.bank_feed_consume_auth_state('69110000-0000-4000-8000-000000000001', repeat('e', 64))$$,
  '42501', null, 'anon: consume_auth_state is denied');
reset role;

-- ---------------------------------------------------------------------------
-- Auth state lifecycle (as service_role)
-- ---------------------------------------------------------------------------
set local role service_role;

-- (BETWEEN would evaluate the call twice, so materialise it once.)
select ok(
  (select e between now() + interval '14 minutes' and now() + interval '16 minutes'
     from (select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000001',
             repeat('a', 64), 'Fiktiv Bank', 'SE', 'a') as e offset 0) t),
  'create_auth_state stores a state that expires in 15 minutes');
select throws_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000001', 'too-short', 'Fiktiv Bank', 'SE', 'a')$$,
  '22023', null, 'a malformed state is rejected');
select throws_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000001', repeat('b', 64), 'Fiktiv Bank', 'SE', 'c')$$,
  '23514', null, 'fronted_by outside a/b is rejected by the table CHECK');
select throws_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-0000000000ff', repeat('c', 64), 'Fiktiv Bank', 'SE', 'a')$$,
  'P0002', null, 'a user without a household cannot start');

select is(
  (select count(*) from public.bank_feed_consume_auth_state('69110000-0000-4000-8000-000000000002', repeat('a', 64))),
  0::bigint, 'consume: another user cannot use A''s state');
select is(
  (select fronted_by from public.bank_feed_consume_auth_state('69110000-0000-4000-8000-000000000001', repeat('a', 64))),
  'a', 'consume: the owner gets the state back (with fronted_by)');
select is(
  (select count(*) from public.bank_feed_consume_auth_state('69110000-0000-4000-8000-000000000001', repeat('a', 64))),
  0::bigint, 'consume: a state is single-use');
select is(
  (select count(*) from public.bank_feed_consume_auth_state('69110000-0000-4000-8000-000000000001', repeat('e', 64))),
  0::bigint, 'consume: an expired state is rejected');
select is(
  (select count(*) from public.bank_feed_consume_auth_state('69110000-0000-4000-8000-000000000004', repeat('d', 64))),
  0::bigint, 'consume: a state issued for a household the user has left is rejected');

reset role;
select is(
  (select array_agg(left(state, 1) order by state) from private.bank_auth_states
    where user_id in ('69110000-0000-4000-8000-000000000001', '69110000-0000-4000-8000-000000000004')),
  null::text[], 'consumed, expired and stale states are all deleted');

-- Wrong-user consume leaves the state usable by its owner.
select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000001', repeat('f', 64), 'Fiktiv Bank', 'SE', 'b');
select public.bank_feed_consume_auth_state('69110000-0000-4000-8000-000000000003', repeat('f', 64));
select is(
  (select count(*) from private.bank_auth_states where state = repeat('f', 64)),
  1::bigint, 'a wrong-user consume does not burn the owner''s state');

-- ---------------------------------------------------------------------------
-- At most five open link attempts per user (plan 170 F6). B starts with three
-- expired states, which must not count.
-- ---------------------------------------------------------------------------
insert into private.bank_auth_states(state, user_id, household_id, expires_at)
select repeat(c, 64), '69110000-0000-4000-8000-000000000002', '69110000-0000-4000-8000-0000000000a1', now() - interval '1 second'
  from unnest(array['0', '8', '9']) as c;

set local role service_role;
select lives_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000002', repeat(c, 64), 'Fiktiv Bank', 'SE', 'b')
      from unnest(array['1', '2', '3', '4']) as c$$,
  'create_auth_state: four open attempts are accepted, expired ones do not count');
select lives_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000002', repeat('5', 64), 'Fiktiv Bank', 'SE', 'b')$$,
  'create_auth_state: the fifth open attempt is accepted');
select throws_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000002', repeat('6', 64), 'Fiktiv Bank', 'SE', 'b')$$,
  'P0001', 'bank_feed: too many open link attempts', 'create_auth_state: the sixth open attempt is refused');
select lives_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000003', repeat('7', 64), 'Fiktiv Bank', 'SE', 'a')$$,
  'create_auth_state: another user is not affected by B''s limit');
reset role;

select is(
  (select array_agg(left(state, 1) order by state) from private.bank_auth_states
    where user_id = '69110000-0000-4000-8000-000000000002'),
  array['1', '2', '3', '4', '5'], 'only the five accepted states are stored');
select ok(
  exists (
    select 1 from pg_catalog.pg_locks
     where locktype = 'advisory' and pid = pg_catalog.pg_backend_pid() and mode = 'ExclusiveLock' and granted
       and (classid::bigint << 32) | objid::bigint
           = pg_catalog.hashtextextended('69110000-0000-4000-8000-000000000002', 17006)
  ),
  'create_auth_state holds the user''s lock, so parallel calls cannot pass the limit');

-- A slot frees up when an attempt expires or is completed.
update private.bank_auth_states set expires_at = now() - interval '1 second' where state = repeat('1', 64);
set local role service_role;
select lives_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000002', repeat('6', 64), 'Fiktiv Bank', 'SE', 'b')$$,
  'create_auth_state: an attempt that has expired makes room for a new one');
select is(
  (select count(*) from public.bank_feed_consume_auth_state('69110000-0000-4000-8000-000000000002', repeat('2', 64))),
  1::bigint, 'one of B''s attempts is completed');
select lives_ok(
  $$select public.bank_feed_create_auth_state('69110000-0000-4000-8000-000000000002', repeat('1', 64), 'Fiktiv Bank', 'SE', 'b')$$,
  'create_auth_state: a completed attempt makes room for a new one');
reset role;

-- ---------------------------------------------------------------------------
-- Session + accounts (CHECKs still apply)
-- ---------------------------------------------------------------------------
set local role service_role;

select is(
  public.bank_feed_create_session('69110000-0000-4000-8000-000000000001', 'fictional-rpc-session-1',
    'Fiktiv Bank', 'SE', now() + interval '180 days', 'a',
    '[{"eb_account_uid":"fict-uid-1","display_name":"Fiktivt kort","masked_identifier":"•••• 4821","currency":"SEK"},
      {"eb_account_uid":"fict-uid-2","display_name":"Fiktivt kort 2","masked_identifier":null,"currency":"SEK"}]'::jsonb),
  '{"linked_new":2,"renewed":0,"stale_eb_session_ids":[]}'::jsonb,
  'create_session inserts the session and both accounts');
select throws_ok(
  $$select public.bank_feed_create_session('69110000-0000-4000-8000-000000000001', 'fictional-rpc-session-nok',
    'Fiktiv Bank', 'NO', now() + interval '180 days', 'a',
    '[{"eb_account_uid":"fict-uid-nok","display_name":"Norskt kort","masked_identifier":null,"currency":"NOK"}]'::jsonb)$$,
  '23514', null, 'create_session: a NOK account is rejected by the CHECK (D5)');
select throws_ok(
  $$select public.bank_feed_create_session('69110000-0000-4000-8000-000000000001', 'fictional-rpc-session-full',
    'Fiktiv Bank', 'SE', now() + interval '180 days', 'a',
    '[{"eb_account_uid":"fict-uid-full","display_name":"Kort","masked_identifier":"1234 5678","currency":"SEK"}]'::jsonb)$$,
  '23514', null, 'create_session: more than four digits of account number is rejected');
select throws_ok(
  $$select public.bank_feed_create_session('69110000-0000-4000-8000-000000000001', 'fictional-rpc-session-empty',
    'Fiktiv Bank', 'SE', now() + interval '180 days', 'a', '[]'::jsonb)$$,
  '22023', null, 'create_session: a session without accounts is rejected');
select throws_ok(
  $$select public.bank_feed_create_session('69110000-0000-4000-8000-000000000001', 'fictional-rpc-session-1',
    'Fiktiv Bank', 'SE', now() + interval '180 days', 'a',
    '[{"eb_account_uid":"fict-uid-x","display_name":"Kort","masked_identifier":null,"currency":"SEK"}]'::jsonb)$$,
  '23505', null, 'create_session: an EB session id can be stored only once');

reset role;
select is(
  (select count(*) from private.bank_sessions
    where eb_session_id in ('fictional-rpc-session-nok', 'fictional-rpc-session-full', 'fictional-rpc-session-empty')),
  0::bigint, 'a rejected create_session leaves no session behind (atomic)');
select is(
  (select household_id from public.bank_accounts where eb_account_uid = 'fict-uid-1'),
  '69110000-0000-4000-8000-0000000000a1'::uuid, 'accounts get the user''s current household');

-- ---------------------------------------------------------------------------
-- Syncable accounts
-- ---------------------------------------------------------------------------
set local role service_role;

select is(
  (select array_agg(eb_account_uid order by eb_account_uid)
     from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000001')),
  array['fict-uid-1', 'fict-uid-2'], 'A syncs both live accounts, not the revoked session''s');
select is(
  (select eb_session_id from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000001',
     (select id from public.bank_accounts where eb_account_uid = 'fict-uid-2'))),
  'fictional-rpc-session-1', 'the optional filter returns that account with its EB session id');
select is(
  (select count(*) from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000002')),
  0::bigint, 'B (same household) cannot sync A''s accounts');
select is(
  (select count(*) from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000002',
     (select id from public.bank_accounts where eb_account_uid = 'fict-uid-1'))),
  0::bigint, 'B cannot target A''s account by id');
select is(
  (select count(*) from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000004')),
  0::bigint, 'D''s account in the household D left is not syncable');
reset role;

-- synced_recently (plan 170 F6): only a SUCCESSFUL fetch in the last 60
-- seconds holds back the next one. now() is fixed inside the transaction, so
-- the ages are exact.
select is(
  pg_catalog.pg_get_function_result('public.bank_feed_syncable_accounts(uuid, uuid)'::regprocedure),
  'TABLE(id uuid, eb_account_uid text, currency text, synced_through date, eb_session_id text, '
    || 'valid_until timestamp with time zone, synced_recently boolean)',
  'syncable_accounts returns the old columns in the old order, with synced_recently last');
select is(
  (select row(p.proacl::text, p.proowner::regrole::text, p.prosecdef, p.provolatile)::text from pg_catalog.pg_proc p
    where p.oid = 'public.bank_feed_syncable_accounts(uuid, uuid)'::regprocedure),
  row('{postgres=X/postgres,service_role=X/postgres}', 'postgres', true, 's'::"char")::text,
  'the recreated syncable_accounts has the same grants, owner and security as before');

create function pg_temp.synced_recently(p_age interval, p_error text) returns boolean
language plpgsql as $f$
begin
  update public.bank_accounts set last_sync_at = now() - p_age, last_sync_error = p_error
   where eb_account_uid = 'fict-uid-1';
  return (select s.synced_recently from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000001') s
           where s.eb_account_uid = 'fict-uid-1');
end;
$f$;
select is(pg_temp.synced_recently(null, null), false, 'synced_recently is false for an account that was never synced');
select is(pg_temp.synced_recently('30 seconds', null), true, 'synced_recently is true 30 seconds after a success');
select is(pg_temp.synced_recently('61 seconds', null), false, 'synced_recently is false 61 seconds after a success');
select is(pg_temp.synced_recently('30 seconds', 'bank_unavailable'), false,
  'synced_recently is false when the latest attempt failed, so a retry is never held back');
select is(pg_temp.synced_recently(null, 'bank_unavailable'), false,
  'synced_recently is false when the only attempt failed');
update public.bank_accounts set last_sync_at = null, last_sync_error = null where eb_account_uid = 'fict-uid-1';

-- ---------------------------------------------------------------------------
-- Inbox insert
-- ---------------------------------------------------------------------------
create temporary table rpc_acc on commit drop as
  select id from public.bank_accounts where eb_account_uid = 'fict-uid-1';
grant select on rpc_acc to service_role;

select is(
  public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000001', (select id from rpc_acc),
    '[{"ext_id":"r-1","date_purchased":"2026-11-30","description":"Fiktiv matbutik","charge":249},
      {"ext_id":"r-2","date_purchased":"2026-12-01","description":"Fiktiv återbetalning","charge":-120.5}]'::jsonb),
  2, 'insert_inbox inserts two new rows');
select is(
  public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000001', (select id from rpc_acc),
    '[{"ext_id":"r-1","date_purchased":"2026-11-30","description":"Fiktiv matbutik","charge":249},
      {"ext_id":"r-2","date_purchased":"2026-12-01","description":"Fiktiv återbetalning","charge":-120.5}]'::jsonb),
  0, 'insert_inbox is idempotent: the same rows again insert 0');
select is(
  public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000001', (select id from rpc_acc),
    '[{"ext_id":"r-3","date_purchased":"2026-12-02","description":"Fiktivt apotek","charge":89.9},
      {"ext_id":"r-3","date_purchased":"2026-12-02","description":"Fiktivt apotek","charge":89.9}]'::jsonb),
  1, 'a duplicate ext_id within one batch is inserted once');
select is(
  public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000001', (select id from rpc_acc), '[]'::jsonb),
  0, 'an empty batch inserts nothing');
select throws_ok(
  format($$select public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000001', %L,
    '[{"ext_id":"r-4","date_purchased":"2026-12-02","description":"x","charge":1.005}]'::jsonb)$$, (select id from rpc_acc)),
  '22023', null, 'a charge with three decimals is rejected, not rounded');
select throws_ok(
  format($$select public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000001', %L,
    '[{"ext_id":"r-5","date_purchased":"2026-12-02","description":"x","charge":0}]'::jsonb)$$, (select id from rpc_acc)),
  '23514', null, 'a zero charge is rejected by the CHECK');
select throws_ok(
  format($$select public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000002', %L,
    '[{"ext_id":"r-6","date_purchased":"2026-12-02","description":"x","charge":10}]'::jsonb)$$, (select id from rpc_acc)),
  'P0002', null, 'B cannot insert into A''s inbox');
select throws_ok(
  $$select public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000004', '69310000-0000-4000-8000-000000000004',
    '[{"ext_id":"r-7","date_purchased":"2026-12-02","description":"x","charge":10}]'::jsonb)$$,
  'P0002', null, 'no inbox rows for an account in a household the owner left');

reset role;
select is(
  (select charge from public.bank_inbox where ext_id = 'r-2'),
  -120.50::numeric, 'a refund is stored to the öre with its sign');

-- A dismissed row is not resurrected by a re-fetch.
update public.bank_inbox set state = 'dismissed', decided_at = now() where ext_id = 'r-1';
set local role service_role;
select is(
  public.bank_feed_insert_inbox('69110000-0000-4000-8000-000000000001', (select id from rpc_acc),
    '[{"ext_id":"r-1","date_purchased":"2026-11-30","description":"Fiktiv matbutik","charge":249}]'::jsonb),
  0, 're-fetching a dismissed row inserts nothing');
reset role;
select is((select state from public.bank_inbox where ext_id = 'r-1'), 'dismissed', 'the dismissed row stays dismissed');

-- ---------------------------------------------------------------------------
-- Record sync
-- ---------------------------------------------------------------------------
set local role service_role;
select ok(
  public.bank_feed_record_sync('69110000-0000-4000-8000-000000000001', (select id from rpc_acc), '2026-12-03', null),
  'record_sync success updates the row');
reset role;
select is(
  (select row(synced_through, last_sync_error, last_sync_at is not null)::text from public.bank_accounts where id = (select id from rpc_acc)),
  row('2026-12-03'::date, null::text, true)::text, 'success moves the cursor, stamps last_sync_at, clears the error');
set local role service_role;
select is(
  (select array_agg(s.synced_recently order by s.eb_account_uid)
     from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000001') s),
  array[true, false], 'a recorded success holds back that account only, not the user''s other card');
select ok(
  public.bank_feed_record_sync('69110000-0000-4000-8000-000000000001', (select id from rpc_acc), null, 'bank_unavailable'),
  'record_sync failure updates the row');
reset role;
select is(
  (select row(synced_through, last_sync_error)::text from public.bank_accounts where id = (select id from rpc_acc)),
  row('2026-12-03'::date, 'bank_unavailable')::text, 'a failure records the code and leaves the cursor');
set local role service_role;
select is(
  (select s.synced_recently from public.bank_feed_syncable_accounts('69110000-0000-4000-8000-000000000001',
     (select id from rpc_acc)) s),
  false, 'a recorded failure right after a success lets the next sync try again');
select throws_ok(
  format($$select public.bank_feed_record_sync('69110000-0000-4000-8000-000000000001', %L, null, 'card 1234 declined')$$, (select id from rpc_acc)),
  '22023', null, 'only the fixed error codes can be recorded');
select ok(
  not public.bank_feed_record_sync('69110000-0000-4000-8000-000000000002', (select id from rpc_acc), '2026-12-31', null),
  'B cannot move A''s cursor');

-- ---------------------------------------------------------------------------
-- Disconnect (per session)
-- ---------------------------------------------------------------------------
select is(
  (select count(*) from public.bank_feed_disconnect('69110000-0000-4000-8000-000000000002', (select id from rpc_acc))),
  0::bigint, 'B cannot disconnect A''s account');
select is(
  (select row(eb_session_id, removed_accounts)::text
     from public.bank_feed_disconnect('69110000-0000-4000-8000-000000000001', (select id from rpc_acc))),
  row('fictional-rpc-session-1', 2)::text, 'A''s disconnect removes the whole session (both accounts)');
reset role;
select is(
  (select count(*) from public.bank_accounts where eb_account_uid in ('fict-uid-1', 'fict-uid-2')),
  0::bigint, 'the session''s accounts are deleted');
select is(
  (select count(*) from public.bank_inbox where ext_id in ('r-1', 'r-2', 'r-3')),
  0::bigint, 'their inbox rows are cascaded away');
select ok(
  (select revoked_at is not null from private.bank_sessions where eb_session_id = 'fictional-rpc-session-1'),
  'the session is marked revoked');
set local role service_role;
select is(
  (select removed_accounts from public.bank_feed_disconnect('69110000-0000-4000-8000-000000000004',
     '69310000-0000-4000-8000-000000000004')),
  1, 'an owner who left the household can still revoke their own consent');
reset role;

select * from finish();
rollback;
