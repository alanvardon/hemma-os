-- Plan 169 — bank feed tables: RLS, grants, constraints, and retention purge.
-- Fictional fixtures only.
begin;

create extension if not exists pgtap with schema extensions;
select plan(81);

-- Rolled back with the transaction. Runs as the caller (security invoker) and
-- reports how many rows an UPDATE/DELETE actually touched under RLS.
create function public.bank_test_affected(p_sql text) returns bigint
language plpgsql as $f$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$f$;
grant execute on function public.bank_test_affected(text) to authenticated;

-- Household 1: owner A and partner B. Household 2: outsider C.
insert into auth.users(id, email) values
  ('69100000-0000-4000-8000-000000000001', 'bank-owner@example.invalid'),
  ('69100000-0000-4000-8000-000000000002', 'bank-partner@example.invalid'),
  ('69100000-0000-4000-8000-000000000003', 'bank-outsider@example.invalid');
insert into public.households(id, name) values
  ('69100000-0000-4000-8000-0000000000a1', 'Bank fixture household'),
  ('69100000-0000-4000-8000-0000000000a2', 'Bank outsider household');
insert into public.household_members(household_id, user_id, role) values
  ('69100000-0000-4000-8000-0000000000a1', '69100000-0000-4000-8000-000000000001', 'owner'),
  ('69100000-0000-4000-8000-0000000000a1', '69100000-0000-4000-8000-000000000002', 'member'),
  ('69100000-0000-4000-8000-0000000000a2', '69100000-0000-4000-8000-000000000003', 'owner');

insert into private.bank_sessions(id, user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until)
values (
  '69200000-0000-4000-8000-000000000001', '69100000-0000-4000-8000-000000000001',
  '69100000-0000-4000-8000-0000000000a1', 'fictional-session-1', 'Fiktiv Bank', 'SE',
  now() + interval '180 days'
);

insert into public.bank_accounts(
  id, user_id, household_id, session_id, eb_account_uid, display_name,
  masked_identifier, currency, fronted_by
) values (
  '69300000-0000-4000-8000-000000000001', '69100000-0000-4000-8000-000000000001',
  '69100000-0000-4000-8000-0000000000a1', '69200000-0000-4000-8000-000000000001',
  'fictional-account-1', 'Fiktivt kort', '•••• 4821', 'SEK', 'a'
);

insert into public.bank_inbox(id, user_id, account_id, ext_id, date_purchased, description, charge, state, decided_at)
values
  ('69400000-0000-4000-8000-000000000001', '69100000-0000-4000-8000-000000000001',
   '69300000-0000-4000-8000-000000000001', 'ext-new-1', '2026-11-30', 'Fiktiv matbutik', 249.00, 'new', null),
  ('69400000-0000-4000-8000-000000000002', '69100000-0000-4000-8000-000000000001',
   '69300000-0000-4000-8000-000000000001', 'ext-old-imported', '2026-08-01', 'Fiktiv bensin', 612.50,
   'imported', now() - interval '91 days'),
  ('69400000-0000-4000-8000-000000000003', '69100000-0000-4000-8000-000000000001',
   '69300000-0000-4000-8000-000000000001', 'ext-recent-dismissed', '2026-11-20', 'Fiktiv återbetalning', -120.50,
   'dismissed', now() - interval '10 days'),
  ('69400000-0000-4000-8000-000000000004', '69100000-0000-4000-8000-000000000001',
   '69300000-0000-4000-8000-000000000001', 'ext-new-2', '2026-12-01', 'Fiktivt apotek', 89.90, 'new', null);

insert into private.bank_auth_states(state, user_id, household_id, expires_at) values
  ('fictional-expired-state', '69100000-0000-4000-8000-000000000001',
   '69100000-0000-4000-8000-0000000000a1', now() - interval '1 minute'),
  ('fictional-live-state', '69100000-0000-4000-8000-000000000001',
   '69100000-0000-4000-8000-0000000000a1', now() + interval '10 minutes');

