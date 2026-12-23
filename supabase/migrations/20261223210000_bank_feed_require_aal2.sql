-- Plan 170, stage 4 — a second factor for the bank inbox (finding F1).
--
-- Why. Signing in takes one emailed code, so whoever gets into a user's email
-- could read that user's card purchases. A user who has set up an
-- authenticator app must now also have entered a code from it in the session
-- (the token's `aal` claim is 'aal2') before the inbox shows a single row.
--
-- Owner decisions (2026-12-06): bank data only, not the whole app, and only
-- for a user with a VERIFIED factor. A user without one notices no difference.
-- An enrolment that was started and never finished does not count.
--
-- The bank-feed function makes the same check before it does anything
-- (../functions/_shared/bank-feed-handler.ts). This policy covers the other
-- way in: reading and deciding inbox rows directly through the API. Entering a
-- code signs out the user's sessions that have not entered one, but the API
-- accepts their access tokens until they expire; this policy stops those too.
--
-- Rollout order. Nobody has a verified factor before step 4, so steps 1-3
-- change nothing for anybody:
--   1. TOTP on in the dashboard (Authentication > Multi-Factor).
--   2. This migration.
--   3. Deploy the bank-feed function.
--   4. Set up the authenticator app inside Hemma OS.
--
-- Undo. For one user: remove their factor in the dashboard; the inbox opens at
-- once. For everybody, in a new migration, in this order:
--   drop policy bank_inbox_second_factor on public.bank_inbox;
--   drop function private.second_factor_ok();
-- No data is changed in either direction.
--
-- Unchanged: the owner policies and the column grants on bank_inbox, everything
-- on bank_accounts (status only, no purchases), and service_role, which
-- bypasses row security and still stores what the function fetches.

-- ---------------------------------------------------------------------------
-- private.second_factor_ok — false only for a caller who has a verified factor
-- and whose session has not used it.
--
-- A function and not a plain policy expression, because `authenticated` may
-- not read auth.mfa_factors. That table has row security on and no policies;
-- the owner, postgres, sees its rows because it bypasses row security.
-- bank_feed_second_factor_test.sql checks that: an owner who saw no rows would
-- let everybody through.
--
-- A token without an `aal` claim counts as aal1.
-- ---------------------------------------------------------------------------
create function private.second_factor_ok()
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
         where f.user_id = auth.uid() and f.status = 'verified'
      );
$$;

alter function private.second_factor_ok() owner to postgres;
revoke all on function private.second_factor_ok() from public, anon, authenticated;
grant execute on function private.second_factor_ok() to authenticated;

-- ---------------------------------------------------------------------------
-- public.bank_inbox — RESTRICTIVE: it applies on top of the owner policies and
-- gives nobody any access by itself. The sub-select makes Postgres evaluate it
-- once per query instead of once per row.
-- ---------------------------------------------------------------------------
create policy bank_inbox_second_factor on public.bank_inbox
  as restrictive
  for all
  to authenticated
  using ((select private.second_factor_ok()))
  with check ((select private.second_factor_ok()));
