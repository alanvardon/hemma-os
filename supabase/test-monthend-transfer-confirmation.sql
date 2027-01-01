-- Proof: the payer confirms the transfer of a settlement in Månadsavslut
-- (20270101100000_monthend_transfer_confirmation.sql).
-- LOCAL DATABASE ONLY. All data is fictional. One transaction, rolled back.
--
-- Run after `supabase db reset`:
--   docker cp supabase/test-monthend-transfer-confirmation.sql supabase_db_hemma-os:/tmp/t.sql
--   docker exec supabase_db_hemma-os psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql
-- Success ends with the "monthend transfer ALL PASS" notice.
--
-- Golden values: B pays A 273,85 for pay-1. pay-2 is even. pay-3 is 0,40: below the
-- half krona of Löner, and still a transfer here.

begin;

insert into auth.users (id, email, aud, role) values
  ('27010000-0000-0000-0000-000000000001', 'me-a@example.invalid', 'authenticated', 'authenticated'),
  ('27010000-0000-0000-0000-000000000002', 'me-b@example.invalid', 'authenticated', 'authenticated'),
  ('27010000-0000-0000-0000-000000000003', 'me-other@example.invalid', 'authenticated', 'authenticated');
insert into public.households (id, name) values
  ('27010000-0000-0000-0000-0000000000a1', 'Month end one'),
  ('27010000-0000-0000-0000-0000000000a2', 'Month end two');
insert into public.household_members (household_id, user_id, role) values
  ('27010000-0000-0000-0000-0000000000a1', '27010000-0000-0000-0000-000000000001', 'owner'),
  ('27010000-0000-0000-0000-0000000000a1', '27010000-0000-0000-0000-000000000002', 'member'),
  ('27010000-0000-0000-0000-0000000000a2', '27010000-0000-0000-0000-000000000003', 'owner');
insert into public.household_people (household_id, slot, assigned_email) values
  ('27010000-0000-0000-0000-0000000000a1', 'a', 'me-a@example.invalid'),
  ('27010000-0000-0000-0000-0000000000a1', 'b', 'me-b@example.invalid');
insert into public.profiles (user_id, display_name) values
  ('27010000-0000-0000-0000-000000000001', 'Anna'), ('27010000-0000-0000-0000-000000000002', 'Bo');

