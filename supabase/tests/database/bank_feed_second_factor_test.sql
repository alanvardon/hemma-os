-- Plan 170, stage 4 (F1) — the bank inbox asks for a second factor, but only
-- from a user who has one. Fictional fixtures only.
--
-- Refused: a user with a VERIFIED factor whose session is not aal2.
-- Everything else works as before: aal2, no factor, a factor that was never
-- verified, or a factor that belongs to somebody else.
begin;

create extension if not exists pgtap with schema extensions;
select plan(53);

-- Rolled back with the transaction. Both run as the caller (security invoker).
-- Reports how many inbox rows the caller can see.
create function public.bank_test_visible() returns bigint
language sql as $f$ select count(*) from public.bank_inbox $f$;
-- Reports how many inbox rows the caller's UPDATE touched under RLS.
create function public.bank_test_decide() returns bigint
language plpgsql as $f$
declare n bigint;
begin
  update public.bank_inbox set state = 'dismissed', decided_at = now();
  get diagnostics n = row_count;
  return n;
end;
$f$;
-- Signs in as a fixture user: `p_who` is the last digit of the user id and
-- `p_claims` is merged into the token's claims.
create function public.bank_test_sign_in(p_who int, p_claims jsonb) returns void
language sql as $f$
  select set_config('request.jwt.claims', (jsonb_build_object(
    'sub', '70100000-0000-4000-8000-00000000000' || p_who, 'role', 'authenticated'
  ) || p_claims)::text, true)
$f$;
grant execute on function public.bank_test_visible(), public.bank_test_decide(),
  public.bank_test_sign_in(int, jsonb) to authenticated;

-- One household: 1 has a verified factor and a leftover unverified one, 2 has
-- none (the partner), 3 only started an enrolment. Each has an account of
-- their own with two inbox rows.
insert into auth.users(id, email) values
  ('70100000-0000-4000-8000-000000000001', 'factor-verified@example.invalid'),
  ('70100000-0000-4000-8000-000000000002', 'factor-none@example.invalid'),
  ('70100000-0000-4000-8000-000000000003', 'factor-unverified@example.invalid');
insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values
  ('70500000-0000-4000-8000-000000000001', '70100000-0000-4000-8000-000000000001',
   'Fiktiv app', 'totp', 'verified', now(), now(), 'FICTIONALSECRETA'),
  ('70500000-0000-4000-8000-000000000002', '70100000-0000-4000-8000-000000000001',
   'Fiktivt avbrutet', 'totp', 'unverified', now(), now(), 'FICTIONALSECRETB'),
  ('70500000-0000-4000-8000-000000000003', '70100000-0000-4000-8000-000000000003',
   'Fiktiv app', 'totp', 'unverified', now(), now(), 'FICTIONALSECRETC');

insert into public.households(id, name) values
  ('70100000-0000-4000-8000-0000000000a1', 'Second factor fixture household');
insert into public.household_members(household_id, user_id, role)
select '70100000-0000-4000-8000-0000000000a1', u.id, case when u.email like 'factor-verified%' then 'owner' else 'member' end
  from auth.users u where u.id::text like '70100000-0000-4000-8000-00000000000_';

insert into private.bank_sessions(id, user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until)
select ('70200000-0000-4000-8000-00000000000' || n)::uuid, ('70100000-0000-4000-8000-00000000000' || n)::uuid,
       '70100000-0000-4000-8000-0000000000a1', 'fictional-session-' || n, 'Fiktiv Bank', 'SE', now() + interval '180 days'
  from generate_series(1, 3) n;
insert into public.bank_accounts(id, user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by)
select ('70300000-0000-4000-8000-00000000000' || n)::uuid, ('70100000-0000-4000-8000-00000000000' || n)::uuid,
       '70100000-0000-4000-8000-0000000000a1', ('70200000-0000-4000-8000-00000000000' || n)::uuid,
       'fictional-account-' || n, 'Fiktivt kort ' || n, 'SEK', 'a'
  from generate_series(1, 3) n;
insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge)
select ('70100000-0000-4000-8000-00000000000' || n)::uuid, ('70300000-0000-4000-8000-00000000000' || n)::uuid,
       'ext-' || n || '-' || r, '2026-12-01', 'Fiktiv matbutik', 100 + r
  from generate_series(1, 3) n, generate_series(1, 2) r;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select has_function('private', 'second_factor_ok', array[]::text[], 'private.second_factor_ok() exists');
select is(
  (select array_agg(format('%s/%s/%s', policyname, permissive, cmd) order by policyname)
     from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'bank_inbox'),
  array['bank_inbox_owner_read/PERMISSIVE/SELECT', 'bank_inbox_owner_update/PERMISSIVE/UPDATE',
        'bank_inbox_second_factor/RESTRICTIVE/ALL'],
  'the inbox has the two owner policies plus the restrictive second-factor policy'
);
select ok(
  exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'bank_inbox' and policyname = 'bank_inbox_second_factor'
      and roles = '{authenticated}'
      and qual ilike '%private.second_factor_ok()%' and with_check ilike '%private.second_factor_ok()%'
  ),
  'the second-factor policy covers authenticated, both for the rows read and the rows written'
);
select ok(
  not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'bank_accounts'
      and coalesce(qual, '') || coalesce(with_check, '') ilike '%second_factor_ok%'
  ),
  'bank_accounts does not ask for a second factor'
);
-- The function sees the factors because its owner bypasses the row security on
-- auth.mfa_factors, which has no policies. An owner without that right would
-- see no factor at all and let everybody through.
select ok(
  exists (
    select 1 from pg_catalog.pg_proc p join pg_catalog.pg_roles o on o.oid = p.proowner
    where p.pronamespace = 'private'::regnamespace and p.proname = 'second_factor_ok'
      and p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']
      and o.rolname = 'postgres' and o.rolbypassrls
      and has_table_privilege(o.oid, 'auth.mfa_factors', 'select')
  ),
  'the function is a stable security definer with an empty search_path, and its owner can see every factor'
);
select ok(
  not exists (
    select 1 from pg_catalog.pg_proc p
    where p.pronamespace = 'private'::regnamespace and p.proname = 'second_factor_ok'
      and (has_function_privilege('public', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')
           or not has_function_privilege('authenticated', p.oid, 'execute'))
  ),
  'only authenticated can execute the function, not anon or public'
);
select ok(
  not has_table_privilege('authenticated', 'auth.mfa_factors', 'select'),
  'authenticated still cannot read auth.mfa_factors'
);

-- ---------------------------------------------------------------------------
-- Nothing else hands inbox rows to a client: each way around the policy.
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(n.nspname || '.' || p.proname order by p.proname)
     from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where p.prosrc ilike '%bank_inbox%'),
  array['public.bank_feed_insert_inbox', 'public.bank_test_decide', 'public.bank_test_visible', 'private.purge_bank_inbox'],
  'only the two service functions (and this test''s helpers) touch the inbox'
);
select ok(
  not has_function_privilege('authenticated', 'public.bank_feed_insert_inbox(uuid,uuid,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.purge_bank_inbox()', 'execute'),
  'authenticated can execute neither of them'
);
select is(
  (select count(*) from pg_catalog.pg_depend d join pg_catalog.pg_rewrite r on r.oid = d.objid
    where d.refobjid = 'public.bank_inbox'::regclass),
  0::bigint, 'no view reads the inbox'
);
select is(
  (select count(*) from pg_catalog.pg_publication_tables where schemaname = 'public' and tablename = 'bank_inbox'),
  0::bigint, 'the inbox is in no publication, so Realtime never sends its rows'
);

-- ---------------------------------------------------------------------------
-- User 1: a verified factor (and a leftover unverified one)
-- ---------------------------------------------------------------------------
set local role authenticated;

