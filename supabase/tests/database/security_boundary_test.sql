begin;

create extension if not exists pgtap with schema extensions;

select plan(26);

select is(
  (
    select count(*)
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  ),
  33::bigint,
  'the audited public-table inventory is complete'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
  ),
  'every public table has row-level security enabled'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a
      on a.attrelid = c.oid
     and a.attname = 'household_id'
     and a.attnum > 0
     and not a.attisdropped
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and c.relname not in (
        -- bank_accounts: user-owned, household-readable (status columns only),
        -- owner-only update; no client insert, and delete only through the
        -- bank-feed function's disconnect; asserted in bank_feed_test.sql.
        'bank_accounts',
        'household_invites',
        'household_members',
        'household_people',
        'notification_state',
        'salary_reminder_settings',
        'salary_submission_drafts',
        'salary_reminder_tokens',
        'salary_emails',
        -- plan 172: client read-only / service-role only; asserted below.
        'salary_transfer_confirmations',
        'salary_transfer_tokens',
        -- the same for Månadsavslut; asserted below.
        'monthend_transfer_confirmations',
        'monthend_transfer_tokens'
      )
      and not exists (
        select 1
        from pg_catalog.pg_policies p
        where p.schemaname = 'public'
          and p.tablename = c.relname
          and p.permissive = 'PERMISSIVE'
          and p.cmd = 'ALL'
          and 'authenticated' = any (p.roles)
          and p.qual ilike '%current_household%'
          and p.with_check ilike '%current_household%'
      )
  ),
  'every mutable household table has an authenticated ALL policy with USING and WITH CHECK isolation'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'households'
      and cmd = 'SELECT' and qual ilike '%current_household%'
  )
  and exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'household_members'
      and cmd = 'SELECT' and qual ilike '%current_household%'
  ),
  'households and household_members expose household-scoped reads only'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'notification_state'
      and cmd = 'SELECT' and qual ilike '%current_household%'
  )
  and not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'notification_state'
      and cmd in ('ALL', 'INSERT', 'UPDATE', 'DELETE')
      and 'authenticated' = any (roles)
  ),
  'notification_state is household-readable and client read-only'
);

select ok(
  not exists (
    select 1 from (values
      ('household_people')
    ) identity_tables(table_name)
    where not exists (
        select 1 from pg_catalog.pg_policies p
        where p.schemaname = 'public' and p.tablename = identity_tables.table_name
          and p.cmd = 'SELECT' and p.qual ilike '%current_household%'
      )
      or exists (
        select 1 from pg_catalog.pg_policies p
        where p.schemaname = 'public' and p.tablename = identity_tables.table_name
          and p.cmd in ('ALL', 'INSERT', 'UPDATE', 'DELETE')
          and 'authenticated' = any (p.roles)
      )
  ),
  'identity tables are household-readable and client read-only'
);

select ok(
  not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public'
      and table_name in ('household_people', 'profiles')
      and grantee in ('PUBLIC', 'anon', 'authenticated')
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
  ),
  'client roles cannot bypass the identity RPCs with direct table writes'
);

select ok(
  not exists (
    select 1 from (values
      ('public.household_identity()'),
      ('public.assign_household_people(text,text)'),
      ('public.set_my_profile_name(text)')
    ) identity_rpcs(signature)
    where has_function_privilege('public', signature, 'execute')
       or has_function_privilege('anon', signature, 'execute')
       or not has_function_privilege('authenticated', signature, 'execute')
  ),
  'only authenticated can execute the household identity RPCs'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'household_invites'
      and cmd = 'INSERT' and with_check ilike '%current_household%'
  )
  and exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'household_invites'
      and cmd = 'DELETE' and qual ilike '%current_household%'
  )
  and exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'household_invites'
      and cmd = 'SELECT' and qual ilike '%current_household%'
  )
  and exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'household_invites'
      and cmd = 'SELECT' and qual ilike '%auth.jwt%email%'
  ),
  'household_invites has scoped manage and recipient-read policies'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and p.prosecdef
      and not coalesce(p.proconfig, '{}'::text[]) @> array['search_path=""']
  ),
  'every application SECURITY DEFINER function pins an empty search_path'
);