-- ---------------------------------------------------------------------------
-- Constraints (as the table owner, so only constraints can reject)
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.bank_accounts(user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by)
    values ('69100000-0000-4000-8000-000000000001', '69100000-0000-4000-8000-0000000000a1',
            '69200000-0000-4000-8000-000000000001', 'fictional-nok', 'Norskt kort', 'NOK', 'a')$$,
  '23514', null, 'a non-SEK account is rejected (D5)'
);
select throws_ok(
  $$insert into public.bank_accounts(user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by)
    values ('69100000-0000-4000-8000-000000000001', '69100000-0000-4000-8000-0000000000a1',
            '69200000-0000-4000-8000-000000000001', 'fictional-c', 'Kort', 'SEK', 'c')$$,
  '23514', null, 'fronted_by outside a/b is rejected'
);
select throws_ok(
  $$insert into public.bank_accounts(user_id, household_id, session_id, eb_account_uid, display_name, masked_identifier, currency, fronted_by)
    values ('69100000-0000-4000-8000-000000000001', '69100000-0000-4000-8000-0000000000a1',
            '69200000-0000-4000-8000-000000000001', 'fictional-full', 'Kort', '1234 5678 9012', 'SEK', 'a')$$,
  '23514', null, 'a masked identifier with more than four digits is rejected'
);
select throws_ok(
  $$insert into public.bank_accounts(user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by)
    values ('69100000-0000-4000-8000-000000000001', '69100000-0000-4000-8000-0000000000a2',
            '69200000-0000-4000-8000-000000000001', 'fictional-cross', 'Kort', 'SEK', 'a')$$,
  '23503', null, 'an account cannot claim a household different from its session'
);
select throws_ok(
  $$insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge)
    values ('69100000-0000-4000-8000-000000000001', '69300000-0000-4000-8000-000000000001',
            'ext-zero', '2026-11-30', 'Noll', 0)$$,
  '23514', null, 'a zero charge is rejected'
);
select throws_ok(
  $$insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge, state)
    values ('69100000-0000-4000-8000-000000000001', '69300000-0000-4000-8000-000000000001',
            'ext-foo', '2026-11-30', 'Okänt', 10, 'foo')$$,
  '23514', null, 'an unknown inbox state is rejected'
);
select throws_ok(
  $$insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge)
    values ('69100000-0000-4000-8000-000000000001', '69300000-0000-4000-8000-000000000001',
            'ext-new-1', '2026-11-30', 'Dubblett', 249.00)$$,
  '23505', null, 'a duplicate (account_id, ext_id) is rejected'
);
select throws_ok(
  $$insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge, state)
    values ('69100000-0000-4000-8000-000000000001', '69300000-0000-4000-8000-000000000001',
            'ext-undated', '2026-11-30', 'Odaterat beslut', 10, 'imported')$$,
  '23514', null, 'a decided row without decided_at is rejected'
);
select throws_ok(
  $$insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge)
    values ('69100000-0000-4000-8000-000000000002', '69300000-0000-4000-8000-000000000001',
            'ext-wrong-owner', '2026-11-30', 'Fel ägare', 10)$$,
  '23503', null, 'an inbox row cannot belong to someone other than the account owner'
);

-- ---------------------------------------------------------------------------
-- Structural privileges
-- ---------------------------------------------------------------------------
select ok(
  not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'private'
      and table_name in ('bank_sessions', 'bank_auth_states')
      and grantee in ('PUBLIC', 'anon', 'authenticated')
  ),
  'client roles hold no privileges on the private bank tables'
);
select ok(
  not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public'
      and table_name in ('bank_accounts', 'bank_inbox')
      and (grantee in ('PUBLIC', 'anon')
           or (grantee = 'authenticated'
               and (privilege_type = 'INSERT'
                    or (table_name = 'bank_inbox' and privilege_type = 'DELETE')
                    or privilege_type = 'UPDATE')))
  ),
  'clients have no INSERT anywhere, no inbox DELETE, and no table-wide UPDATE'
);
select ok(
  not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename in ('bank_accounts', 'bank_inbox')
      and cmd in ('ALL', 'INSERT')
      -- A restrictive policy gives no access; the inbox has one for the second
      -- factor (bank_feed_second_factor_test.sql).
      and permissive = 'PERMISSIVE'
  ),
  'no policy gives clients INSERT or ALL on the bank tables'
);
select ok(
  not has_function_privilege('public', 'private.purge_bank_inbox()', 'execute')
  and not has_function_privilege('anon', 'private.purge_bank_inbox()', 'execute')
  and not has_function_privilege('authenticated', 'private.purge_bank_inbox()', 'execute'),
  'the purge function is not client-executable'
);
select ok(
  not exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = 'public.bank_inbox'::regclass and attname = 'household_id' and not attisdropped
  ),
  'the inbox is user-private and carries no household_id'
);

