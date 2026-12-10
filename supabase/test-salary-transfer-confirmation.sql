-- Plan 172 Stage 1 proof: salary transfer confirmation — the
-- salary_transfer_confirmations / salary_transfer_tokens tables, the
-- 'transfer_confirm' outbox kind, the finalize hook, the in-app confirm / undo /
-- resend RPCs and the service-role token mint / context / confirm helpers.
-- LOCAL DATABASE ONLY. All data is fictional.
--
-- Runs inside one transaction that is rolled back.
--
-- Run after `supabase db reset`:
--   docker cp supabase/test-salary-transfer-confirmation.sql supabase_db_hemma-os:/tmp/test-salary-transfer-confirmation.sql
--   docker exec supabase_db_hemma-os psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/test-salary-transfer-confirmation.sql
-- Success ends with the "plan172 transfer ALL PASS" notice.
--
-- Golden values (plan 172 D2 example):
--   A 52 000, B 43 500 → gap 8 500 → A pays B 4 250.
--   B corrects to 43 000 → gap 9 000 → A pays B 4 500 (the stale case).
--   A 48 000, B 48 000 → 0 → nothing to transfer, no request, no email (D4).
--   Unassigned household: A 60 000, B 50 000 → A pays B 5 000.

begin;

-- ── fixtures (as postgres) ────────────────────────────────────────────────────

insert into auth.users (id, email, aud, role) values
  ('17200000-0000-0000-0000-000000000001', 'tc172-a@example.invalid', 'authenticated', 'authenticated'),
  ('17200000-0000-0000-0000-000000000002', 'tc172-b@example.invalid', 'authenticated', 'authenticated'),
  ('17200000-0000-0000-0000-000000000003', 'tc172-other@example.invalid', 'authenticated', 'authenticated'),
  ('17200000-0000-0000-0000-000000000004', 'tc172-c1@example.invalid', 'authenticated', 'authenticated'),
  ('17200000-0000-0000-0000-000000000005', 'tc172-c2@example.invalid', 'authenticated', 'authenticated');
insert into public.households (id, name) values
  ('17200000-0000-0000-0000-0000000000a1', 'Plan 172 household one'),
  ('17200000-0000-0000-0000-0000000000a2', 'Plan 172 household two'),
  ('17200000-0000-0000-0000-0000000000a3', 'Plan 172 household unassigned');
insert into public.household_members (household_id, user_id, role) values
  ('17200000-0000-0000-0000-0000000000a1', '17200000-0000-0000-0000-000000000001', 'owner'),
  ('17200000-0000-0000-0000-0000000000a1', '17200000-0000-0000-0000-000000000002', 'member'),
  ('17200000-0000-0000-0000-0000000000a2', '17200000-0000-0000-0000-000000000003', 'owner'),
  ('17200000-0000-0000-0000-0000000000a3', '17200000-0000-0000-0000-000000000004', 'owner'),
  ('17200000-0000-0000-0000-0000000000a3', '17200000-0000-0000-0000-000000000005', 'member');
insert into public.household_people (household_id, slot, assigned_email) values
  ('17200000-0000-0000-0000-0000000000a1', 'a', 'tc172-a@example.invalid'),
  ('17200000-0000-0000-0000-0000000000a1', 'b', 'tc172-b@example.invalid');
-- Household three has NO household_people rows: both slots unassigned (D3).
insert into public.profiles (user_id, display_name) values
  ('17200000-0000-0000-0000-000000000001', 'Anna'),
  ('17200000-0000-0000-0000-000000000002', 'Bo');