select ok(
  not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    join pg_catalog.pg_roles owner on owner.oid = p.proowner
    where n.nspname in ('public', 'private')
      and p.prosecdef
      and owner.rolname <> 'postgres'
  ),
  'every application SECURITY DEFINER function is owned by postgres'
);

select ok(
  not has_function_privilege('public', 'public.hook_before_user_created(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.hook_before_user_created(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'execute')
  and has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute'),
  'the signup hook is executable only by the Auth administrator'
);

select ok(
  not has_function_privilege('public', 'public.email_may_sign_in(text)', 'execute')
  and not has_function_privilege('anon', 'public.email_may_sign_in(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.email_may_sign_in(text)', 'execute'),
  'the retired email_may_sign_in function is not client-executable'
);

select ok(
  not has_function_privilege('public', 'public.household_roster()', 'execute')
  and not has_function_privilege('anon', 'public.household_roster()', 'execute')
  and has_function_privilege('authenticated', 'public.household_roster()', 'execute')
  and not has_function_privilege(
    'public',
    'public.settle_items(text,jsonb,text,text,numeric,text,text,timestamp with time zone)',
    'execute'
  )
  and not has_function_privilege(
    'anon',
    'public.settle_items(text,jsonb,text,text,numeric,text,text,timestamp with time zone)',
    'execute'
  )
  and not has_function_privilege(
    'authenticated',
    'public.settle_items(text,jsonb,text,text,numeric,text,text,timestamp with time zone)',
    'execute'
  )
  and not has_function_privilege('public', 'public.unsettle_payment(text)', 'execute')
  and not has_function_privilege('anon', 'public.unsettle_payment(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.unsettle_payment(text)', 'execute')
  and not has_function_privilege('public', 'public.delete_household_rows(text,text[])', 'execute')
  and not has_function_privilege('anon', 'public.delete_household_rows(text,text[])', 'execute')
  and not has_function_privilege('authenticated', 'public.delete_household_rows(text,text[])', 'execute')
  and not has_function_privilege('authenticated', 'public.delete_mortgage_loan_part(text)', 'execute')
  and not exists (
    select 1 from (values
      ('public.sync_apply_rows(text,text,jsonb,jsonb,boolean)'),
      ('public.sync_apply_tool_state(text,text,jsonb,bigint,boolean)'),
      ('public.sync_delete_rows(text,text,text[],jsonb)'),
      ('public.sync_settle_items(text,jsonb,jsonb)'),
      ('public.sync_unsettle_payment(text,text,jsonb)'),
      ('public.sync_delete_mortgage_loan_part(text,text,jsonb)'),
      ('public.save_cv_document(uuid,uuid,bigint,jsonb)'),
      ('public.save_cv_theme(uuid,uuid,bigint,jsonb)'),
      ('public.delete_cv_document(uuid,uuid,bigint)'),
      ('public.delete_cv_theme(uuid,uuid,bigint)')
    ) functions(signature)
    where has_function_privilege('public', signature, 'execute')
       or has_function_privilege('anon', signature, 'execute')
       or not has_function_privilege('authenticated', signature, 'execute')
  ),
  'only authenticated can execute the revision-checked mutation RPCs; legacy mutation RPCs are retired'
);

select ok(
  not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public'
      and table_name = any(array[
        'tool_state', 'scenarios', 'salary_submissions', 'monthend_items',
        'monthend_payments', 'mortgage_loan_parts', 'mortgage_rate_periods',
        'mortgage_payments', 'mortgage_valuations', 'mortgage_contributions',
        'mortgage_banks', 'mortgages', 'house_items', 'attic_plans', 'cv_documents', 'cv_themes'
      ]::text[])
      and grantee in ('anon', 'authenticated')
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
  ),
  'client roles cannot bypass optimistic concurrency with direct table writes'
);