create function pg_temp.be(p_user int) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '27010000-0000-0000-0000-00000000000' || p_user, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.expect(p_sql text, p_state text, p_label text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'FAIL %: expected %, got % (%)', p_label, p_state, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL %: expected %, statement succeeded', p_label, p_state;
end $$;
create function pg_temp.hash(p_raw text) returns text language sql as $$
  select encode(extensions.digest(p_raw, 'sha256'), 'hex');
$$;
-- Settles one new item through the app's own functions.
create function pg_temp.settle(p_id text, p_from text, p_to text, p_amount numeric) returns void language plpgsql as $$
declare res jsonb; rev bigint;
begin
  res := public.sync_apply_rows('op-item-' || p_id, 'monthend_items', jsonb_build_array(jsonb_build_object(
    'id', 'item-' || p_id, 'date_purchased', '2026-12-10', 'description', 'Fiktiv', 'enter_amount', 1, 'amount', 1,
    'fronted_by', 'a', 'owed_by', 'b')), jsonb_build_object('monthend_items:item-' || p_id, null), false);
  rev := (res -> 'revisions' ->> ('monthend_items:item-' || p_id))::bigint;
  if rev is null then raise exception 'FAIL item %: %', p_id, res; end if;
  res := public.sync_settle_items('op-settle-' || p_id, jsonb_build_object(
    'id', p_id, 'item_ids', jsonb_build_array('item-' || p_id), 'from_person', p_from, 'to_person', p_to,
    'amount', p_amount, 'period_label', 'December 2026', 'note', ''),
    jsonb_build_object('monthend_payments:' || p_id, null, 'monthend_items:item-' || p_id, rev));
  if res ->> 'status' <> 'applied' then raise exception 'FAIL settle %: %', p_id, res; end if;
end $$;
do $$ begin
  execute format('grant usage on schema %I to authenticated, anon, service_role',
    (select nspname from pg_catalog.pg_namespace where oid = pg_catalog.pg_my_temp_schema()));
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

-- ── settling asks the payer, and only when there is something to transfer ─────
set local role authenticated;
do $$ begin
  perform pg_temp.be(1);
  perform pg_temp.settle('pay-1', 'b', 'a', 273.85);
  perform pg_temp.settle('pay-2', null, null, 0);
  perform pg_temp.settle('pay-3', 'b', 'a', 0.40);
  -- A restored backup does not ask.
  perform public.sync_apply_rows('op-old', 'monthend_payments', '[{"id":"pay-old","item_ids":[],"from_person":"a","to_person":"b","amount":500,"period_label":"Maj 2025","note":""}]',
    '{"monthend_payments:pay-old":null}', true);
end $$;
reset role;
do $$ begin
  if not exists (select 1 from public.monthend_payments where id = 'pay-old') then raise exception 'FAIL restore fixture'; end if;
  if (select string_agg(payment_id, ',' order by payment_id) from public.monthend_transfer_confirmations
       where requested_at is not null and confirmed_at is null) is distinct from 'pay-1,pay-3' then
    raise exception 'FAIL requests'; end if;
  if (select string_agg(submission_id || ':' || "trigger", ',' order by submission_id) from public.salary_emails
       where kind = 'monthend_transfer') is distinct from 'pay-1:auto,pay-3:auto' then raise exception 'FAIL emails'; end if;
end $$;

-- ── who may confirm, and what ─────────────────────────────────────────────────
set local role authenticated;
do $$
declare res jsonb; res2 jsonb;
begin
  -- The one who is paid sees it, and can neither confirm nor undo it.
  perform pg_temp.be(1);
  if (select count(*) from public.monthend_transfer_confirmations) <> 2 then raise exception 'FAIL payee reads'; end if;
  perform pg_temp.expect($s$select public.confirm_monthend_transfer('pay-1', 'b', 273.85)$s$, '42501', 'payee confirms');
  perform pg_temp.expect($s$select public.undo_monthend_transfer_confirmation('pay-1')$s$, '42501', 'payee undoes');
  -- Nobody writes the tables directly, reads tokens, or uses the sender's functions.
  perform pg_temp.expect($s$update public.monthend_transfer_confirmations set confirmed_at = now()$s$, '42501', 'direct update');
  perform pg_temp.expect($s$insert into public.monthend_transfer_confirmations (payment_id, household_id, requested_at)
    values ('pay-2', '27010000-0000-0000-0000-0000000000a1', now())$s$, '42501', 'direct insert');
  perform pg_temp.expect($s$delete from public.monthend_transfer_confirmations$s$, '42501', 'direct delete');
  perform pg_temp.expect($s$select count(*) from public.monthend_transfer_tokens$s$, '42501', 'read tokens');
  perform pg_temp.expect($s$select public.monthend_transfer_token_context(repeat('0', 64))$s$, '42501', 'context as member');
  perform pg_temp.expect($s$select public.sync_apply_rows('op-forge', 'monthend_transfer_confirmations', '[{"id":"x"}]',
    '{"monthend_transfer_confirmations:x":null}', false)$s$, '22023', 'forge through sync');

  -- Another household: nothing to see, and no difference from one that isn't there.
  perform pg_temp.be(3);
  if exists (select 1 from public.monthend_transfer_confirmations) then raise exception 'FAIL isolation'; end if;
  perform pg_temp.expect($s$select public.confirm_monthend_transfer('pay-1', 'b', 273.85)$s$, 'P0002', 'other household confirms');
  perform pg_temp.expect($s$select public.undo_monthend_transfer_confirmation('pay-1')$s$, 'P0002', 'other household undoes');
  perform pg_temp.expect($s$select public.request_monthend_transfer_email('pay-1')$s$, 'P0002', 'other household reminds');
  perform pg_temp.expect($s$select public.confirm_monthend_transfer('nope', 'b', 273.85)$s$, 'P0002', 'unknown');

  -- The payer: only the figure that is there.
  perform pg_temp.be(2);
  perform pg_temp.expect($s$select public.confirm_monthend_transfer('pay-1', 'b', 273.84)$s$, '40001', 'other amount');
  perform pg_temp.expect($s$select public.confirm_monthend_transfer('pay-1', 'a', 273.85)$s$, '40001', 'other payer');
  perform pg_temp.expect($s$select public.confirm_monthend_transfer('pay-1', null, null)$s$, '40001', 'nothing seen');
  perform pg_temp.expect($s$select public.confirm_monthend_transfer('pay-2', null, 0)$s$, '22023', 'even');
  res := public.confirm_monthend_transfer('pay-1', 'b', 273.85);
  res2 := public.confirm_monthend_transfer('pay-1', 'b', 273.85);
  if res ->> 'status' <> 'confirmed' or res2 ->> 'status' <> 'already_confirmed' or res ->> 'confirmed_at' <> res2 ->> 'confirmed_at' then
    raise exception 'FAIL confirm % %', res, res2; end if;
  if not exists (select 1 from public.monthend_transfer_confirmations where payment_id = 'pay-1'
       and confirmed_from = 'b' and confirmed_amount = 273.85 and confirmed_via = 'app' and requested_at is not null) then
    raise exception 'FAIL snapshot'; end if;
  if public.undo_monthend_transfer_confirmation('pay-1') <> 'undone' or public.undo_monthend_transfer_confirmation('pay-1') <> 'not_confirmed' then
    raise exception 'FAIL undo'; end if;
  if not exists (select 1 from public.monthend_transfer_confirmations where payment_id = 'pay-1' and confirmed_at is null and confirmed_amount is null) then
    raise exception 'FAIL undo keeps the request'; end if;

  -- From before this was asked: confirmed by hand, and gone when undone.
  perform pg_temp.be(1);
  if public.confirm_monthend_transfer('pay-old', 'a', 500) ->> 'status' <> 'confirmed' then raise exception 'FAIL old'; end if;
  if public.undo_monthend_transfer_confirmation('pay-old') <> 'undone' then raise exception 'FAIL old undo'; end if;
  if exists (select 1 from public.monthend_transfer_confirmations where payment_id = 'pay-old') then raise exception 'FAIL old row stays'; end if;

  -- A reminder: one at a time, and either of them may ask.
  if public.request_monthend_transfer_email('pay-1') <> 'already_queued' then raise exception 'FAIL throttle'; end if;
  if public.request_monthend_transfer_email('pay-old') <> 'queued' then raise exception 'FAIL reminder'; end if;
  perform pg_temp.expect($s$select public.request_monthend_transfer_email('pay-2')$s$, '22023', 'remind even');
end $$;

set local role anon;
do $$ begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform pg_temp.expect($s$select public.confirm_monthend_transfer('pay-1', 'b', 273.85)$s$, '42501', 'anon confirms');
  perform pg_temp.expect($s$select count(*) from public.monthend_transfer_confirmations$s$, '42501', 'anon reads');
end $$;

-- ── the link ──────────────────────────────────────────────────────────────────
set local role service_role;
do $$
declare one jsonb; two jsonb; ctx jsonb; res jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform pg_temp.expect(format($s$select public.mint_monthend_transfer_token('pay-1', %L, 'me-a@example.invalid')$s$, pg_temp.hash('x')), '42501', 'mint for the payee');
  perform pg_temp.expect(format($s$select public.mint_monthend_transfer_token('pay-1', %L, ' ')$s$, pg_temp.hash('x')), '42501', 'mint for nobody');
  perform pg_temp.expect(format($s$select public.mint_monthend_transfer_token('pay-2', %L, 'me-b@example.invalid')$s$, pg_temp.hash('x')), '22023', 'mint even');
  perform pg_temp.expect(format($s$select public.mint_monthend_transfer_token('nope', %L, 'me-b@example.invalid')$s$, pg_temp.hash('x')), 'P0002', 'mint unknown');
  perform pg_temp.expect($s$select public.mint_monthend_transfer_token('pay-1', 'raw', 'me-b@example.invalid')$s$, '22023', 'mint bad hash');
  if exists (select 1 from public.monthend_transfer_tokens) then raise exception 'FAIL a refused mint left a token'; end if;

  one := public.mint_monthend_transfer_token('pay-1', pg_temp.hash('one'), 'ME-B@example.invalid');
  if one - 'token_id' <> jsonb_build_object('household_id', '27010000-0000-0000-0000-0000000000a1', 'payment_id', 'pay-1',
       'label', 'December 2026', 'payer_slot', 'b', 'payer_name', 'Bo', 'payee_name', 'Anna', 'amount', 273.85, 'currency', 'SEK') then
    raise exception 'FAIL mint %', one; end if;
  two := public.mint_monthend_transfer_token('pay-1', pg_temp.hash('two'), 'me-b@example.invalid');
  -- The first works until the second has been sent.
  if public.monthend_transfer_token_context(pg_temp.hash('one')) ->> 'status' <> 'awaiting' then raise exception 'FAIL first link'; end if;
  perform public.activate_monthend_transfer_token((two ->> 'token_id')::uuid);
  if public.monthend_transfer_token_context(pg_temp.hash('one')) is not null then raise exception 'FAIL first link stays'; end if;
  perform pg_temp.expect(format('select public.confirm_monthend_transfer_by_token(%L)', one ->> 'token_id'), 'P0002', 'retired link');
  if public.monthend_transfer_token_context(pg_temp.hash('unknown')) is not null
     or public.monthend_transfer_token_context('raw') is not null then raise exception 'FAIL unknown link'; end if;
  -- Reading never confirms.
  ctx := public.monthend_transfer_token_context(pg_temp.hash('two'));
  if ctx ->> 'status' <> 'awaiting' or ctx ->> 'confirmed_at' is not null
     or exists (select 1 from public.monthend_transfer_confirmations where confirmed_at is not null) then raise exception 'FAIL context %', ctx; end if;

  -- The figure has changed: this link can't confirm it.
  update public.monthend_payments set amount = 300 where id = 'pay-1';
  if public.monthend_transfer_token_context(pg_temp.hash('two')) ->> 'status' <> 'changed' then raise exception 'FAIL changed'; end if;
  res := public.confirm_monthend_transfer_by_token((two ->> 'token_id')::uuid);
  if res ->> 'status' <> 'changed' or exists (select 1 from public.monthend_transfer_confirmations where confirmed_at is not null) then
    raise exception 'FAIL confirm changed %', res; end if;
  update public.monthend_payments set amount = 273.85 where id = 'pay-1';

  res := public.confirm_monthend_transfer_by_token((two ->> 'token_id')::uuid);
  if res ->> 'status' <> 'confirmed' then raise exception 'FAIL link confirms %', res; end if;
  if public.confirm_monthend_transfer_by_token((two ->> 'token_id')::uuid) ->> 'status' <> 'already_confirmed' then raise exception 'FAIL second press'; end if;
  if not exists (select 1 from public.monthend_transfer_confirmations where payment_id = 'pay-1' and confirmed_via = 'email' and confirmed_by_user_id is null) then
    raise exception 'FAIL via email'; end if;
  ctx := public.monthend_transfer_token_context(pg_temp.hash('two'));
  if ctx ->> 'status' <> 'confirmed' or ctx ->> 'confirmed_at' is null then raise exception 'FAIL confirmed context %', ctx; end if;
  perform public.discard_monthend_transfer_token((one ->> 'token_id')::uuid);
  if (select count(*) from public.monthend_transfer_tokens) <> 1 then raise exception 'FAIL discard'; end if;
end $$;
reset role;

-- Expired, or the payer is no longer that person.
update public.monthend_transfer_tokens set expires_at = now() - interval '1 second';
do $$ begin
  if public.monthend_transfer_token_context(pg_temp.hash('two')) is not null then raise exception 'FAIL expired'; end if; end $$;
update public.monthend_transfer_tokens set expires_at = now() + interval '1 day';
update public.household_people set assigned_email = null where slot = 'b' and household_id = '27010000-0000-0000-0000-0000000000a1';
do $$ begin
  if public.monthend_transfer_token_context(pg_temp.hash('two')) is not null then raise exception 'FAIL reassigned'; end if; end $$;
update public.household_people set assigned_email = 'me-b@example.invalid' where slot = 'b' and household_id = '27010000-0000-0000-0000-0000000000a1';

-- ── undo in the app kills the link; opening again removes everything ──────────
set local role authenticated;
do $$
declare res jsonb;
begin
  perform pg_temp.be(2);
  if public.undo_monthend_transfer_confirmation('pay-1') <> 'undone' then raise exception 'FAIL undo of a link'; end if;
  res := public.sync_unsettle_payment('op-reopen', 'pay-1', jsonb_build_object(
    'monthend_payments:pay-1', (select revision from public.monthend_payments where id = 'pay-1'),
    'monthend_items:item-pay-1', (select revision from public.monthend_items where id = 'item-pay-1')));
  if res ->> 'status' <> 'applied' then raise exception 'FAIL reopen %', res; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.monthend_transfer_tokens where revoked_at is null) <> 0 then raise exception 'FAIL undo keeps the link'; end if;
  if exists (select 1 from public.monthend_transfer_confirmations where payment_id = 'pay-1')
     or exists (select 1 from public.monthend_transfer_tokens where payment_id = 'pay-1') then raise exception 'FAIL reopen leaves rows'; end if;
  raise notice 'monthend transfer ALL PASS';
end $$;

rollback;