create function pg_temp.t172_as(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims',
    pg_catalog.json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
do $$ begin
  execute format('grant usage on schema %I to authenticated, anon, service_role',
    (select nspname from pg_catalog.pg_namespace where oid = pg_catalog.pg_my_temp_schema()));
end $$;
grant execute on function pg_temp.t172_as(text) to authenticated;

create function pg_temp.t172_expect(p_sql text, p_state text, p_label text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'FAIL %: expected %, got % (%)', p_label, p_state, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL %: expected %, statement succeeded', p_label, p_state;
end;
$$;
grant execute on function pg_temp.t172_expect(text, text, text) to authenticated, anon, service_role;

create function pg_temp.t172_hash(p_raw text) returns text language sql as $$
  select encode(extensions.digest(p_raw, 'sha256'), 'hex');
$$;
grant execute on function pg_temp.t172_hash(text) to authenticated, anon, service_role;

-- Becomes the service role for the rest of the current transaction block.
create function pg_temp.t172_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;

-- ── settings: the new toggle defaults to on ───────────────────────────────────

insert into public.salary_reminder_settings (household_id) values ('17200000-0000-0000-0000-0000000000a2');
do $$
begin
  if (select request_transfer_confirm from public.salary_reminder_settings
       where household_id = '17200000-0000-0000-0000-0000000000a2') is distinct from true then
    raise exception 'FAIL request_transfer_confirm default'; end if;
end $$;

-- ── finalize 52 000 / 43 500 → one request row + one transfer_confirm email ───

set local role authenticated;
do $$
declare res jsonb;
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  res := public.save_salary_half('2026-01', 'a', '[{"label":"Lön","amount":52000}]', null, null);
  if res ->> 'status' <> 'pending' then raise exception 'FAIL jan half a: %', res; end if;
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000002');
  res := public.save_salary_half('2026-01', 'b', '[{"label":"Lön","amount":43500}]', null, null);
  if res ->> 'status' <> 'finalized' then raise exception 'FAIL jan half b: %', res; end if;

  -- Even month: 48 000 / 48 000.
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  res := public.save_salary_half('2026-02', 'a', '[{"label":"Lön","amount":48000}]', null, null);
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000002');
  res := public.save_salary_half('2026-02', 'b', '[{"label":"Lön","amount":48000}]', null, null);
  if res ->> 'status' <> 'finalized' then raise exception 'FAIL feb half b: %', res; end if;
end $$;
reset role;

do $$
declare
  r public.salary_submissions%rowtype;
  c public.salary_transfer_confirmations%rowtype;
  e public.salary_emails%rowtype;
  feb_id text;
begin
  select * into strict r from public.salary_submissions
   where household_id = '17200000-0000-0000-0000-0000000000a1' and month = '2026-01';
  if r.transfer_from <> 'a' or r.transfer_to <> 'b' or r.transfer_amount::text <> '4250' then
    raise exception 'FAIL jan golden: %', row_to_json(r); end if;
  perform set_config('t172.jan', r.id, true);

  select * into strict c from public.salary_transfer_confirmations where submission_id = r.id;
  if c.household_id <> r.household_id or c.requested_at is null or c.confirmed_at is not null
     or c.confirmed_from is not null or c.confirmed_amount is not null or c.confirmed_via is not null
     or c.confirmed_by_user_id is not null then
    raise exception 'FAIL jan request row: %', row_to_json(c); end if;

  -- Exactly one transfer_confirm email for this row, auto; it reports the row,
  -- whose transfer_from ('a') is the only recipient the sender may pick.
  select * into strict e from public.salary_emails
   where household_id = r.household_id and kind = 'transfer_confirm';
  if e.submission_id <> r.id or e.month <> '2026-01' or e."trigger" <> 'auto'
     or e.submitter_slot is not null
     or e.actor_user_id is distinct from '17200000-0000-0000-0000-000000000002'::uuid then
    raise exception 'FAIL jan transfer email: %', row_to_json(e); end if;
  -- The D8 results email is unchanged: one.
  if (select count(*) from public.salary_emails
       where household_id = r.household_id and month = '2026-01' and kind = 'month_results') <> 1 then
    raise exception 'FAIL jan results email count'; end if;

  -- Even month: a row, a results email, but no request and no transfer email (D4).
  select id into strict feb_id from public.salary_submissions
   where household_id = r.household_id and month = '2026-02';
  perform set_config('t172.feb', feb_id, true);
  if (select transfer_amount from public.salary_submissions where id = feb_id) <> 0 then
    raise exception 'FAIL feb amount'; end if;
  if exists (select 1 from public.salary_transfer_confirmations where submission_id = feb_id)
     or exists (select 1 from public.salary_emails where submission_id = feb_id and kind = 'transfer_confirm') then
    raise exception 'FAIL even month requested a confirmation'; end if;
  if (select count(*) from public.salary_emails where submission_id = feb_id and kind = 'month_results') <> 1 then
    raise exception 'FAIL feb results email'; end if;

  -- Re-finalizing (already_logged) adds nothing.
  if private.finalize_salary_month(r.household_id, '2026-01') <> 'already_logged' then
    raise exception 'FAIL re-finalize'; end if;
  if (select count(*) from public.salary_emails where kind = 'transfer_confirm'
       and household_id = r.household_id) <> 1 then
    raise exception 'FAIL re-finalize enqueued'; end if;
end $$;

-- ── table shapes: snapshot nullness and salary_emails row shape ──────────────

do $$
begin
  perform pg_temp.t172_expect(format($s$
    update public.salary_transfer_confirmations set confirmed_at = now() where submission_id = %L$s$,
    current_setting('t172.jan')), '23514', 'half-written snapshot');
  perform pg_temp.t172_expect(format($s$
    insert into public.salary_emails (household_id, month, kind, submitter_slot, submission_id, "trigger")
    values ('17200000-0000-0000-0000-0000000000a1', '2026-01', 'transfer_confirm', 'a', %L, 'manual')$s$,
    current_setting('t172.jan')), '23514', 'transfer_confirm with submitter_slot');
  perform pg_temp.t172_expect($s$
    insert into public.salary_emails (household_id, month, kind, "trigger")
    values ('17200000-0000-0000-0000-0000000000a1', '2026-01', 'transfer_confirm', 'manual')$s$,
    '23514', 'transfer_confirm without submission_id');
  perform pg_temp.t172_expect($s$
    insert into public.salary_emails (household_id, month, kind, submission_id, "trigger")
    values ('17200000-0000-0000-0000-0000000000a1', '2026-01', 'transfer_nope', 'x', 'manual')$s$,
    '23514', 'unknown salary email kind');
  -- The pre-existing kinds still satisfy the re-added checks.
  perform pg_temp.t172_expect($s$
    insert into public.salary_emails (household_id, month, kind, submitter_slot, "trigger")
    values ('17200000-0000-0000-0000-0000000000a1', '2026-01', 'partner_submitted', 'a', 'manual')$s$,
    '23514', 'manual partner email still rejected');
end $$;

-- ── RLS: household members read, another household reads nothing ─────────────

set local role authenticated;
do $$
declare n bigint;
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  select count(*) into n from public.salary_transfer_confirmations;
  if n <> 1 then raise exception 'FAIL payer reads: %', n; end if;
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000002');
  select count(*) into n from public.salary_transfer_confirmations;
  if n <> 1 then raise exception 'FAIL payee reads: %', n; end if;

  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000003');
  select count(*) into n from public.salary_transfer_confirmations;
  if n <> 0 then raise exception 'FAIL cross-household read: %', n; end if;
  -- ... and cannot write through any RPC either.
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer(%L, 'a', 4250)$s$,
    current_setting('t172.jan')), '42501', 'cross-household confirm');
  perform pg_temp.t172_expect(format($s$select public.undo_salary_transfer_confirmation(%L)$s$,
    current_setting('t172.jan')), '42501', 'cross-household undo');
  perform pg_temp.t172_expect(format($s$select public.request_salary_transfer_email(%L)$s$,
    current_setting('t172.jan')), '42501', 'cross-household resend');

  -- No direct client writes on either table (as the payer, in-household).
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  perform pg_temp.t172_expect(format($s$
    insert into public.salary_transfer_confirmations (submission_id, household_id, confirmed_at,
      confirmed_from, confirmed_amount, confirmed_via)
    values (%L, '17200000-0000-0000-0000-0000000000a1', now(), 'a', 4250, 'app')$s$,
    current_setting('t172.feb')), '42501', 'client insert confirmation');
  perform pg_temp.t172_expect($s$
    update public.salary_transfer_confirmations set confirmed_at = now(), confirmed_from = 'a',
      confirmed_amount = 4250, confirmed_via = 'app'$s$, '42501', 'client update confirmation');
  perform pg_temp.t172_expect($s$delete from public.salary_transfer_confirmations$s$,
    '42501', 'client delete confirmation');
  perform pg_temp.t172_expect($s$select count(*) from public.salary_transfer_tokens$s$,
    '42501', 'client select tokens');
  perform pg_temp.t172_expect(format($s$
    insert into public.salary_transfer_tokens (household_id, submission_id, payer_slot, minted_from,
      minted_amount, token_hash, recipient_email, expires_at)
    values ('17200000-0000-0000-0000-0000000000a1', %L, 'a', 'a', 4250, %L, 'x@example.invalid', now() + interval '1 day')$s$,
    current_setting('t172.jan'), pg_temp.t172_hash('client-forged')), '42501', 'client insert token');
  perform pg_temp.t172_expect($s$delete from public.salary_transfer_tokens$s$, '42501', 'client delete tokens');

  -- The service-role helpers are not client-executable.
  perform pg_temp.t172_expect(format($s$select public.mint_salary_transfer_token(%L, %L, 'tc172-a@example.invalid')$s$,
    current_setting('t172.jan'), pg_temp.t172_hash('client-mint')), '42501', 'client mint');
  perform pg_temp.t172_expect(format($s$select public.salary_transfer_token_context(%L)$s$,
    pg_temp.t172_hash('client-context')), '42501', 'client context');
  perform pg_temp.t172_expect($s$select public.confirm_salary_transfer_by_token(gen_random_uuid())$s$,
    '42501', 'client confirm by token');
  perform pg_temp.t172_expect($s$select public.discard_salary_transfer_token(gen_random_uuid())$s$,
    '42501', 'client discard token');
  perform pg_temp.t172_expect(format($s$select private.request_salary_transfer_confirmation('17200000-0000-0000-0000-0000000000a1', %L)$s$,
    current_setting('t172.feb')), '42501', 'client request confirmation');

  -- sync_apply_rows / sync_delete_rows know neither table, and the month row's
  -- allowlist rejects confirmed_* keys.
  perform pg_temp.t172_expect(format($s$select public.sync_apply_rows('t172-forge-1', 'salary_transfer_confirmations',
      '[{"id":%s,"confirmed_at":"2026-01-31T00:00:00Z"}]'::jsonb, '{}'::jsonb, false)$s$,
    to_jsonb(current_setting('t172.jan'))), '22023', 'sync_apply_rows on confirmations');
  perform pg_temp.t172_expect(format($s$select public.sync_apply_rows('t172-forge-2', 'salary_transfer_tokens',
      '[{"id":"x"}]'::jsonb, '{}'::jsonb, false)$s$), '22023', 'sync_apply_rows on tokens');
  perform pg_temp.t172_expect(format($s$select public.sync_apply_rows('t172-forge-3', 'salary_submissions',
      jsonb_build_array(jsonb_build_object('id', %L, 'confirmed_at', '2026-01-31T00:00:00Z',
        'confirmed_from', 'a', 'confirmed_amount', 4250)),
      jsonb_build_object('salary_submissions:' || %L, 1), false)$s$,
    current_setting('t172.jan'), current_setting('t172.jan')), '22023', 'sync_apply_rows with confirmed_* keys');
  perform pg_temp.t172_expect(format($s$select public.sync_delete_rows('t172-forge-4', 'salary_transfer_confirmations',
      array[%L], jsonb_build_object('salary_transfer_confirmations:' || %L, null))$s$,
    current_setting('t172.jan'), current_setting('t172.jan')), '22023', 'sync_delete_rows on confirmations');