select ok(
  not exists (
    select 1
    from information_schema.table_privileges
    where table_schema = 'private'
      and grantee in ('PUBLIC', 'anon', 'authenticated')
  ),
  'private schema contains no client table grants'
);

select ok(
  not has_function_privilege('public', 'private.household_has_persisted_data(uuid)', 'execute')
  and not has_function_privilege('anon', 'private.household_has_persisted_data(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.household_has_persisted_data(uuid)', 'execute'),
  'the private persisted-data predicate is not client-executable'
);

select ok(
  not has_schema_privilege('anon', 'private', 'usage')
  and has_schema_privilege('authenticated', 'private', 'usage')
  and has_function_privilege('authenticated', 'private.current_household()', 'execute')
  and has_function_privilege('authenticated', 'private.invite_cap_ok(uuid)', 'execute')
  and has_function_privilege('authenticated', 'private.second_factor_ok()', 'execute')
  and not has_function_privilege('anon', 'private.second_factor_ok()', 'execute')
  and not has_function_privilege('public', 'private.second_factor_ok()', 'execute'),
  'private helper access matches policy evaluation requirements'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_reminder_settings'
      and cmd = 'SELECT' and qual ilike '%current_household%'
  )
  and exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_reminder_settings'
      and cmd = 'INSERT' and with_check ilike '%current_household%'
  )
  and exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_reminder_settings'
      and cmd = 'UPDATE' and qual ilike '%current_household%'
      and with_check ilike '%current_household%'
  )
  and not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_reminder_settings'
      and cmd in ('ALL', 'DELETE')
  )
  and not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public' and table_name = 'salary_reminder_settings'
      and (grantee in ('PUBLIC', 'anon')
           or (grantee = 'authenticated' and privilege_type not in ('SELECT', 'INSERT', 'UPDATE')))
  ),
  'salary_reminder_settings is household-scoped select/insert/update with no delete'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_submission_drafts'
      and cmd = 'SELECT' and qual ilike '%current_household%'
  )
  and not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_submission_drafts'
      and cmd <> 'SELECT'
  )
  and not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_reminder_tokens'
  )
  and not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public'
      and (
        (table_name = 'salary_submission_drafts'
          and (grantee in ('PUBLIC', 'anon')
               or (grantee = 'authenticated' and privilege_type <> 'SELECT')))
        or (table_name = 'salary_reminder_tokens'
          and grantee in ('PUBLIC', 'anon', 'authenticated'))
      )
  ),
  'salary drafts are client read-only and reminder tokens have no client access'
);