-- Plan 170 F3/F4: what `authenticated` holds on bank_accounts. The two column
-- lists are literal on purpose: a new column fails one of them until someone
-- has decided whether the household may read it.
select ok(
  not has_table_privilege('authenticated', 'public.bank_accounts', 'select'),
  'authenticated has no table-level SELECT on bank_accounts'
);
select ok(
  not has_table_privilege('authenticated', 'public.bank_accounts', 'delete')
  and not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'bank_accounts' and cmd in ('DELETE', 'ALL')
  ),
  'authenticated has no DELETE on bank_accounts, and no policy offers it'
);
select is(
  (select array_agg(attname::text order by attname) from pg_catalog.pg_attribute
    where attrelid = 'public.bank_accounts'::regclass and attnum > 0 and not attisdropped
      and has_column_privilege('authenticated', 'public.bank_accounts', attname::text, 'select')),
  array['aspsp_country', 'aspsp_name', 'consent_valid_until', 'created_at', 'currency', 'display_name',
        'fronted_by', 'household_id', 'id', 'last_sync_at', 'last_sync_error', 'masked_identifier',
        'synced_through', 'updated_at', 'user_id'],
  'authenticated may read exactly the fifteen status columns'
);
select is(
  (select array_agg(attname::text order by attname) from pg_catalog.pg_attribute
    where attrelid = 'public.bank_accounts'::regclass and attnum > 0 and not attisdropped
      and not has_column_privilege('authenticated', 'public.bank_accounts', attname::text, 'select')),
  array['eb_account_uid', 'identification_hash', 'session_id'],
  'the bank identifiers are the only columns kept from authenticated'
);
select is(
  (select array_agg(attname::text order by attname) from pg_catalog.pg_attribute
    where attrelid = 'public.bank_accounts'::regclass and attnum > 0 and not attisdropped
      and has_column_privilege('authenticated', 'public.bank_accounts', attname::text, 'update')),
  array['display_name', 'fronted_by'],
  'authenticated may still update only display_name and fronted_by'
);
select ok(
  has_table_privilege('service_role', 'public.bank_accounts', 'select')
  and has_table_privilege('service_role', 'public.bank_accounts', 'insert')
  and has_table_privilege('service_role', 'public.bank_accounts', 'update')
  and has_table_privilege('service_role', 'public.bank_accounts', 'delete'),
  'service_role keeps full access to bank_accounts'
);