end $$;
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
begin
  perform pg_temp.t172_expect($s$select count(*) from public.salary_transfer_confirmations$s$,
    '42501', 'anon reads confirmations');
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer(%L, 'a', 4250)$s$,
    current_setting('t172.jan')), '42501', 'anon confirm');
end $$;
reset role;

do $$
begin
  if (select confirmed_at from public.salary_transfer_confirmations
       where submission_id = current_setting('t172.jan')) is not null then
    raise exception 'FAIL a forged write landed'; end if;
end $$;

-- ── payer rule, stale expected figure, < 0.5 ──────────────────────────────────

set local role authenticated;
do $$
begin
  -- B is the payee: 42501 on confirm and undo, even with the right figure.
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000002');
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer(%L, 'a', 4250)$s$,
    current_setting('t172.jan')), '42501', 'payee confirm');
  perform pg_temp.t172_expect(format($s$select public.undo_salary_transfer_confirmation(%L)$s$,
    current_setting('t172.jan')), '42501', 'payee undo');

  -- A is the payer, but with a figure they did not see: 40001.
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer(%L, 'a', 4000)$s$,
    current_setting('t172.jan')), '40001', 'stale expected amount');
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer(%L, 'b', 4250)$s$,
    current_setting('t172.jan')), '40001', 'stale expected from');
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer(%L, null, null)$s$,
    current_setting('t172.jan')), '40001', 'null expected figure');
  perform pg_temp.t172_expect($s$select public.confirm_salary_transfer('no-such-row', 'a', 4250)$s$,
    '42501', 'unknown row');

  -- Even month (0 kr): 22023 on confirm and resend.
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer(%L, 'a', 0)$s$,
    current_setting('t172.feb')), '22023', 'confirm 0 kr');
  perform pg_temp.t172_expect(format($s$select public.request_salary_transfer_email(%L)$s$,
    current_setting('t172.feb')), '22023', 'resend 0 kr');