select public.bank_test_sign_in(1, '{"aal":"aal1"}');
select is(public.bank_test_visible(), 0::bigint, 'verified factor + aal1: reads no inbox rows');
select is(public.bank_test_decide(), 0::bigint, 'verified factor + aal1: updates no inbox rows');
select is((select count(*) from public.bank_accounts), 3::bigint, 'verified factor + aal1: bank_accounts stays readable');
select is((select private.second_factor_ok()), false, 'verified factor + aal1: the function says no');

select public.bank_test_sign_in(1, '{}');
select is(public.bank_test_visible(), 0::bigint, 'verified factor + no aal claim: reads no inbox rows');
select is(public.bank_test_decide(), 0::bigint, 'verified factor + no aal claim: updates no inbox rows');
select is((select count(*) from public.bank_accounts), 3::bigint, 'verified factor + no aal claim: bank_accounts stays readable');

-- Anything that is not exactly the string aal2 counts as aal1.
select public.bank_test_sign_in(1, '{"aal":null}');
select is(public.bank_test_visible() + public.bank_test_decide(), 0::bigint, 'verified factor + aal null: nothing read or updated');
select public.bank_test_sign_in(1, '{"aal":""}');
select is(public.bank_test_visible() + public.bank_test_decide(), 0::bigint, 'verified factor + empty aal: nothing read or updated');
select public.bank_test_sign_in(1, '{"aal":2}');
select is(public.bank_test_visible() + public.bank_test_decide(), 0::bigint, 'verified factor + aal as a number: nothing read or updated');
select public.bank_test_sign_in(1, '{"aal":["aal2"]}');
select is(public.bank_test_visible() + public.bank_test_decide(), 0::bigint, 'verified factor + aal as a list: nothing read or updated');
select public.bank_test_sign_in(1, '{"aal":"AAL2"}');
select is(public.bank_test_visible() + public.bank_test_decide(), 0::bigint, 'verified factor + aal in capitals: nothing read or updated');
select public.bank_test_sign_in(1, '{"user_metadata":{"aal":"aal2"},"app_metadata":{"aal":"aal2"}}');
select is(public.bank_test_visible() + public.bank_test_decide(), 0::bigint, 'verified factor + aal2 only inside the metadata: nothing read or updated');

reset role;
select is(
  (select count(*) from public.bank_inbox where user_id = '70100000-0000-4000-8000-000000000001' and state = 'new'),
  2::bigint, 'the refused updates left both rows undecided'
);
set local role authenticated;

select public.bank_test_sign_in(1, '{"aal":"aal2"}');
select is(public.bank_test_visible(), 2::bigint, 'verified factor + aal2: reads their own inbox, and only that');
select is(public.bank_test_decide(), 2::bigint, 'verified factor + aal2: decides their own rows, and only those');
select is((select count(*) from public.bank_accounts), 3::bigint, 'verified factor + aal2: bank_accounts is readable');
select is((select private.second_factor_ok()), true, 'verified factor + aal2: the function says yes');

-- ---------------------------------------------------------------------------
-- User 2: no factor. User 1's verified factor must not matter to them.
-- ---------------------------------------------------------------------------
select public.bank_test_sign_in(2, '{"aal":"aal1"}');
select is(public.bank_test_visible(), 2::bigint, 'no factor + aal1: reads their own inbox, whatever the partner has');
select is(public.bank_test_decide(), 2::bigint, 'no factor + aal1: decides their own rows');
select is((select count(*) from public.bank_accounts), 3::bigint, 'no factor + aal1: bank_accounts is readable');
select public.bank_test_sign_in(2, '{}');
select is(public.bank_test_visible(), 2::bigint, 'no factor + no aal claim: reads their own inbox');
select is(public.bank_test_decide(), 2::bigint, 'no factor + no aal claim: decides their own rows');
select public.bank_test_sign_in(2, '{"aal":"aal2"}');
select is(public.bank_test_visible(), 2::bigint, 'no factor + aal2: reads their own inbox');
select is(public.bank_test_decide(), 2::bigint, 'no factor + aal2: decides their own rows');