-- ---------------------------------------------------------------------------
-- Owner A
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"69100000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select is((select count(*) from public.bank_accounts), 1::bigint, 'A can read their own account');
select is((select count(*) from public.bank_inbox), 4::bigint, 'A can read their own inbox');
select lives_ok(
  $$select id, user_id, household_id, display_name, masked_identifier, currency, fronted_by,
           synced_through, last_sync_at, last_sync_error, aspsp_name, aspsp_country,
           consent_valid_until, created_at, updated_at
      from public.bank_accounts order by created_at$$,
  'owner A can read every allowed account column'
);
select throws_ok(
  $$select eb_account_uid from public.bank_accounts$$,
  '42501', 'permission denied for table bank_accounts', 'owner A cannot read eb_account_uid'
);
select throws_ok(
  $$select identification_hash from public.bank_accounts$$,
  '42501', 'permission denied for table bank_accounts', 'owner A cannot read identification_hash'
);
select throws_ok(
  $$select session_id from public.bank_accounts$$,
  '42501', 'permission denied for table bank_accounts', 'owner A cannot read session_id'
);
select throws_ok(
  $$select * from public.bank_accounts$$,
  '42501', 'permission denied for table bank_accounts', 'owner A cannot select * from bank_accounts'
);
-- The client's rename (bank-feed-store.ts updateBankAccount) is an UPDATE that
-- returns the id, so it needs SELECT on id and on the policies' own columns.
with renamed as (
  update public.bank_accounts set display_name = 'Tillfälligt namn'
   where id = '69300000-0000-4000-8000-000000000001' returning id
)
select is(
  (select array_agg(id) from renamed), array['69300000-0000-4000-8000-000000000001'::uuid],
  'A''s rename returns the id of the renamed account'
);
select throws_ok(
  $$update public.bank_accounts set display_name = 'x' returning eb_account_uid$$,
  '42501', 'permission denied for table bank_accounts', 'A cannot read a bank identifier through RETURNING'
);
select throws_ok(
  $$select id from public.bank_accounts where identification_hash = 'gissning'$$,
  '42501', 'permission denied for table bank_accounts', 'A cannot test guesses against identification_hash in a filter'
);
select is(
  public.bank_test_affected($q$update public.bank_accounts set display_name = 'Mitt fiktiva kort', fronted_by = 'b' where id = '69300000-0000-4000-8000-000000000001'$q$),
  1::bigint, 'A can rename the account and change fronted_by'
);
select throws_ok(
  $$update public.bank_accounts set currency = 'SEK'$$,
  '42501', 'permission denied for table bank_accounts', 'A cannot update currency'
);
select throws_ok(
  $$update public.bank_accounts set synced_through = '2026-12-01'$$,
  '42501', 'permission denied for table bank_accounts', 'A cannot move the sync cursor'
);
select throws_ok(
  $$update public.bank_accounts set user_id = '69100000-0000-4000-8000-000000000002'$$,
  '42501', 'permission denied for table bank_accounts', 'A cannot hand the account to someone else'
);
select throws_ok(
  $$insert into public.bank_accounts(session_id, eb_account_uid, display_name, currency, fronted_by)
    values ('69200000-0000-4000-8000-000000000001', 'client-insert', 'Kort', 'SEK', 'a')$$,
  '42501', 'permission denied for table bank_accounts', 'authenticated cannot insert bank accounts'
);
select throws_ok(
  $$insert into public.bank_inbox(account_id, ext_id, date_purchased, description, charge)
    values ('69300000-0000-4000-8000-000000000001', 'client-insert', '2026-11-30', 'Klient', 10)$$,
  '42501', 'permission denied for table bank_inbox', 'authenticated cannot insert inbox rows'
);
select is(
  public.bank_test_affected($q$update public.bank_inbox set state = 'dismissed', decided_at = now() where id = '69400000-0000-4000-8000-000000000001'$q$),
  1::bigint, 'A can decide an own inbox row'
);
select throws_ok(
  $$update public.bank_inbox set state = 'imported' where id = '69400000-0000-4000-8000-000000000004'$$,
  '23514', null, 'A cannot decide a row without stamping decided_at'
);
select throws_ok(
  $$update public.bank_inbox set charge = 1 where id = '69400000-0000-4000-8000-000000000004'$$,
  '42501', 'permission denied for table bank_inbox', 'A cannot rewrite an inbox charge'
);
select throws_ok(
  $$update public.bank_inbox set description = 'Ändrad' where id = '69400000-0000-4000-8000-000000000004'$$,
  '42501', 'permission denied for table bank_inbox', 'A cannot rewrite an inbox description'
);
select throws_ok(
  $$delete from public.bank_inbox where id = '69400000-0000-4000-8000-000000000004'$$,
  '42501', 'permission denied for table bank_inbox', 'authenticated cannot delete inbox rows directly'
);
select throws_ok(
  $$select count(*) from private.bank_sessions$$,
  '42501', 'permission denied for table bank_sessions', 'authenticated cannot read bank sessions'
);
select throws_ok(
  $$insert into private.bank_sessions(user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until)
    values ('69100000-0000-4000-8000-000000000001', '69100000-0000-4000-8000-0000000000a1',
            'forged', 'Fiktiv Bank', 'SE', now())$$,
  '42501', 'permission denied for table bank_sessions', 'authenticated cannot write bank sessions'
);
select throws_ok(
  $$select count(*) from private.bank_auth_states$$,
  '42501', 'permission denied for table bank_auth_states', 'authenticated cannot read OAuth states'
);
select throws_ok(
  $$select private.purge_bank_inbox()$$,
  '42501', 'permission denied for function purge_bank_inbox', 'authenticated cannot run the purge'
);

