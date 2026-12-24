-- Plan 170, stage 5 — row estimates say nothing about the purchases that wait in
-- the bank inbox. Fictional fixtures only.
begin;

create extension if not exists pgtap with schema extensions;
select plan(13);

-- Rolled back with the transaction. The planner's row estimate for the inbox
-- rows that match a condition, as the caller gets it (security invoker).
create function public.inbox_test_estimate(p_where text) returns text
language plpgsql as $f$
declare plan json;
begin
  execute 'explain (format json) select 1 from public.bank_inbox where ' || p_where into plan;
  return plan -> 0 -> 'Plan' ->> 'Plan Rows';
end;
$f$;
grant execute on function public.inbox_test_estimate(text) to authenticated;

-- User 1 has 600 waiting purchases, every third one alike. User 2 is the partner.
insert into auth.users(id, email) values
  ('70600000-0000-4000-8000-000000000001', 'statistics-owner@example.invalid'),
  ('70600000-0000-4000-8000-000000000002', 'statistics-partner@example.invalid');
insert into public.households(id, name) values
  ('70600000-0000-4000-8000-0000000000a1', 'Statistics fixture household');
insert into public.household_members(household_id, user_id, role) values
  ('70600000-0000-4000-8000-0000000000a1', '70600000-0000-4000-8000-000000000001', 'owner'),
  ('70600000-0000-4000-8000-0000000000a1', '70600000-0000-4000-8000-000000000002', 'member');
insert into private.bank_sessions(id, user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until)
values ('70600000-0000-4000-8000-0000000000b1', '70600000-0000-4000-8000-000000000001',
        '70600000-0000-4000-8000-0000000000a1', 'fictional-statistics-session', 'Fiktiv Bank', 'SE', now() + interval '180 days');
insert into public.bank_accounts(id, user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by)
values ('70600000-0000-4000-8000-0000000000c1', '70600000-0000-4000-8000-000000000001',
        '70600000-0000-4000-8000-0000000000a1', '70600000-0000-4000-8000-0000000000b1',
        'fictional-statistics-account', 'Fiktivt kort', 'SEK', 'a');
insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge)
select '70600000-0000-4000-8000-000000000001', '70600000-0000-4000-8000-0000000000c1', 'statistics-' || g,
       case when g % 3 = 0 then date '2026-11-06' else date '2026-11-01' + g % 28 end,
       case when g % 3 = 0 then 'Fiktiv matbutik' else 'Fiktivt köp ' || g end,
       case when g % 3 = 0 then 249.00 else g end
  from generate_series(1, 600) g;
analyze public.bank_inbox;

-- ---------------------------------------------------------------------------
-- What is kept
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(attname::text order by attname) from pg_catalog.pg_stats
    where schemaname = 'public' and tablename = 'bank_inbox'
      and attname in ('description', 'date_purchased', 'charge')),
  null, 'ANALYZE keeps no statistics on the text, date and amount'
);
select ok(
  exists (select 1 from pg_catalog.pg_stats
           where schemaname = 'public' and tablename = 'bank_inbox' and attname = 'user_id'),
  'it does on the other columns, so ANALYZE has run'
);
select is(
  (select array_agg(attname || ' ' || format_type(atttypid, atttypmod) || case when attnotnull then ' not null' else '' end order by attname)
     from pg_catalog.pg_attribute
    where attrelid = 'public.bank_inbox'::regclass and attname in ('description', 'date_purchased', 'charge')),
  array['charge numeric(12,2) not null', 'date_purchased date not null', 'description text not null'],
  'the three columns have the types they had'
);
select ok(
  exists (select 1 from pg_catalog.pg_constraint
           where conrelid = 'public.bank_inbox'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%charge <> %0%'),
  'an amount still cannot be zero'
);

-- ---------------------------------------------------------------------------
-- What the partner gets: the same answer for a value that is common and for one
-- that is not there
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"70600000-0000-4000-8000-000000000002","role":"authenticated","aal":"aal1"}', true);

select is((select count(*) from public.bank_inbox), 0::bigint, 'the partner sees none of the rows');
select is(public.inbox_test_estimate($$description = 'Fiktiv matbutik'$$),
          public.inbox_test_estimate($$description = 'Finns inte'$$), 'text: common and absent look the same');
select is(public.inbox_test_estimate($$description >= 'Fiktiv m' and description < 'Fiktiv n'$$),
          public.inbox_test_estimate($$description >= 'Q' and description < 'R'$$), 'beginning of a text: common and absent look the same');
select is(public.inbox_test_estimate($$date_purchased = '2026-11-06'$$),
          public.inbox_test_estimate($$date_purchased = '2020-01-01'$$), 'date: common and absent look the same');
select is(public.inbox_test_estimate($$date_purchased between '2026-11-01' and '2026-11-28'$$),
          public.inbox_test_estimate($$date_purchased between '2020-01-01' and '2020-01-28'$$), 'period: with and without purchases look the same');
select is(public.inbox_test_estimate('charge = 249.00'),
          public.inbox_test_estimate('charge = 888.88'), 'amount: common and absent look the same');
select is(public.inbox_test_estimate('charge > 100'),
          public.inbox_test_estimate('charge > 900000'), 'amounts above a limit: with and without purchases look the same');

-- ---------------------------------------------------------------------------
-- The measurement works: with statistics, the same questions get different
-- answers, and rewriting the column removes statistics that already exist
-- ---------------------------------------------------------------------------
reset role;
alter table public.bank_inbox alter column description set statistics default;
analyze public.bank_inbox;
set local role authenticated;
select isnt(public.inbox_test_estimate($$description = 'Fiktiv matbutik'$$),
            public.inbox_test_estimate($$description = 'Finns inte'$$), 'with statistics, a common text would show');
reset role;
alter table public.bank_inbox alter column description type text, alter column description set statistics 0;
select is(
  (select count(*) from pg_catalog.pg_stats where schemaname = 'public' and tablename = 'bank_inbox' and attname = 'description'),
  0::bigint, 'rewriting the column as the migration does removes what was collected'
);

select * from finish();

rollback;