select ok(
  not has_function_privilege('public', 'private.finalize_salary_month(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'private.finalize_salary_month(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.finalize_salary_month(uuid,text)', 'execute')
  and not has_function_privilege('public', 'public.discard_salary_drafts(text)', 'execute')
  and not has_function_privilege('anon', 'public.discard_salary_drafts(text)', 'execute')
  and has_function_privilege('authenticated', 'public.discard_salary_drafts(text)', 'execute'),
  'finalize_salary_month is service-only; discard_salary_drafts is authenticated-only'
);

select ok(
  not has_function_privilege('public', 'public.finalize_salary_month(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.finalize_salary_month(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.finalize_salary_month(uuid,text)', 'execute')
  and has_function_privilege('service_role', 'public.finalize_salary_month(uuid,text)', 'execute'),
  'the public finalize_salary_month wrapper is executable by service_role only'
);

select ok(
  not has_function_privilege('public', 'public.save_salary_half(text,text,jsonb,text,timestamptz)', 'execute')
  and not has_function_privilege('anon', 'public.save_salary_half(text,text,jsonb,text,timestamptz)', 'execute')
  and has_function_privilege('authenticated', 'public.save_salary_half(text,text,jsonb,text,timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'private.salary_validated_items(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.caller_may_create_salary_half(uuid,text)', 'execute'),
  'save_salary_half is authenticated-only; its private helpers are not client-executable'
);

select ok(
  not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_emails'
  )
  and not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public' and table_name = 'salary_emails'
      and grantee in ('PUBLIC', 'anon', 'authenticated')
  )
  and (select c.relrowsecurity from pg_catalog.pg_class c
        where c.oid = 'public.salary_emails'::regclass)
  and not has_function_privilege('public', 'public.claim_salary_emails(integer)', 'execute')
  and not has_function_privilege('anon', 'public.claim_salary_emails(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_salary_emails(integer)', 'execute')
  and has_function_privilege('service_role', 'public.claim_salary_emails(integer)', 'execute')
  and not has_function_privilege('public', 'public.complete_salary_email(uuid,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.complete_salary_email(uuid,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.complete_salary_email(uuid,text,text)', 'execute')
  and has_function_privilege('service_role', 'public.complete_salary_email(uuid,text,text)', 'execute')
  and not has_function_privilege('public', 'public.request_salary_results_email(text)', 'execute')
  and not has_function_privilege('anon', 'public.request_salary_results_email(text)', 'execute')
  and has_function_privilege('authenticated', 'public.request_salary_results_email(text)', 'execute')
  and not has_function_privilege('public', 'public.salary_results_email_status()', 'execute')
  and not has_function_privilege('anon', 'public.salary_results_email_status()', 'execute')
  and has_function_privilege('authenticated', 'public.salary_results_email_status()', 'execute')
  and not has_function_privilege('authenticated', 'private.enqueue_salary_partner_email()', 'execute')
  and not has_function_privilege('anon', 'private.enqueue_salary_partner_email()', 'execute'),
  'salary_emails is service-role only (RLS on, no policies, no client grants); claim/complete are service-only; request/status are authenticated-only'
);

select ok(
  exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_transfer_confirmations'
      and cmd = 'SELECT' and qual ilike '%current_household%'
  )
  and not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_transfer_confirmations'
      and cmd <> 'SELECT'
  )
  and not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'salary_transfer_tokens'
  )
  and not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public'
      and (
        (table_name = 'salary_transfer_confirmations'
          and (grantee in ('PUBLIC', 'anon')
               or (grantee = 'authenticated' and privilege_type <> 'SELECT')))
        or (table_name = 'salary_transfer_tokens'
          and grantee in ('PUBLIC', 'anon', 'authenticated'))
      )
  )
  and not has_function_privilege('anon', 'public.confirm_salary_transfer(text,text,numeric)', 'execute')
  and has_function_privilege('authenticated', 'public.confirm_salary_transfer(text,text,numeric)', 'execute')
  and not has_function_privilege('anon', 'public.undo_salary_transfer_confirmation(text)', 'execute')
  and has_function_privilege('authenticated', 'public.undo_salary_transfer_confirmation(text)', 'execute')
  and not has_function_privilege('anon', 'public.request_salary_transfer_email(text)', 'execute')
  and has_function_privilege('authenticated', 'public.request_salary_transfer_email(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.confirm_salary_transfer_by_token(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.confirm_salary_transfer_by_token(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.confirm_salary_transfer_by_token(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.mint_salary_transfer_token(text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.mint_salary_transfer_token(text,text,text)', 'execute')
  and has_function_privilege('service_role', 'public.mint_salary_transfer_token(text,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.discard_salary_transfer_token(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.discard_salary_transfer_token(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.discard_salary_transfer_token(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.activate_salary_transfer_token(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.activate_salary_transfer_token(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.activate_salary_transfer_token(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.salary_transfer_token_context(text)', 'execute')
  and not has_function_privilege('anon', 'public.salary_transfer_token_context(text)', 'execute')
  and has_function_privilege('service_role', 'public.salary_transfer_token_context(text)', 'execute')
  and not has_function_privilege('authenticated', 'private.request_salary_transfer_confirmation(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.revoke_salary_transfer_tokens(text,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.salary_transfer_token_live(public.salary_transfer_tokens)', 'execute'),
  'salary transfer confirmations are client read-only, transfer tokens have no client access, and the transfer RPC grants are exact'
);