-- ---------------------------------------------------------------------------
-- Partner B (same household)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"69100000-0000-4000-8000-000000000002","role":"authenticated"}', true);

select is((select count(*) from public.bank_accounts), 1::bigint, 'partner B can see the linked account status');
select lives_ok(
  $$select id, user_id, household_id, display_name, masked_identifier, currency, fronted_by,
           synced_through, last_sync_at, last_sync_error, aspsp_name, aspsp_country,
           consent_valid_until, created_at, updated_at
      from public.bank_accounts order by created_at$$,
  'partner B can read every allowed account column'
);
select throws_ok(
  $$select eb_account_uid from public.bank_accounts$$,
  '42501', 'permission denied for table bank_accounts', 'partner B cannot read eb_account_uid'
);
select throws_ok(
  $$select identification_hash from public.bank_accounts$$,
  '42501', 'permission denied for table bank_accounts', 'partner B cannot read identification_hash'
);
select throws_ok(
  $$select session_id from public.bank_accounts$$,
  '42501', 'permission denied for table bank_accounts', 'partner B cannot read session_id'
);
select throws_ok(
  $$select * from public.bank_accounts$$,
  '42501', 'permission denied for table bank_accounts', 'partner B cannot select * from bank_accounts'
);
select is(
  (select display_name || '/' || fronted_by || '/' || masked_identifier from public.bank_accounts),
  'Mitt fiktiva kort/b/•••• 4821', 'partner B reads the status values of A''s account'
);
with renamed as (
  update public.bank_accounts set display_name = 'Kapat'
   where id = '69300000-0000-4000-8000-000000000001' returning id
)
select is((select count(*) from renamed), 0::bigint, 'partner B''s rename returns no row');
select is(
  public.bank_test_affected($q$update public.bank_accounts set display_name = 'Kapat' where id = '69300000-0000-4000-8000-000000000001'$q$),
  0::bigint, 'partner B cannot update the account'
);
select throws_ok(
  $$delete from public.bank_accounts where id = '69300000-0000-4000-8000-000000000001'$$,
  '42501', 'permission denied for table bank_accounts', 'partner B cannot delete the account'
);
select is((select count(*) from public.bank_inbox), 0::bigint, 'partner B cannot read the owner''s inbox');
select is(
  public.bank_test_affected($q$update public.bank_inbox set state = 'dismissed', decided_at = now()$q$),
  0::bigint, 'partner B cannot decide the owner''s inbox rows'
);

-- ---------------------------------------------------------------------------
-- Outsider C (household 2)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"69100000-0000-4000-8000-000000000003","role":"authenticated"}', true);

select is((select count(*) from public.bank_accounts), 0::bigint, 'another household sees none of the accounts');
select is((select count(*) from public.bank_inbox), 0::bigint, 'another household sees none of the inbox');
select throws_ok(
  $$delete from public.bank_accounts where id = '69300000-0000-4000-8000-000000000001'$$,
  '42501', 'permission denied for table bank_accounts', 'another household cannot delete the account'
);

-- ---------------------------------------------------------------------------
-- Anonymous
-- ---------------------------------------------------------------------------
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select throws_ok($$select count(*) from public.bank_accounts$$, '42501', null, 'anon cannot read bank accounts');
select throws_ok($$select count(*) from public.bank_inbox$$, '42501', null, 'anon cannot read the inbox');
select throws_ok($$select count(*) from private.bank_sessions$$, '42501', null, 'anon cannot reach bank sessions');
select throws_ok($$select count(*) from private.bank_auth_states$$, '42501', null, 'anon cannot reach OAuth states');
select throws_ok($$select private.purge_bank_inbox()$$, '42501', null, 'anon cannot run the purge');

-- ---------------------------------------------------------------------------
-- State after the client steps, then the retention purge
-- ---------------------------------------------------------------------------
reset role;

select is(
  (select display_name || '/' || fronted_by from public.bank_accounts
    where id = '69300000-0000-4000-8000-000000000001'),
  'Mitt fiktiva kort/b', 'only the owner''s edit landed on the account'
);
select is(
  (select state from public.bank_inbox where id = '69400000-0000-4000-8000-000000000004'),
  'new', 'rejected client writes left the inbox row untouched'
);