end $$;
reset role;

-- A legacy (imported) month of 0,40 kr a → b: < 0.5 is 22023, never written.
set local role authenticated;
do $$
declare res jsonb;
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  res := public.sync_apply_rows('t172-import-small', 'salary_submissions',
    '[{"id":"t172-small","month":"2025-05","person_a_name":"Anna","income_a":30000.8,
       "person_b_name":"Bo","income_b":30000,"transfer_from":"a","transfer_to":"b",
       "transfer_amount":0.4,"equal_share":30000.4,"note":null,"income_items":[]}]',
    '{"salary_submissions:t172-small":null}', false);
  if res ->> 'status' <> 'applied' then raise exception 'FAIL small import: %', res; end if;
  perform pg_temp.t172_expect($s$select public.confirm_salary_transfer('t172-small', 'a', 0.4)$s$,
    '22023', 'confirm 0,40 kr');
  -- And the 0,5 boundary is confirmable (legacy month, requested_at null).
  res := public.sync_apply_rows('t172-import-half', 'salary_submissions',
    '[{"id":"t172-half","month":"2025-06","person_a_name":"Anna","income_a":30001,
       "person_b_name":"Bo","income_b":30000,"transfer_from":"a","transfer_to":"b",
       "transfer_amount":0.5,"equal_share":30000.5,"note":null,"income_items":[]}]',
    '{"salary_submissions:t172-half":null}', false);
  res := public.confirm_salary_transfer('t172-half', 'a', 0.5);
  if res ->> 'status' <> 'confirmed' then raise exception 'FAIL confirm 0,50 kr: %', res; end if;
end $$;
reset role;

do $$
declare c public.salary_transfer_confirmations%rowtype;
begin
  if exists (select 1 from public.salary_transfer_confirmations where submission_id = 't172-small') then
    raise exception 'FAIL 0,40 kr written'; end if;
  -- Importing enqueued nothing (D5: no request for imported months).
  if exists (select 1 from public.salary_emails where submission_id in ('t172-small', 't172-half')) then
    raise exception 'FAIL import enqueued'; end if;
  select * into strict c from public.salary_transfer_confirmations where submission_id = 't172-half';
  if c.requested_at is not null or c.confirmed_amount <> 0.5 or c.confirmed_via <> 'app' then
    raise exception 'FAIL legacy manual confirm: %', row_to_json(c); end if;
end $$;

-- Undo of a never-requested (legacy) confirmation removes the row (back to no status).
set local role authenticated;
do $$
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  if public.undo_salary_transfer_confirmation('t172-half') <> 'undone' then
    raise exception 'FAIL legacy undo'; end if;
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.salary_transfer_confirmations where submission_id = 't172-half') then
    raise exception 'FAIL legacy undo left a row'; end if;
end $$;

-- ── tokens: mint, context, newer mint revokes older ───────────────────────────

set local role service_role;
do $$
declare res jsonb;
begin
  perform pg_temp.t172_service();
  -- Wrong recipient (the payee), bad hash, empty recipient, 0 kr month, unknown row.
  perform pg_temp.t172_expect(format($s$select public.mint_salary_transfer_token(%L, %L, 'tc172-b@example.invalid')$s$,
    current_setting('t172.jan'), pg_temp.t172_hash('t172-wrong')), '42501', 'mint for payee');
  perform pg_temp.t172_expect(format($s$select public.mint_salary_transfer_token(%L, 'ABC', 'tc172-a@example.invalid')$s$,
    current_setting('t172.jan')), '22023', 'mint bad hash');
  perform pg_temp.t172_expect(format($s$select public.mint_salary_transfer_token(%L, %L, '  ')$s$,
    current_setting('t172.jan'), pg_temp.t172_hash('t172-empty')), '22023', 'mint empty recipient');
  perform pg_temp.t172_expect(format($s$select public.mint_salary_transfer_token(%L, %L, 'tc172-a@example.invalid')$s$,
    current_setting('t172.feb'), pg_temp.t172_hash('t172-feb')), '22023', 'mint 0 kr');
  perform pg_temp.t172_expect(format($s$select public.mint_salary_transfer_token('no-such-row', %L, 'tc172-a@example.invalid')$s$,
    pg_temp.t172_hash('t172-none')), 'P0002', 'mint unknown row');

  -- Mint h1 (recipient compared case-insensitively).
  res := public.mint_salary_transfer_token(current_setting('t172.jan'), pg_temp.t172_hash('t172-h1'), ' TC172-A@example.invalid ');
  if res ->> 'submission_id' <> current_setting('t172.jan') or res ->> 'month' <> '2026-01'
     or res ->> 'payer_slot' <> 'a' or res ->> 'payee_slot' <> 'b'
     or res ->> 'payer_name' <> 'Anna' or res ->> 'payee_name' <> 'Bo'
     or (res ->> 'amount')::numeric <> 4250
     or res ->> 'household_id' <> '17200000-0000-0000-0000-0000000000a1'
     or (res ->> 'expires_at')::timestamptz <> now() + interval '60 days' then
    raise exception 'FAIL mint h1: %', res; end if;
  perform set_config('t172.h1', res ->> 'token_id', true);

  res := public.salary_transfer_token_context(pg_temp.t172_hash('t172-h1'));
  if res ->> 'status' <> 'awaiting' or res ->> 'token_id' <> current_setting('t172.h1')
     or (res ->> 'amount')::numeric <> 4250 or res ->> 'payer_name' <> 'Anna' or res ->> 'payee_name' <> 'Bo'
     or res ->> 'month' <> '2026-01' or res -> 'confirmed_at' <> 'null'::jsonb then
    raise exception 'FAIL context h1: %', res; end if;
  -- Context never confirms.
  if (select confirmed_at from public.salary_transfer_confirmations
       where submission_id = current_setting('t172.jan')) is not null then
    raise exception 'FAIL context confirmed'; end if;

  -- Malformed / unknown hashes → NULL, identically.
  if public.salary_transfer_token_context('nope') is not null
     or public.salary_transfer_token_context(null) is not null
     or public.salary_transfer_token_context(upper(pg_temp.t172_hash('t172-h1'))) is not null
     or public.salary_transfer_token_context(pg_temp.t172_hash('t172-unknown')) is not null then
    raise exception 'FAIL context of bad tokens'; end if;
  -- The raw token is not a hash: passing it unhashed fails too.
  if public.salary_transfer_token_context('t172-h1') is not null then
    raise exception 'FAIL context of raw token'; end if;

  -- A newer mint does NOT revoke h1 (S14: its email may still fail).
  res := public.mint_salary_transfer_token(current_setting('t172.jan'), pg_temp.t172_hash('t172-h2'), 'tc172-a@example.invalid');
  perform set_config('t172.h2', res ->> 'token_id', true);
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h1')) ->> 'status' <> 'awaiting' then
    raise exception 'FAIL h1 revoked by a mint alone'; end if;
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h2')) ->> 'status' <> 'awaiting' then
    raise exception 'FAIL h2 context'; end if;
  -- Activating h2 (its email went out) revokes h1 but leaves h2 live.
  perform public.activate_salary_transfer_token(current_setting('t172.h2')::uuid);
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h1')) is not null then
    raise exception 'FAIL h1 still live after h2 was activated'; end if;
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h2')) ->> 'status' <> 'awaiting' then
    raise exception 'FAIL activation revoked its own token'; end if;
  -- Activating an unknown id is a no-op.
  perform public.activate_salary_transfer_token(gen_random_uuid());
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h2')) ->> 'status' <> 'awaiting' then
    raise exception 'FAIL unknown activation touched h2'; end if;
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer_by_token(%L)$s$,
    current_setting('t172.h1')), 'P0002', 'confirm with revoked h1');
  -- A reused token hash is rejected (unique).
  perform pg_temp.t172_expect(format($s$select public.mint_salary_transfer_token(%L, %L, 'tc172-a@example.invalid')$s$,
    current_setting('t172.jan'), pg_temp.t172_hash('t172-h2')), '23505', 'mint duplicate hash');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- discard: an unsent token is deleted, and the previous link (h2) stays live.