-- ---------------------------------------------------------------------------
-- User 3: started an enrolment and never verified it
-- ---------------------------------------------------------------------------
select public.bank_test_sign_in(3, '{"aal":"aal1"}');
select is(public.bank_test_visible(), 2::bigint, 'unverified factor + aal1: not refused, reads their own inbox');
select is(public.bank_test_decide(), 2::bigint, 'unverified factor + aal1: not refused, decides their own rows');
select public.bank_test_sign_in(3, '{}');
select is(public.bank_test_visible(), 2::bigint, 'unverified factor + no aal claim: reads their own inbox');
select is(public.bank_test_decide(), 2::bigint, 'unverified factor + no aal claim: decides their own rows');

-- The rule follows the factor at once, in both directions, on the same token.
reset role;
update auth.mfa_factors set status = 'verified' where id = '70500000-0000-4000-8000-000000000003';
set local role authenticated;
select public.bank_test_sign_in(3, '{"aal":"aal1"}');
select is(public.bank_test_visible(), 0::bigint, 'the moment the factor is verified, an aal1 session reads nothing');
select is(public.bank_test_decide(), 0::bigint, 'the moment the factor is verified, an aal1 session updates nothing');
reset role;
delete from auth.mfa_factors where user_id = '70100000-0000-4000-8000-000000000003';
set local role authenticated;
select is(public.bank_test_visible(), 2::bigint, 'when the factor is removed (lost phone), an aal1 session reads again');
select is(public.bank_test_decide(), 2::bigint, 'when the factor is removed (lost phone), an aal1 session updates again');

-- ---------------------------------------------------------------------------
-- The second factor adds to the existing rules and replaces none of them
-- ---------------------------------------------------------------------------
select public.bank_test_sign_in(1, '{"aal":"aal2"}');
select is(
  (select count(*) from public.bank_inbox where user_id <> '70100000-0000-4000-8000-000000000001'),
  0::bigint, 'aal2 does not open anybody else''s inbox'
);
select throws_ok(
  $$insert into public.bank_inbox(account_id, ext_id, date_purchased, description, charge)
    values ('70300000-0000-4000-8000-000000000001', 'client-insert', '2026-12-01', 'Klient', 10)$$,
  '42501', 'permission denied for table bank_inbox', 'aal2 still cannot insert inbox rows'
);
select throws_ok(
  $$delete from public.bank_inbox$$,
  '42501', 'permission denied for table bank_inbox', 'aal2 still cannot delete inbox rows'
);
select throws_ok(
  $$update public.bank_inbox set charge = 1$$,
  '42501', 'permission denied for table bank_inbox', 'aal2 still cannot rewrite a charge'
);
select throws_ok(
  $$select count(*) from auth.mfa_factors$$,
  '42501', null, 'a signed-in user cannot read the factor table'
);

-- ---------------------------------------------------------------------------
-- Anonymous and the function's own service role
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon","aal":"aal2"}', true);
select throws_ok($$select private.second_factor_ok()$$, '42501', null, 'anon cannot run the function');
select throws_ok($$select count(*) from public.bank_inbox$$, '42501', null, 'anon cannot read the inbox, whatever aal it claims');
reset role;

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(
  public.bank_feed_insert_inbox(
    '70100000-0000-4000-8000-000000000001', '70300000-0000-4000-8000-000000000001',
    '[{"ext_id":"ext-service","date_purchased":"2026-12-02","description":"Fiktivt apotek","charge":89.90}]'),
  1, 'the bank-feed function can still store purchases for a user with a factor'
);
select is(
  (select count(*) from public.bank_inbox where user_id = '70100000-0000-4000-8000-000000000001'),
  3::bigint, 'service_role still sees every row'
);
reset role;

select * from finish();

rollback;