select ok(
  (select pg_catalog.array_agg(tablename || ':' || cmd) from pg_catalog.pg_policies
    where schemaname = 'public' and tablename in ('monthend_transfer_confirmations', 'monthend_transfer_tokens')
      and qual ilike '%current_household%') = array['monthend_transfer_confirmations:SELECT']
  and (select count(*) from pg_catalog.pg_policies
    where schemaname = 'public' and tablename in ('monthend_transfer_confirmations', 'monthend_transfer_tokens')) = 1
  and not exists (
    select 1 from information_schema.table_privileges
    where table_schema = 'public'
      and table_name in ('monthend_transfer_confirmations', 'monthend_transfer_tokens')
      and grantee in ('PUBLIC', 'anon', 'authenticated')
      and not (table_name = 'monthend_transfer_confirmations' and grantee = 'authenticated' and privilege_type = 'SELECT')
  )
  and not has_function_privilege('anon', 'public.confirm_monthend_transfer(text,text,numeric)', 'execute')
  and has_function_privilege('authenticated', 'public.confirm_monthend_transfer(text,text,numeric)', 'execute')
  and not has_function_privilege('anon', 'public.undo_monthend_transfer_confirmation(text)', 'execute')
  and has_function_privilege('authenticated', 'public.undo_monthend_transfer_confirmation(text)', 'execute')
  and not has_function_privilege('anon', 'public.request_monthend_transfer_email(text)', 'execute')
  and has_function_privilege('authenticated', 'public.request_monthend_transfer_email(text)', 'execute')
  and not has_function_privilege('anon', 'public.mint_monthend_transfer_token(text,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public.mint_monthend_transfer_token(text,text,text)', 'execute')
  and has_function_privilege('service_role', 'public.mint_monthend_transfer_token(text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.discard_monthend_transfer_token(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.discard_monthend_transfer_token(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.discard_monthend_transfer_token(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.activate_monthend_transfer_token(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.activate_monthend_transfer_token(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.activate_monthend_transfer_token(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.monthend_transfer_token_context(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.monthend_transfer_token_context(text)', 'execute')
  and has_function_privilege('service_role', 'public.monthend_transfer_token_context(text)', 'execute')
  and not has_function_privilege('anon', 'public.confirm_monthend_transfer_by_token(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.confirm_monthend_transfer_by_token(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.confirm_monthend_transfer_by_token(uuid)', 'execute')
  and not has_function_privilege('anon', 'private.monthend_has_transfer(public.monthend_payments)', 'execute')
  and not has_function_privilege('authenticated', 'private.monthend_has_transfer(public.monthend_payments)', 'execute')
  and not has_function_privilege('anon', 'private.revoke_monthend_transfer_tokens(text,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.revoke_monthend_transfer_tokens(text,uuid)', 'execute')
  and not has_function_privilege('anon', 'private.monthend_transfer_token_live(public.monthend_transfer_tokens)', 'execute')
  and not has_function_privilege('authenticated', 'private.monthend_transfer_token_live(public.monthend_transfer_tokens)', 'execute')
  and not has_function_privilege('anon', 'private.queue_monthend_transfer_email(uuid,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.queue_monthend_transfer_email(uuid,text,text)', 'execute')
  and not has_function_privilege('anon', 'private.request_monthend_transfer_confirmation(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.request_monthend_transfer_confirmation(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'private.monthend_transfer_details(public.monthend_payments,text,numeric)', 'execute')
  and not has_function_privilege('authenticated', 'private.monthend_transfer_details(public.monthend_payments,text,numeric)', 'execute'),
  'settlement transfer confirmations are client read-only, their tokens have no client access, and the RPC grants are exact'
);

select * from finish();

rollback;