do $$
declare res jsonb;
begin
  set local role service_role;
  perform pg_temp.t172_service();
  res := public.mint_salary_transfer_token(current_setting('t172.jan'), pg_temp.t172_hash('t172-unsent'), 'tc172-a@example.invalid');
  perform public.discard_salary_transfer_token((res ->> 'token_id')::uuid);
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h2')) ->> 'status' <> 'awaiting' then
    raise exception 'FAIL h2 not live after a discarded mint'; end if;
  reset role;
  if exists (select 1 from public.salary_transfer_tokens where id = (res ->> 'token_id')::uuid) then
    raise exception 'FAIL discard'; end if;
end $$;
select set_config('request.jwt.claims', '', true);

-- ── in-app confirm → already_confirmed → undo ────────────────────────────────

-- A live token to prove an in-app confirm revokes it.
set local role service_role;
do $$
declare res jsonb;
begin
  perform pg_temp.t172_service();
  res := public.mint_salary_transfer_token(current_setting('t172.jan'), pg_temp.t172_hash('t172-h3'), 'tc172-a@example.invalid');
  perform set_config('t172.h3', res ->> 'token_id', true);
end $$;
reset role;

set local role authenticated;
do $$
declare res jsonb; again jsonb;
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  res := public.confirm_salary_transfer(current_setting('t172.jan'), 'a', 4250.00);
  if res ->> 'status' <> 'confirmed' or res ->> 'confirmed_at' is null then
    raise exception 'FAIL app confirm: %', res; end if;
  again := public.confirm_salary_transfer(current_setting('t172.jan'), 'a', 4250);
  if again ->> 'status' <> 'already_confirmed' or again ->> 'confirmed_at' <> res ->> 'confirmed_at' then
    raise exception 'FAIL app confirm again: %', again; end if;
end $$;
reset role;

do $$
declare c public.salary_transfer_confirmations%rowtype;
begin
  select * into strict c from public.salary_transfer_confirmations where submission_id = current_setting('t172.jan');
  if c.requested_at is null or c.confirmed_at is null or c.confirmed_from <> 'a'
     or c.confirmed_amount::text <> '4250' or c.confirmed_via <> 'app'
     or c.confirmed_by_user_id is distinct from '17200000-0000-0000-0000-000000000001'::uuid then
    raise exception 'FAIL app snapshot: %', row_to_json(c); end if;
  if exists (select 1 from public.salary_transfer_tokens
              where submission_id = current_setting('t172.jan') and revoked_at is null) then
    raise exception 'FAIL app confirm left a live token'; end if;
end $$;

set local role authenticated;
do $$
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  if public.undo_salary_transfer_confirmation(current_setting('t172.jan')) <> 'undone' then
    raise exception 'FAIL undo'; end if;
  if public.undo_salary_transfer_confirmation(current_setting('t172.jan')) <> 'not_confirmed' then
    raise exception 'FAIL second undo'; end if;
end $$;
reset role;

do $$
declare c public.salary_transfer_confirmations%rowtype;
begin
  select * into strict c from public.salary_transfer_confirmations where submission_id = current_setting('t172.jan');
  if c.requested_at is null or c.confirmed_at is not null or c.confirmed_from is not null
     or c.confirmed_amount is not null or c.confirmed_via is not null or c.confirmed_by_user_id is not null then
    raise exception 'FAIL undo kept request / cleared snapshot: %', row_to_json(c); end if;
