-- Plan 206, stage 2 — save receipts are deleted after 90 days.
-- Covers: which receipts go, who may run the purge, and for every kind of
-- synced operation what the server does when the same request arrives again
-- after its receipt was purged. Also the reply contract the app relies on.
-- Fictional fixtures only.
begin;

create extension if not exists pgtap with schema extensions;
select plan(57);

insert into auth.users(id, email) values
  ('81000000-0000-4000-8000-000000000001', 'receipt-a@example.invalid'),
  ('81000000-0000-4000-8000-000000000002', 'receipt-partner@example.invalid');
insert into public.households(id, name) values
  ('82000000-0000-4000-8000-000000000001', 'Receipt fixture');
insert into public.household_members(household_id, user_id, role) values
  ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001', 'owner'),
  ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000002', 'member');

-- ---------------------------------------------------------------------------
-- The purge itself
-- ---------------------------------------------------------------------------
select ok(
  (select p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig = array['search_path=""']
    from pg_catalog.pg_proc p where p.oid = to_regprocedure('private.purge_sync_receipts()')),
  'the purge is a security definer function, owned by postgres, with an empty search_path'
);
select is(
  (select array_agg(r order by r) from unnest(array['public', 'anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, to_regprocedure('private.purge_sync_receipts()'), 'execute')),
  null, 'neither client roles nor service_role hold execute on the purge'
);

insert into private.sync_operation_receipts(household_id, operation_id, actor_user_id, request_hash, response, created_at)
select '82000000-0000-4000-8000-000000000001', id, '81000000-0000-4000-8000-000000000001',
  repeat('0', 64), '{"status":"applied","revisions":{}}', now() - age
from (values
  ('91 days', interval '91 days'), ('just over', interval '90 days 1 microsecond'),
  ('exactly 90 days', interval '90 days'), ('89 days', interval '89 days'), ('new', interval '0')
) receipts(id, age);

create temp table writes_before as
  select schemaname, relname, n_tup_ins, n_tup_upd, n_tup_del from pg_catalog.pg_stat_xact_user_tables;
select private.purge_sync_receipts();

select is(
  (select array_agg(operation_id order by created_at) from private.sync_operation_receipts
    where household_id = '82000000-0000-4000-8000-000000000001'),
  array['exactly 90 days', '89 days', 'new'],
  'receipts older than 90 days go; one that is exactly 90 days old stays'
);
select is(
  (select array_agg(distinct relname::text) from (
    select schemaname, relname, n_tup_ins, n_tup_upd, n_tup_del from pg_catalog.pg_stat_xact_user_tables
      where schemaname in ('public', 'private', 'auth')
    except select * from writes_before) changed),
  array['sync_operation_receipts'], 'the purge writes to no other table'
);
select lives_ok($$select private.purge_sync_receipts()$$, 'the purge runs when nothing is old enough');

set local role anon;
select throws_ok($$select private.purge_sync_receipts()$$, '42501', null, 'anon cannot run the purge');
set local role service_role;
select throws_ok($$select private.purge_sync_receipts()$$, '42501', null, 'service_role cannot run the purge');
set local role authenticated;
select throws_ok($$select private.purge_sync_receipts()$$, '42501',
  'permission denied for function purge_sync_receipts', 'authenticated cannot run the purge');
reset role;

-- ---------------------------------------------------------------------------
-- Requests: $1 is the operation id (= name), $2 the expected revisions.
-- Names that start with "partner" are sent by the other household member.
-- ---------------------------------------------------------------------------
create temp table receipt_test_requests(name text primary key, call text not null, expected jsonb not null);
grant select on receipt_test_requests to authenticated;
insert into receipt_test_requests values
  ('create', $$sync_apply_rows($1, 'scenarios', '[{"id":"s1","name":"first"}]', $2, false)$$, '{"scenarios:s1":null}'),
  ('change', $$sync_apply_rows($1, 'scenarios', '[{"id":"s1","name":"changed"}]', $2, false)$$, '{"scenarios:s1":1}'),
  ('partner edits s1', $$sync_apply_rows($1, 'scenarios', '[{"id":"s1","name":"partner"}]', $2, false)$$, '{"scenarios:s1":2}'),
  ('partner deletes s1', $$sync_delete_rows($1, 'scenarios', array['s1'], $2)$$, '{"scenarios:s1":3}'),
  ('delete unknown', $$sync_delete_rows($1, 'scenarios', array['never-saved'], $2)$$, '{"scenarios:never-saved":null}'),

  ('settings', $$sync_apply_tool_state($1, 'konsultkalkyl', '{"v":1}', ($2->>'tool_state:konsultkalkyl')::bigint, false)$$, '{"tool_state:konsultkalkyl":null}'),
  ('settings change', $$sync_apply_tool_state($1, 'konsultkalkyl', '{"v":2}', ($2->>'tool_state:konsultkalkyl')::bigint, false)$$, '{"tool_state:konsultkalkyl":1}'),
  ('partner edits settings', $$sync_apply_tool_state($1, 'konsultkalkyl', '{"v":3}', ($2->>'tool_state:konsultkalkyl')::bigint, false)$$, '{"tool_state:konsultkalkyl":2}'),

  ('item', $$sync_apply_rows($1, 'monthend_items', '[{"id":"i1","amount":100,"paid":false,"payment_id":null}]', $2, false)$$, '{"monthend_items:i1":null}'),
  ('settle', $$sync_settle_items($1, '{"id":"p1","item_ids":["i1"],"amount":100}', $2)$$, '{"monthend_payments:p1":null,"monthend_items:i1":1}'),
  ('reopen', $$sync_unsettle_payment($1, 'p1', $2)$$, '{"monthend_payments:p1":1,"monthend_items:i1":2}'),
  ('partner settles again', $$sync_settle_items($1, '{"id":"p2","item_ids":["i1"],"amount":100}', $2)$$, '{"monthend_payments:p2":null,"monthend_items:i1":3}'),

  ('loan part', $$sync_apply_rows($1, 'mortgage_loan_parts', '[{"id":"lp","label":"Fiktiv del"}]', $2, false)$$, '{"mortgage_loan_parts:lp":null}'),
  ('loan payment', $$sync_apply_rows($1, 'mortgage_payments', '[{"id":"mp","loan_part_id":"lp"}]', $2, false)$$, '{"mortgage_payments:mp":null}'),
  ('delete loan part', $$sync_delete_mortgage_loan_part($1, 'lp', $2)$$, '{"mortgage_loan_parts:lp":1,"mortgage_payments:mp":1}'),

  ('banks', $$sync_apply_rows($1, 'mortgage_banks', '[{"id":"b1","label":"Fiktiv bank"},{"id":"b2","label":"Annan bank"}]', $2, false)$$, '{"mortgage_banks:b1":null,"mortgage_banks:b2":null}'),
  ('agreement', $$sync_apply_rows($1, 'mortgages', '[{"id":"m1","bank_id":"b1","label":"Avtal 1","start_date":"2026-01-01","archived":false}]', $2, false)$$, '{"mortgages:m1":null}'),
  ('bank change', $$sync_change_mortgage_bank($1, 'm1', ($2->>'mortgages:m1')::bigint, '{"id":"m2","label":"Avtal 2","bank_id":"b2"}', '[{"id":"n1","label":"Ny del","balance":1000000}]', '2026-06-01')$$, '{"mortgages:m1":1}'),
  ('partner edits n1', $$sync_apply_rows($1, 'mortgage_loan_parts', '[{"id":"n1","label":"partner"}]', $2, false)$$, '{"mortgage_loan_parts:n1":1}'),
  ('undo bank change', $$sync_revert_mortgage_bank_change($1, 'm2', $2)$$, '{"mortgages:m2":1,"mortgages:m1":2,"mortgage_loan_parts:n1":2}'),
  ('bank change 2', $$sync_change_mortgage_bank($1, 'm1', ($2->>'mortgages:m1')::bigint, '{"id":"m3","label":"Avtal 3","bank_id":"b2"}', '[]', '2026-06-01')$$, '{"mortgages:m1":3}'),
  ('partner changes bank', $$sync_change_mortgage_bank($1, 'm3', ($2->>'mortgages:m3')::bigint, '{"id":"m4","label":"Avtal 4","bank_id":"b1"}', '[]', '2026-09-01')$$, '{"mortgages:m3":1}'),

  ('import', $$sync_apply_rows($1, 'scenarios', '[{"id":"s2","name":"imported"}]', $2, true)$$, '{"scenarios:s2":null}'),
  ('partner edits s2', $$sync_apply_rows($1, 'scenarios', '[{"id":"s2","name":"partner"}]', $2, false)$$, '{"scenarios:s2":1}'),
  ('partner deletes s2', $$sync_delete_rows($1, 'scenarios', array['s2'], $2)$$, '{"scenarios:s2":2}'),
  ('import settings', $$sync_apply_tool_state($1, 'lonevaxling', '{"v":1}', ($2->>'tool_state:lonevaxling')::bigint, true)$$, '{"tool_state:lonevaxling":null}'),
  ('partner edits imported settings', $$sync_apply_tool_state($1, 'lonevaxling', '{"v":2}', ($2->>'tool_state:lonevaxling')::bigint, false)$$, '{"tool_state:lonevaxling":1}'),
  ('late import', $$sync_apply_tool_state($1, 'konsultkalkyl', '{"v":0}', ($2->>'tool_state:konsultkalkyl')::bigint, true)$$, '{"tool_state:konsultkalkyl":null}');

-- All synced data in the household. The deletion list counts by id only: its
-- timestamps may be refreshed.
create function public.receipt_test_data() returns jsonb
language plpgsql security definer set search_path = '' as $f$
declare tbl text; part jsonb; result jsonb := '{}';
begin
  foreach tbl in array array['scenarios', 'salary_submissions', 'monthend_items', 'monthend_payments',
    'mortgage_loan_parts', 'mortgage_rate_periods', 'mortgage_payments', 'mortgage_valuations',
    'mortgage_contributions', 'mortgage_banks', 'mortgages', 'house_items', 'attic_plans', 'tool_state'] loop
    execute format('select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.%I t
      where household_id = ''82000000-0000-4000-8000-000000000001'' %s', tbl,
      case tbl when 'tool_state' then 'and tool <> ''sync-tombstones-v1''' else '' end) into part;
    result := result || jsonb_build_object(tbl, part);
  end loop;
  return result || jsonb_build_object('deleted', (
    select jsonb_agg(r.key || ':' || id order by r.key, id)
      from public.tool_state t, jsonb_each(t.data->'resources') r, jsonb_object_keys(r.value) id
      where t.household_id = '82000000-0000-4000-8000-000000000001' and t.tool = 'sync-tombstones-v1'));
end;
$f$;

-- Makes one receipt 91 days old and runs the real purge. True when it is gone.
create function public.receipt_test_purge(p_name text) returns boolean
language plpgsql security definer set search_path = '' as $f$
begin
  update private.sync_operation_receipts set created_at = now() - interval '91 days'
    where household_id = '82000000-0000-4000-8000-000000000001' and operation_id = p_name;
  perform private.purge_sync_receipts();
  return not exists (select 1 from private.sync_operation_receipts
    where household_id = '82000000-0000-4000-8000-000000000001' and operation_id = p_name);
end;
$f$;

create function public.receipt_test_send(p_name text) returns jsonb language plpgsql as $f$
declare request record; reply jsonb;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub',
    '81000000-0000-4000-8000-00000000000' || case when p_name like 'partner%' then '2' else '1' end)::text, true);
  select * into request from receipt_test_requests where name = p_name;
  execute 'select public.' || request.call into reply using p_name, request.expected;
  return reply;
exception when others then
  return jsonb_build_object('status', sqlstate || ' ' || sqlerrm);
end;
$f$;

-- Sends requests for the first time. Besides being applied, each reply must
-- keep the contract: per key null, or the expected revision + 1 (1 when none).
create function public.receipt_test_first(variadic p_names text[]) returns text language plpgsql as $f$
declare p_name text; reply jsonb;
begin
  foreach p_name in array p_names loop
    reply := public.receipt_test_send(p_name);
    if reply->>'status' <> 'applied' or exists (
      select 1 from receipt_test_requests q, jsonb_each(reply->'revisions') r
      where q.name = p_name and r.value <> 'null'
        and r.value <> to_jsonb(coalesce((q.expected->>r.key)::bigint, 0) + 1)
    ) then return p_name || ': ' || reply::text; end if;
  end loop;
  return 'applied with own revisions';
end;
$f$;

-- Purges the request's receipt, sends it again, and compares the data.
create function public.receipt_test_repeat(p_name text) returns text language plpgsql as $f$
declare before jsonb; reply jsonb;
begin
  if not public.receipt_test_purge(p_name) then return 'the receipt was not purged'; end if;
  before := public.receipt_test_data();
  reply := public.receipt_test_send(p_name);
  return (reply->>'status')
    || case reply->>'status' when 'applied' then ' ' || (reply->'revisions')::text else '' end
    || case when public.receipt_test_data() = before then ', data unchanged' else ', DATA CHANGED' end;
end;
$f$;
grant execute on function public.receipt_test_data(), public.receipt_test_purge(text),
  public.receipt_test_send(text), public.receipt_test_first(text[]), public.receipt_test_repeat(text) to authenticated;

select is(
  (select array_agg(distinct split_part(call, '(', 1) order by split_part(call, '(', 1)) from receipt_test_requests),
  (select array_agg(p.proname::text order by p.proname::text) from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosrc like '%store_sync_receipt(%'),
  'every function that stores a receipt is covered here'
);

-- ---------------------------------------------------------------------------
-- Refused when repeated: a conflict or an error, never a second effect
-- ---------------------------------------------------------------------------
set local role authenticated;

select is(public.receipt_test_first('create'), 'applied with own revisions', 'a new row is saved');
select is(public.receipt_test_repeat('create'), 'conflict, data unchanged', 'new row, repeated');
select is(public.receipt_test_first('change'), 'applied with own revisions', 'the row is changed');
select is(public.receipt_test_repeat('change'), 'conflict, data unchanged', 'change, repeated');
select is(public.receipt_test_first('partner edits s1'), 'applied with own revisions', 'the partner edits the row');
select is(public.receipt_test_repeat('create'), 'conflict, data unchanged', 'new row, repeated after a later edit');
select is(public.receipt_test_repeat('change'), 'conflict, data unchanged', 'change, repeated after a later edit');
select is(public.receipt_test_first('partner deletes s1'), 'applied with own revisions', 'the partner deletes the row');
select is(public.receipt_test_repeat('create'), 'conflict, data unchanged', 'new row, repeated after a delete');
select is(public.receipt_test_repeat('change'), 'conflict, data unchanged', 'change, repeated after a delete');
select is(public.receipt_test_repeat('partner deletes s1'), 'conflict, data unchanged', 'delete, repeated');

select is(public.receipt_test_first('settings', 'settings change'), 'applied with own revisions', 'tool settings are saved and changed');
select is(public.receipt_test_repeat('settings'), 'conflict, data unchanged', 'new settings, repeated');
select is(public.receipt_test_repeat('settings change'), 'conflict, data unchanged', 'settings change, repeated');
select is(public.receipt_test_first('partner edits settings'), 'applied with own revisions', 'the partner edits the settings');
select is(public.receipt_test_repeat('settings change'), 'conflict, data unchanged', 'settings change, repeated after a later edit');

select is(public.receipt_test_first('item', 'settle'), 'applied with own revisions', 'an item is saved and settled');
select is(public.receipt_test_repeat('settle'), 'conflict, data unchanged', 'settlement, repeated');
select is(public.receipt_test_repeat('item'), '22023 settlement fields are server managed, data unchanged', 'new item, repeated after it was settled');
select is(public.receipt_test_first('reopen'), 'applied with own revisions', 'the settlement is reopened');
select is(public.receipt_test_repeat('reopen'), 'conflict, data unchanged', 'reopening, repeated');
select is(public.receipt_test_repeat('settle'), 'conflict, data unchanged', 'settlement, repeated after it was reopened');
select is(public.receipt_test_first('partner settles again'), 'applied with own revisions', 'the partner settles the item again');
select is(public.receipt_test_repeat('reopen'), 'conflict, data unchanged', 'reopening, repeated after a new settlement');
select is(public.receipt_test_repeat('settle'), 'conflict, data unchanged', 'settlement, repeated after a new settlement');

select is(public.receipt_test_first('loan part', 'loan payment', 'delete loan part'), 'applied with own revisions', 'a loan part is deleted with its payment');
select is(public.receipt_test_repeat('delete loan part'), 'conflict, data unchanged', 'loan part delete, repeated');
select is(public.receipt_test_repeat('loan payment'), '23503 deleted mortgage loan part cannot receive children, data unchanged', 'loan payment, repeated after its loan part was deleted');

-- ---------------------------------------------------------------------------
-- Answered "applied" when repeated. Nothing changes, but the revisions are
-- today's, not the ones the request produced. An app that takes them as the
-- base for its next save would overwrite the partner's edit.
-- ---------------------------------------------------------------------------
select is(public.receipt_test_first('import'), 'applied with own revisions', 'a row is imported');
select is(public.receipt_test_repeat('import'), 'applied {"scenarios:s2": 1}, data unchanged', 'import, repeated');
select is(public.receipt_test_first('partner edits s2'), 'applied with own revisions', 'the partner edits the imported row');
select is(public.receipt_test_repeat('import'), 'applied {"scenarios:s2": 2}, data unchanged',
  'THE APP MUST NOT TRUST THIS REVISION: import, repeated, answers with the partner''s revision');
select is(public.receipt_test_first('partner deletes s2'), 'applied with own revisions', 'the partner deletes the imported row');
select is(public.receipt_test_repeat('import'), 'applied {"scenarios:s2": null}, data unchanged', 'import, repeated after a delete, brings nothing back');

select is(public.receipt_test_first('import settings', 'partner edits imported settings'), 'applied with own revisions', 'settings are imported, then edited by the partner');
select is(public.receipt_test_repeat('import settings'), 'applied {"tool_state:lonevaxling": 2}, data unchanged',
  'THE APP MUST NOT TRUST THIS REVISION: settings import, repeated, answers with the partner''s revision');
select is(public.receipt_test_send('late import')->'revisions', '{"tool_state:konsultkalkyl": 3}',
  'THE APP MUST NOT TRUST THIS REVISION: the only first reply outside the contract, an import that finds existing data');

select is(public.receipt_test_first('banks', 'agreement', 'bank change', 'partner edits n1'), 'applied with own revisions', 'a bank change, then the partner edits the new loan part');
select is(public.receipt_test_repeat('bank change'), 'applied {"mortgages:m1": 2, "mortgages:m2": 1, "mortgage_loan_parts:n1": 2}, data unchanged',
  'THE APP MUST NOT TRUST THESE REVISIONS: bank change, repeated, answers with the partner''s revision');
select is(public.receipt_test_first('undo bank change'), 'applied with own revisions', 'the bank change is undone');
select is(public.receipt_test_repeat('undo bank change'), 'conflict, data unchanged', 'undoing a bank change, repeated');
select is(public.receipt_test_repeat('bank change'), '22023 mortgage id is not available, data unchanged', 'bank change, repeated after it was undone');
select is(public.receipt_test_first('bank change 2', 'partner changes bank'), 'applied with own revisions', 'two later bank changes');
select is(public.receipt_test_repeat('bank change 2'), '22023 bank change replay mismatch, data unchanged', 'bank change, repeated after a later one');

select is(public.receipt_test_first('delete unknown'), 'applied with own revisions', 'an id nobody saved is deleted');
select is(public.receipt_test_repeat('delete unknown'), 'applied {"scenarios:never-saved": null}, data unchanged', 'deleting an unknown id, repeated');

-- ---------------------------------------------------------------------------
-- The deletion list is what stops a repeat from bringing deleted rows back
-- ---------------------------------------------------------------------------
reset role;
create temp table deletion_list as
  select to_jsonb(t) as kept from public.tool_state t
  where household_id = '82000000-0000-4000-8000-000000000001' and tool = 'sync-tombstones-v1';
update private.sync_operation_receipts set created_at = now() - interval '91 days'
  where household_id = '82000000-0000-4000-8000-000000000001';
select private.purge_sync_receipts();

select is(
  (select count(*) from private.sync_operation_receipts where household_id = '82000000-0000-4000-8000-000000000001'),
  0::bigint, 'the purge removes every old receipt in the household'
);
select ok(
  (select kept #> '{data,resources,scenarios}' ?& array['s1', 's2'] and kept = to_jsonb(t)
    from deletion_list, public.tool_state t
    where t.household_id = '82000000-0000-4000-8000-000000000001' and t.tool = 'sync-tombstones-v1'),
  'the purge leaves the deletion list exactly as it was'
);

select * from finish();
rollback;
