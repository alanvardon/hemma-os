-- How many bank purchases the other person has left to sort: a count per month,
-- for the household only, and nothing else. Fictional fixtures only.
begin;

create extension if not exists pgtap with schema extensions;
select plan(15);

create function public.left_test_sign_in(p_who int, p_claims jsonb default '{}') returns void
language sql as $f$
  select set_config('request.jwt.claims', (jsonb_build_object(
    'sub', '71100000-0000-4000-8000-00000000000' || p_who, 'role', 'authenticated'
  ) || p_claims)::text, true)
$f$;
grant execute on function public.left_test_sign_in(int, jsonb) to authenticated, anon;

-- 1 and 2 share a household, 3 is in another one, 4 has none.
insert into auth.users(id, email)
select ('71100000-0000-4000-8000-00000000000' || n)::uuid, 'left-' || n || '@example.invalid' from generate_series(1, 4) n;
insert into public.households(id, name) values
  ('71100000-0000-4000-8000-0000000000a1', 'Left to sort fixture 1'),
  ('71100000-0000-4000-8000-0000000000a2', 'Left to sort fixture 2');
insert into public.household_members(household_id, user_id, role) values
  ('71100000-0000-4000-8000-0000000000a1', '71100000-0000-4000-8000-000000000001', 'owner'),
  ('71100000-0000-4000-8000-0000000000a1', '71100000-0000-4000-8000-000000000002', 'member'),
  ('71100000-0000-4000-8000-0000000000a2', '71100000-0000-4000-8000-000000000003', 'owner');
insert into private.bank_sessions(id, user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until)
select ('71200000-0000-4000-8000-00000000000' || n)::uuid, ('71100000-0000-4000-8000-00000000000' || n)::uuid,
       ('71100000-0000-4000-8000-0000000000a' || case when n = 3 then 2 else 1 end)::uuid, 'left-session-' || n, 'Fiktiv Bank', 'SE', now() + interval '180 days'
  from generate_series(1, 3) n;
insert into public.bank_accounts(id, user_id, household_id, session_id, eb_account_uid, display_name, currency, fronted_by)
select ('71300000-0000-4000-8000-00000000000' || n)::uuid, ('71100000-0000-4000-8000-00000000000' || n)::uuid,
       ('71100000-0000-4000-8000-0000000000a' || case when n = 3 then 2 else 1 end)::uuid, ('71200000-0000-4000-8000-00000000000' || n)::uuid,
       'left-account-' || n, 'Fiktivt kort ' || n, 'SEK', 'a'
  from generate_series(1, 3) n;
-- 2 has three undecided (two in November, one in December) and two decided.
insert into public.bank_inbox(user_id, account_id, ext_id, date_purchased, description, charge, state, decided_at) values
  ('71100000-0000-4000-8000-000000000001', '71300000-0000-4000-8000-000000000001', 'a1', '2026-11-05', 'Fiktiv egen', 10, 'new', null),
  ('71100000-0000-4000-8000-000000000002', '71300000-0000-4000-8000-000000000002', 'b1', '2026-11-01', 'Fiktiv hemlighet', 1234, 'new', null),
  ('71100000-0000-4000-8000-000000000002', '71300000-0000-4000-8000-000000000002', 'b2', '2026-11-30', 'Fiktiv present', 555, 'new', null),
  ('71100000-0000-4000-8000-000000000002', '71300000-0000-4000-8000-000000000002', 'b3', '2026-12-01', 'Fiktiv resa', 777, 'new', null),
  ('71100000-0000-4000-8000-000000000002', '71300000-0000-4000-8000-000000000002', 'b4', '2026-11-10', 'Fiktiv delad', 20, 'imported', now()),
  ('71100000-0000-4000-8000-000000000002', '71300000-0000-4000-8000-000000000002', 'b5', '2026-11-11', 'Fiktiv egen', 30, 'dismissed', now()),
  ('71100000-0000-4000-8000-000000000003', '71300000-0000-4000-8000-000000000003', 'c1', '2026-11-12', 'Fiktiv granne', 40, 'new', null);

select has_function('public', 'bank_left_to_sort', array[]::text[], 'public.bank_left_to_sort() exists');
select ok((select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = 'public.bank_left_to_sort()'::regprocedure),
  'it is security definer with an empty search_path');
select ok(has_function_privilege('authenticated', 'public.bank_left_to_sort()', 'execute'), 'a signed-in user may call it');
select ok(not has_function_privilege('anon', 'public.bank_left_to_sort()', 'execute'), 'anon may not');

set local role authenticated;
select public.left_test_sign_in(1);
select is(public.bank_left_to_sort(), '{"2026-11": 2, "2026-12": 1}'::jsonb,
  'the other person''s undecided purchases, per month: not one''s own, not decided ones, not another household''s');
select is((select count(*) from public.bank_inbox where user_id <> auth.uid()), 0::bigint, 'the rows themselves are still hidden');

select public.left_test_sign_in(2);
select is(public.bank_left_to_sort(), '{"2026-11": 1}'::jsonb, 'it works the other way too');
select public.left_test_sign_in(3);
select is(public.bank_left_to_sort(), '{}'::jsonb, 'alone in the household: nothing left, and nothing about the neighbours');
select public.left_test_sign_in(4);
select is(public.bank_left_to_sort(), null, 'without a household it says nothing');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select is(public.bank_left_to_sort(), null, 'without a user it says nothing');

-- The same second factor as for the rows.
reset role;
insert into auth.mfa_factors(id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values
  ('71500000-0000-4000-8000-000000000001', '71100000-0000-4000-8000-000000000001', 'Fiktiv app', 'totp', 'verified', now(), now(), 'FICTIONALSECRETA');
set local role authenticated;
select public.left_test_sign_in(1, '{"aal":"aal1"}');
select is(public.bank_left_to_sort(), null, 'an authenticator app and no code yet: it says nothing');
select public.left_test_sign_in(1, '{"aal":"aal2"}');
select is(public.bank_left_to_sort(), '{"2026-11": 2, "2026-12": 1}'::jsonb, 'after the code it does');
select public.left_test_sign_in(2);
select is(public.bank_left_to_sort(), '{"2026-11": 1}'::jsonb, 'the other person''s app does not matter');

-- Sorted, and gone from the household.
update public.bank_inbox set state = 'dismissed', decided_at = now() where ext_id in ('b1', 'b2');
select public.left_test_sign_in(1, '{"aal":"aal2"}');
select is(public.bank_left_to_sort(), '{"2026-12": 1}'::jsonb, 'what has been sorted is no longer counted');
reset role;
delete from public.household_members where user_id = '71100000-0000-4000-8000-000000000002';
set local role authenticated;
select is(public.bank_left_to_sort(), '{}'::jsonb, 'somebody who has left the household is not counted');

select * from finish();
rollback;