end $$;

-- ── email confirm: confirmed → already_confirmed; other tokens revoked ───────

set local role service_role;
do $$
declare res jsonb; h4 uuid; h5 uuid;
begin
  perform pg_temp.t172_service();
  res := public.mint_salary_transfer_token(current_setting('t172.jan'), pg_temp.t172_hash('t172-h4'), 'tc172-a@example.invalid');
  h4 := (res ->> 'token_id')::uuid;
  perform set_config('t172.h4', h4::text, true);
  -- A second live token for the same row (as if minted concurrently).
  insert into public.salary_transfer_tokens (household_id, submission_id, payer_slot, minted_from, minted_amount,
      token_hash, recipient_email, expires_at)
    values ('17200000-0000-0000-0000-0000000000a1', current_setting('t172.jan'), 'a', 'a', 4250,
      pg_temp.t172_hash('t172-h5'), 'tc172-a@example.invalid', now() + interval '60 days')
    returning id into h5;
  perform set_config('t172.h5', h5::text, true);

  res := public.confirm_salary_transfer_by_token(h4);
  if res ->> 'status' <> 'confirmed' or res ->> 'confirmed_at' is null then
    raise exception 'FAIL email confirm: %', res; end if;
  res := public.confirm_salary_transfer_by_token(h4);
  if res ->> 'status' <> 'already_confirmed' then raise exception 'FAIL email confirm again: %', res; end if;
  res := public.salary_transfer_token_context(pg_temp.t172_hash('t172-h4'));
  if res ->> 'status' <> 'confirmed' or res ->> 'confirmed_at' is null then
    raise exception 'FAIL context after email confirm: %', res; end if;
  -- The other live token is revoked.
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h5')) is not null then
    raise exception 'FAIL h5 still live'; end if;
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer_by_token(%L)$s$, h5),
    'P0002', 'confirm with revoked h5');
  perform pg_temp.t172_expect($s$select public.confirm_salary_transfer_by_token(gen_random_uuid())$s$,
    'P0002', 'confirm with unknown token id');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare c public.salary_transfer_confirmations%rowtype;
begin
  select * into strict c from public.salary_transfer_confirmations where submission_id = current_setting('t172.jan');
  if c.requested_at is null or c.confirmed_via <> 'email' or c.confirmed_by_user_id is not null
     or c.confirmed_from <> 'a' or c.confirmed_amount <> 4250 then
    raise exception 'FAIL email snapshot: %', row_to_json(c); end if;
end $$;

-- In-app confirm of the same figure after an email confirm: already_confirmed.
set local role authenticated;
do $$
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  if public.confirm_salary_transfer(current_setting('t172.jan'), 'a', 4250) ->> 'status' <> 'already_confirmed' then
    raise exception 'FAIL app after email'; end if;
end $$;
reset role;

-- ── D2 stale: B corrects to 43 000 → 4 500; the token says 'changed' ──────────

set local role authenticated;
do $$
declare res jsonb; rev bigint; id text := current_setting('t172.jan');
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000002');
  select revision into strict rev from public.salary_submissions where salary_submissions.id = current_setting('t172.jan');
  res := public.sync_apply_rows('t172-edit-jan', 'salary_submissions',
    jsonb_build_array(jsonb_build_object('id', id, 'income_b', 43000, 'transfer_amount', 4500,
      'equal_share', 47500, 'income_items',
      '[{"owner":"a","label":"Lön","amount":52000},{"owner":"b","label":"Lön","amount":43000}]'::jsonb)),
    jsonb_build_object('salary_submissions:' || id, rev), false);
  if res ->> 'status' <> 'applied' then raise exception 'FAIL edit jan: %', res; end if;
end $$;
reset role;

set local role service_role;
do $$
declare res jsonb;
begin
  perform pg_temp.t172_service();
  res := public.salary_transfer_token_context(pg_temp.t172_hash('t172-h4'));
  if res ->> 'status' <> 'changed' or (res ->> 'amount')::numeric <> 4250 or res -> 'confirmed_at' <> 'null'::jsonb then
    raise exception 'FAIL context changed: %', res; end if;
  res := public.confirm_salary_transfer_by_token(current_setting('t172.h4')::uuid);
  if res ->> 'status' <> 'changed' then raise exception 'FAIL confirm changed: %', res; end if;
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare c public.salary_transfer_confirmations%rowtype;
begin
  -- The 4 250 snapshot is untouched (stale is derived, nothing rewritten).
  select * into strict c from public.salary_transfer_confirmations where submission_id = current_setting('t172.jan');
  if c.confirmed_amount::text <> '4250' or c.confirmed_via <> 'email' then
    raise exception 'FAIL changed rewrote the snapshot: %', row_to_json(c); end if;
end $$;

set local role authenticated;
do $$
declare res jsonb;
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer(%L, 'a', 4250)$s$,
    current_setting('t172.jan')), '40001', 'confirm the old figure after the edit');
  res := public.confirm_salary_transfer(current_setting('t172.jan'), 'a', 4500);
  if res ->> 'status' <> 'confirmed' then raise exception 'FAIL confirm new figure: %', res; end if;
end $$;
reset role;

do $$
declare c public.salary_transfer_confirmations%rowtype;
begin
  select * into strict c from public.salary_transfer_confirmations where submission_id = current_setting('t172.jan');
  if c.confirmed_amount::text <> '4500' or c.confirmed_from <> 'a' or c.confirmed_via <> 'app'
     or c.requested_at is null then
    raise exception 'FAIL re-confirm snapshot: %', row_to_json(c); end if;
  -- The in-app confirm revoked h4 too.
  if exists (select 1 from public.salary_transfer_tokens
              where submission_id = current_setting('t172.jan') and revoked_at is null) then
    raise exception 'FAIL re-confirm left a live token'; end if;