-- Retention edges: undecided rows count from when they were fetched (180
-- days), decided rows from the decision (90 days), whatever their age.
insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge, state, created_at, decided_at)
select '69100000-0000-4000-8000-000000000001', '69300000-0000-4000-8000-000000000001',
       v.ext_id, '2026-05-01', 'Fiktiv gallringsrad', 10, v.state, now() - v.fetched, now() - v.decided
  from (values
    ('ext-new-179d', 'new', interval '179 days', null::interval),
    ('ext-new-181d', 'new', interval '181 days', null),
    ('ext-old-decided-89d', 'imported', interval '181 days', interval '89 days'),
    ('ext-old-decided-91d', 'dismissed', interval '181 days', interval '91 days')
  ) as v(ext_id, state, fetched, decided);

select private.purge_bank_inbox();

select ok(
  exists (select 1 from public.bank_inbox where ext_id = 'ext-new-179d'),
  'the purge keeps an undecided row fetched 179 days ago'
);
select ok(
  not exists (select 1 from public.bank_inbox where ext_id = 'ext-new-181d'),
  'the purge deletes an undecided row fetched 181 days ago'
);
select ok(
  exists (select 1 from public.bank_inbox where ext_id = 'ext-old-decided-89d'),
  'the purge keeps a row decided 89 days ago, even when it was fetched 181 days ago'
);
select ok(
  not exists (select 1 from public.bank_inbox where ext_id = 'ext-old-decided-91d'),
  'the purge deletes a dismissed row decided 91 days ago'
);

select ok(
  not exists (select 1 from public.bank_inbox where id = '69400000-0000-4000-8000-000000000002'),
  'the purge deletes an imported row decided 91 days ago'
);
select ok(
  exists (select 1 from public.bank_inbox where id = '69400000-0000-4000-8000-000000000003'),
  'the purge keeps a row dismissed 10 days ago'
);
select ok(
  exists (select 1 from public.bank_inbox where id = '69400000-0000-4000-8000-000000000001'),
  'the purge keeps a row decided just now'
);
select ok(
  exists (select 1 from public.bank_inbox where id = '69400000-0000-4000-8000-000000000004'),
  'the purge keeps an undecided row'
);
select is(
  (select array_agg(state order by state) from private.bank_auth_states
    where user_id = '69100000-0000-4000-8000-000000000001'),
  array['fictional-live-state'], 'the purge drops expired OAuth states only'
);

-- ---------------------------------------------------------------------------
-- Disconnect goes through the bank-feed function only (plan 170 F3): a direct
-- delete would leave the bank consent alive. When the server side removes the
-- account, the inbox cascades.
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"69100000-0000-4000-8000-000000000001","role":"authenticated"}', true);

select throws_ok(
  $$delete from public.bank_accounts where id = '69300000-0000-4000-8000-000000000001'$$,
  '42501', 'permission denied for table bank_accounts', 'the owner cannot delete their account directly'
);

reset role;
select is(
  (select count(*) from public.bank_accounts where id = '69300000-0000-4000-8000-000000000001'),
  1::bigint, 'the refused delete left the account in place'
);
set local role service_role;
delete from public.bank_accounts where id = '69300000-0000-4000-8000-000000000001';
reset role;
select is(
  (select count(*) from public.bank_inbox where account_id = '69300000-0000-4000-8000-000000000001'),
  0::bigint, 'deleting the account cascades its inbox'
);
select is(
  (select count(*) from private.bank_sessions where id = '69200000-0000-4000-8000-000000000001'),
  1::bigint, 'the session survives so the function can still revoke it at the bank'
);

-- Household deletion (only after its last member has moved) cascades all
-- the way down.
delete from public.household_members where household_id = '69100000-0000-4000-8000-0000000000a1';
delete from public.households where id = '69100000-0000-4000-8000-0000000000a1';
select is(
  (select count(*) from private.bank_sessions where household_id = '69100000-0000-4000-8000-0000000000a1')
  + (select count(*) from private.bank_auth_states where household_id = '69100000-0000-4000-8000-0000000000a1'),
  0::bigint, 'deleting a household removes its bank sessions and OAuth states'
);

select * from finish();

rollback;
