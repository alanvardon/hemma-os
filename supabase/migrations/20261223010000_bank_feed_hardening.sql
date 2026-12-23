-- Plan 170, stage 2 — tighter client rights, enforced retention and limits for
-- the bank feed (findings F3, F4, F5, F6).
--
-- Rollout order: 1. the web app, 2. this migration, 3. the bank-feed function.
-- Each part is released on its own, and every step in between works:
--   * Web app first, because the app it replaces reads bank_accounts with
--     select('*'), which Postgres refuses once any column is ungranted. The new
--     app names its columns, and they all exist before this migration too. A
--     browser tab still running the OLD app after this migration cannot list
--     the linked accounts until it is reloaded; nothing is lost.
--   * This migration before the function. The function deployed today ignores
--     the extra synced_recently column and answers the new refusal in
--     bank_feed_create_auth_state with its general 500 server_error.
--   * The function last: it turns that refusal into 429 rate_limited and skips
--     the bank call for an account with synced_recently.
--
-- F3  Clients can no longer DELETE from public.bank_accounts. A direct delete
--     removed the rows but left the consent alive at the bank and its session
--     unrevoked, with nothing left in the app to disconnect. Disconnecting goes
--     through public.bank_feed_disconnect (service_role) only.
-- F4  Clients read named columns instead of the whole row. Left out:
--     eb_account_uid, identification_hash (a hash of the account number, which
--     could be guessed back to the number) and session_id. A new column is
--     unreadable until it is granted here on purpose; bank_feed_test.sql holds
--     the literal lists.
-- F5  Undecided ('new') inbox rows are deleted 180 days after they were
--     fetched (owner decision 2026-12-06). Before this they were kept forever.
-- F6  At most five open link attempts per user, and a flag that lets the
--     function skip an account it fetched successfully less than 60 seconds ago.
--
-- Unchanged: the read and update policies, the column-level UPDATE on
-- display_name and fronted_by, and every service_role right. Scheduling the
-- purge is still a separate production step (see the function's README).

-- ---------------------------------------------------------------------------
-- F3 + F4: public.bank_accounts, client rights
-- ---------------------------------------------------------------------------
drop policy bank_accounts_owner_delete on public.bank_accounts;

-- The household read policy still decides WHICH rows are visible; the grant
-- decides which columns. The columns the policies test (household_id, user_id)
-- and the id returned by the client's update are in the list.
revoke select, delete on public.bank_accounts from authenticated;
grant select (
  id, user_id, household_id, display_name, masked_identifier, currency,
  fronted_by, synced_through, last_sync_at, last_sync_error,
  aspsp_name, aspsp_country, consent_valid_until, created_at, updated_at
) on public.bank_accounts to authenticated;

-- ---------------------------------------------------------------------------
-- F5: private.purge_bank_inbox — retention for the inbox, plus expired
-- connect-flow states:
--   * decided rows (imported, dismissed): 90 days after the decision (D2);
--   * undecided rows (new): 180 days after they were fetched.
-- Body from 20261203100000's text; the second delete is new.
-- ---------------------------------------------------------------------------
create or replace function private.purge_bank_inbox()
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  delete from public.bank_inbox
   where state in ('imported', 'dismissed')
     and decided_at < pg_catalog.now() - interval '90 days';

  delete from public.bank_inbox
   where state = 'new'
     and created_at < pg_catalog.now() - interval '180 days';

  delete from private.bank_auth_states
   where expires_at < pg_catalog.now();
end;
$$;

alter function private.purge_bank_inbox() owner to postgres;
revoke all on function private.purge_bank_inbox() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- F6: bank_feed_create_auth_state — refuse a sixth open link attempt.
-- Body from 20261203110000's text; the lock and the cap are new. P0001 is used
-- for this refusal only: the function maps it to 429 rate_limited.
-- ---------------------------------------------------------------------------
create or replace function public.bank_feed_create_auth_state(
  p_user_id uuid,
  p_state text,
  p_aspsp_name text,
  p_aspsp_country text,
  p_fronted_by text
)
returns timestamptz
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_household uuid := private.bank_household_of(p_user_id);
  v_expires timestamptz := pg_catalog.now() + interval '15 minutes';
begin
  if v_household is null then
    raise exception 'bank_feed: user has no household' using errcode = 'P0002';
  end if;
  -- 32 random bytes as hex, generated by the function.
  if p_state is null or p_state !~ '^[0-9a-f]{64}$' then
    raise exception 'bank_feed: malformed state' using errcode = '22023';
  end if;

  -- One call at a time per user: without this, parallel calls would all count
  -- the same rows and pass the cap together.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 17006));

  -- Opportunistic cleanup of this user's stale states.
  delete from private.bank_auth_states
   where user_id = p_user_id and expires_at < pg_catalog.now();

  if (select pg_catalog.count(*) from private.bank_auth_states
       where user_id = p_user_id and expires_at > pg_catalog.now()) >= 5 then
    raise exception 'bank_feed: too many open link attempts' using errcode = 'P0001';
  end if;

  insert into private.bank_auth_states(state, user_id, household_id, aspsp_name, aspsp_country, fronted_by, expires_at)
  values (p_state, p_user_id, v_household, p_aspsp_name, p_aspsp_country, p_fronted_by, v_expires);

  return v_expires;
end;
$$;

alter function public.bank_feed_create_auth_state(uuid, text, text, text, text) owner to postgres;
revoke all on function public.bank_feed_create_auth_state(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.bank_feed_create_auth_state(uuid, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- F6: bank_feed_syncable_accounts — one more column, last: synced_recently.
-- Body from 20261203110000's text. The return type changes, which CREATE OR
-- REPLACE cannot do, so drop and recreate with the same signature and grants.
--
-- synced_recently is true when the latest attempt succeeded less than 60
-- seconds ago. bank_feed_record_sync moves last_sync_at only on success and
-- sets last_sync_error on failure, so a retry after a failed fetch is never
-- held back. The row is still returned: the function decides what to do, and
-- an explicitly requested account is never mistaken for a missing one.
-- ---------------------------------------------------------------------------
drop function public.bank_feed_syncable_accounts(uuid, uuid);

create function public.bank_feed_syncable_accounts(p_user_id uuid, p_account_id uuid default null)
returns table (
  id uuid,
  eb_account_uid text,
  currency text,
  synced_through date,
  eb_session_id text,
  valid_until timestamptz,
  synced_recently boolean
)
language sql
stable
security definer
set search_path to ''
as $$
  select a.id, a.eb_account_uid, a.currency, a.synced_through, s.eb_session_id, s.valid_until,
         coalesce(a.last_sync_at > pg_catalog.now() - interval '60 seconds', false)
           and a.last_sync_error is null
    from public.bank_accounts a
    join private.bank_sessions s on s.id = a.session_id
   where a.user_id = p_user_id
     and s.user_id = p_user_id
     and a.household_id = private.bank_household_of(p_user_id)
     and s.revoked_at is null
     and (p_account_id is null or a.id = p_account_id)
   order by a.created_at, a.id;
$$;

alter function public.bank_feed_syncable_accounts(uuid, uuid) owner to postgres;
revoke all on function public.bank_feed_syncable_accounts(uuid, uuid) from public, anon, authenticated;
grant execute on function public.bank_feed_syncable_accounts(uuid, uuid) to service_role;