end $$;

-- ── token liveness: expiry, slot reassignment, member removal ────────────────

set local role service_role;
do $$
declare res jsonb; tid uuid;
begin
  perform pg_temp.t172_service();
  res := public.mint_salary_transfer_token(current_setting('t172.jan'), pg_temp.t172_hash('t172-h6'), 'tc172-a@example.invalid');
  tid := (res ->> 'token_id')::uuid;
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h6')) ->> 'status' <> 'confirmed' then
    raise exception 'FAIL h6 context (4 500 is confirmed)'; end if;
  perform set_config('t172.h6', tid::text, true);
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$
begin
  -- Expired.
  update public.salary_transfer_tokens set expires_at = now() - interval '1 second'
   where id = current_setting('t172.h6')::uuid;
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h6')) is not null then
    raise exception 'FAIL expired token resolves'; end if;
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer_by_token(%L)$s$,
    current_setting('t172.h6')), 'P0002', 'confirm with expired token');
  update public.salary_transfer_tokens set expires_at = now() + interval '1 day'
   where id = current_setting('t172.h6')::uuid;

  -- Payer slot reassigned to someone else.
  update public.household_people set assigned_email = 'tc172-new@example.invalid'
   where household_id = '17200000-0000-0000-0000-0000000000a1' and slot = 'a';
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h6')) is not null then
    raise exception 'FAIL reassigned slot token resolves'; end if;
  perform pg_temp.t172_expect(format($s$select public.confirm_salary_transfer_by_token(%L)$s$,
    current_setting('t172.h6')), 'P0002', 'confirm after reassignment');
  update public.household_people set assigned_email = 'tc172-a@example.invalid'
   where household_id = '17200000-0000-0000-0000-0000000000a1' and slot = 'a';

  -- Payer no longer a member.
  delete from public.household_members
   where household_id = '17200000-0000-0000-0000-0000000000a1' and user_id = '17200000-0000-0000-0000-000000000001';
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h6')) is not null then
    raise exception 'FAIL ex-member token resolves'; end if;
  insert into public.household_members (household_id, user_id, role)
    values ('17200000-0000-0000-0000-0000000000a1', '17200000-0000-0000-0000-000000000001', 'owner');

  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h6')) is null then
    raise exception 'FAIL restored token does not resolve'; end if;
end $$;

-- Undo revokes live tokens.
set local role authenticated;
do $$
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000001');
  if public.undo_salary_transfer_confirmation(current_setting('t172.jan')) <> 'undone' then
    raise exception 'FAIL undo 4 500'; end if;
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.salary_transfer_tokens
              where submission_id = current_setting('t172.jan') and revoked_at is null) then
    raise exception 'FAIL undo left a live token'; end if;
end $$;

-- ── manual resend: already_queued / queued, any member, payer-only email ─────

set local role authenticated;
do $$
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000002');
  -- The finalize 'auto' row is still unsent → throttled.
  if public.request_salary_transfer_email(current_setting('t172.jan')) <> 'already_queued' then
    raise exception 'FAIL resend throttled'; end if;
end $$;
reset role;
update public.salary_emails set sent_at = now()
 where submission_id = current_setting('t172.jan') and kind = 'transfer_confirm';
set local role authenticated;
do $$
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000002');
  if public.request_salary_transfer_email(current_setting('t172.jan')) <> 'queued' then
    raise exception 'FAIL resend queued'; end if;
  if public.request_salary_transfer_email(current_setting('t172.jan')) <> 'already_queued' then
    raise exception 'FAIL resend re-throttled'; end if;
end $$;
reset role;
do $$
declare e public.salary_emails%rowtype;
begin
  select * into strict e from public.salary_emails
   where submission_id = current_setting('t172.jan') and kind = 'transfer_confirm' and sent_at is null;
  if e."trigger" <> 'manual' or e.actor_user_id is distinct from '17200000-0000-0000-0000-000000000002'::uuid
     or e.submitter_slot is not null then
    raise exception 'FAIL resend row: %', row_to_json(e); end if;
end $$;

-- ── unassigned payer slot (D3): any member confirms and undoes ────────────────

set local role authenticated;
do $$
declare res jsonb; mar_id text;
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000004');
  res := public.save_salary_half('2026-03', 'a', '[{"label":"Lön","amount":60000}]', null, null);
  res := public.save_salary_half('2026-03', 'b', '[{"label":"Lön","amount":50000}]', null, null);
  if res ->> 'status' <> 'finalized' then raise exception 'FAIL unassigned finalize: %', res; end if;
  select id into strict mar_id from public.salary_submissions where month = '2026-03';
  perform set_config('t172.mar', mar_id, true);

  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000005');
  res := public.confirm_salary_transfer(mar_id, 'a', 5000);
  if res ->> 'status' <> 'confirmed' then raise exception 'FAIL unassigned confirm: %', res; end if;
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000004');
  if public.undo_salary_transfer_confirmation(mar_id) <> 'undone' then
    raise exception 'FAIL unassigned undo'; end if;
end $$;
reset role;

do $$
begin
  if (select count(*) from public.salary_emails where submission_id = current_setting('t172.mar')
       and kind = 'transfer_confirm' and "trigger" = 'auto') <> 1 then
    raise exception 'FAIL unassigned transfer email'; end if;
  if (select requested_at is null or confirmed_at is not null from public.salary_transfer_confirmations
       where submission_id = current_setting('t172.mar')) then
    raise exception 'FAIL unassigned state after undo'; end if;
end $$;

-- No assigned email ⇒ no member can be the token recipient: mint refuses.
set local role service_role;
do $$
begin
  perform pg_temp.t172_service();
  perform pg_temp.t172_expect(format($s$select public.mint_salary_transfer_token(%L, %L, 'tc172-c1@example.invalid')$s$,
    current_setting('t172.mar'), pg_temp.t172_hash('t172-mar')), '42501', 'mint for unassigned payer');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ── D6: the toggle off still records the request and the auto row (the sender skips it) ──

insert into public.salary_reminder_settings (household_id, request_transfer_confirm)
  values ('17200000-0000-0000-0000-0000000000a3', false);
do $$
declare hh uuid := '17200000-0000-0000-0000-0000000000a3'; sub_id text;
begin
  insert into public.salary_submission_drafts (household_id, month, slot, income_items, note, submitted_via) values
    (hh, '2026-04', 'a', '[{"label":"Lön","amount":40000}]', null, 'email'),
    (hh, '2026-04', 'b', '[{"label":"Lön","amount":41000}]', null, 'email');
  if private.finalize_salary_month(hh, '2026-04') <> 'finalized' then raise exception 'FAIL apr finalize'; end if;
  select id into strict sub_id from public.salary_submissions where household_id = hh and month = '2026-04';
  -- B pays A 500: payer is b.
  if (select transfer_from from public.salary_submissions where id = sub_id) <> 'b' then
    raise exception 'FAIL apr payer'; end if;
  if not exists (select 1 from public.salary_transfer_confirmations where submission_id = sub_id and requested_at is not null)
     or (select count(*) from public.salary_emails where submission_id = sub_id and kind = 'transfer_confirm') <> 1 then
    raise exception 'FAIL apr request with toggle off'; end if;
  -- The service-role finalize path enqueues with a null actor.
  if (select actor_user_id from public.salary_emails where submission_id = sub_id and kind = 'transfer_confirm') is not null then
    raise exception 'FAIL apr actor'; end if;
end $$;

-- ── household_has_persisted_data discovers both new tables ────────────────────

do $$
begin
  if (select count(*) from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
        join pg_catalog.pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and a.attname = 'household_id' and a.attnum > 0 and not a.attisdropped
         and c.relname in ('salary_transfer_confirmations', 'salary_transfer_tokens')) <> 2 then
    raise exception 'FAIL persisted-data discovery'; end if;
end $$;

-- ── durable delete of the month cascades the confirmation and its tokens ─────

set local role service_role;
do $$
begin
  perform pg_temp.t172_service();
  perform public.mint_salary_transfer_token(current_setting('t172.jan'), pg_temp.t172_hash('t172-h7'), 'tc172-a@example.invalid');
end $$;
reset role;
select set_config('request.jwt.claims', '', true);

do $$
begin
  if not exists (select 1 from public.salary_transfer_tokens where submission_id = current_setting('t172.jan'))
     or not exists (select 1 from public.salary_transfer_confirmations where submission_id = current_setting('t172.jan')) then
    raise exception 'FAIL pre-delete fixtures'; end if;
end $$;

set local role authenticated;
do $$
declare res jsonb; rev bigint; id text := current_setting('t172.jan');
begin
  perform pg_temp.t172_as('17200000-0000-0000-0000-000000000002');
  select revision into strict rev from public.salary_submissions where salary_submissions.id = current_setting('t172.jan');
  res := public.sync_delete_rows('t172-delete-jan', 'salary_submissions', array[id],
    jsonb_build_object('salary_submissions:' || id, rev));
  if res ->> 'status' <> 'applied' then raise exception 'FAIL delete jan: %', res; end if;
end $$;
reset role;

do $$
begin
  if exists (select 1 from public.salary_submissions where id = current_setting('t172.jan'))
     or exists (select 1 from public.salary_transfer_confirmations where submission_id = current_setting('t172.jan'))
     or exists (select 1 from public.salary_transfer_tokens where submission_id = current_setting('t172.jan')) then
    raise exception 'FAIL durable delete did not cascade'; end if;
  -- The deleted row's token now resolves as unknown.
  if public.salary_transfer_token_context(pg_temp.t172_hash('t172-h7')) is not null then
    raise exception 'FAIL deleted row token resolves'; end if;
end $$;

-- ── grants as catalogued ──────────────────────────────────────────────────────

do $$
begin
  if has_function_privilege('anon', 'public.confirm_salary_transfer(text, text, numeric)', 'execute')
     or not has_function_privilege('authenticated', 'public.confirm_salary_transfer(text, text, numeric)', 'execute')
     or has_function_privilege('anon', 'public.undo_salary_transfer_confirmation(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.undo_salary_transfer_confirmation(text)', 'execute')
     or has_function_privilege('anon', 'public.request_salary_transfer_email(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.request_salary_transfer_email(text)', 'execute')
     or has_function_privilege('authenticated', 'public.confirm_salary_transfer_by_token(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.confirm_salary_transfer_by_token(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.mint_salary_transfer_token(text, text, text)', 'execute')
     or not has_function_privilege('service_role', 'public.mint_salary_transfer_token(text, text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.salary_transfer_token_context(text)', 'execute')
     or not has_function_privilege('service_role', 'public.salary_transfer_token_context(text)', 'execute')
     or has_function_privilege('authenticated', 'public.discard_salary_transfer_token(uuid)', 'execute')
     or has_function_privilege('anon', 'public.activate_salary_transfer_token(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.activate_salary_transfer_token(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.activate_salary_transfer_token(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.discard_salary_transfer_token(uuid)', 'execute')
     or has_function_privilege('authenticated', 'private.request_salary_transfer_confirmation(uuid, text)', 'execute')
     or has_function_privilege('authenticated', 'private.revoke_salary_transfer_tokens(text, uuid)', 'execute')
     or has_function_privilege('authenticated', 'private.salary_transfer_token_live(public.salary_transfer_tokens)', 'execute') then
    raise exception 'FAIL function grants';
  end if;
end $$;

do $$ begin raise notice 'plan172 transfer ALL PASS'; end $$;

rollback;
