-- Plan 169, stage 3b — keep linked accounts across consent renewal.
--
-- Consent lasts at most 180 days. Renewing it is a new BankID login, which
-- gives a NEW Enable Banking session with NEW account uids. Without matching,
-- bank_feed_create_session would insert new bank_accounts rows and lose the
-- cursor (synced_through), fronted_by, the display name and — critically — the
-- inbox dedup history (unique(account_id, ext_id), dismissed rows), so the
-- first sync after renewal would re-offer ~90 days of already-decided rows.
--
-- Match key: Enable Banking's primary `identification_hash` (AccountResource /
-- SessionAccount), documented as stable across sessions for the same account.
-- It is an opaque hash, not an account number (D2 holds). Clients can read it
-- as part of the row (table-level SELECT) but still only update display_name
-- and fronted_by (column grants in 20261203100000 are unchanged).
--
-- Accounts WITHOUT a hash behave exactly as before: a new row on every link.
-- That fallback is not a double-charge path: re-offered rows go through the
-- Månadsavslut triage, where flagDuplicates pre-excludes rows that match
-- already-imported items.

alter table public.bank_accounts
  add column identification_hash text null
    check (identification_hash is null or char_length(identification_hash) between 1 and 256);

-- Per user AND household: an account the user linked in a household they have
-- since left keeps its row (and hash) there and must not block — or be
-- matched by — linking the same account in their current household.
create unique index bank_accounts_user_household_identification_hash_key
  on public.bank_accounts(user_id, household_id, identification_hash)
  where identification_hash is not null;

-- ---------------------------------------------------------------------------
-- bank_feed_create_session: the return type changes (integer → jsonb), which
-- CREATE OR REPLACE cannot do, so drop and recreate with the same signature.
-- Body starts from 20261203110000's text; additions are the renewal match and
-- the stale-session revoke.
--
-- p_accounts: JSON array of
--   {eb_account_uid, display_name, masked_identifier, currency, identification_hash?}
-- Returns {"linked_new": n, "renewed": n, "stale_eb_session_ids": [text]}:
--   renewed  accounts whose identification_hash matched one of the SAME
--            user's rows in their CURRENT household. That row is re-pointed
--            (session_id, eb_account_uid; last_sync_error cleared) and keeps
--            its id, synced_through, fronted_by, display_name, inbox rows and
--            masked_identifier (filled only if it was null).
--   linked_new  accounts inserted as new rows (no hash, or no match).
--   stale_eb_session_ids  EB ids of the user's previous sessions that lost
--            their last account in this call and were not yet revoked; they
--            are marked revoked_at = now() here and the Edge Function deletes
--            them at Enable Banking (best effort).
-- ---------------------------------------------------------------------------
drop function public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb);

create function public.bank_feed_create_session(
  p_user_id uuid,
  p_eb_session_id text,
  p_aspsp_name text,
  p_aspsp_country text,
  p_valid_until timestamptz,
  p_fronted_by text,
  p_accounts jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_household uuid := private.bank_household_of(p_user_id);
  v_session uuid;
  v_renewed integer := 0;
  v_new integer;
  v_old_sessions uuid[];
  v_stale text[];
begin
  if v_household is null then
    raise exception 'bank_feed: user has no household' using errcode = 'P0002';
  end if;
  if p_accounts is null or pg_catalog.jsonb_typeof(p_accounts) <> 'array'
     or pg_catalog.jsonb_array_length(p_accounts) = 0 then
    raise exception 'bank_feed: a session needs at least one account' using errcode = '22023';
  end if;

  insert into private.bank_sessions(user_id, household_id, eb_session_id, aspsp_name, aspsp_country, valid_until)
  values (p_user_id, v_household, p_eb_session_id, p_aspsp_name, p_aspsp_country, p_valid_until)
  returning id into v_session;

  -- The D5 currency CHECK is on the table, but a re-pointed row is never
  -- inserted, so enforce it for every incoming account up front.
  if exists (
    select 1 from pg_catalog.jsonb_to_recordset(p_accounts) as i(currency text)
     where i.currency is distinct from 'SEK'
  ) then
    raise exception 'bank_feed: only SEK accounts can be linked' using errcode = '23514';
  end if;

  -- Lock the rows to be re-pointed (a concurrent renewal of the same account
  -- then waits and re-reads), and remember their current sessions so the
  -- emptied ones can be revoked afterwards.
  select coalesce(pg_catalog.array_agg(distinct m.session_id), '{}') into v_old_sessions
    from (
      select a.session_id
        from public.bank_accounts a
        join pg_catalog.jsonb_to_recordset(p_accounts)
               as i(eb_account_uid text, display_name text, masked_identifier text, currency text, identification_hash text)
          on i.identification_hash = a.identification_hash
       where a.user_id = p_user_id
         and a.household_id = v_household
         and i.identification_hash is not null
         for update of a
    ) m;

  -- Renewal: re-point matched rows of the same user in the current household.
  update public.bank_accounts a
     set session_id = v_session,
         eb_account_uid = i.eb_account_uid,
         last_sync_error = null,
         masked_identifier = coalesce(a.masked_identifier, i.masked_identifier)
    from pg_catalog.jsonb_to_recordset(p_accounts)
      as i(eb_account_uid text, display_name text, masked_identifier text, currency text, identification_hash text)
   where i.identification_hash is not null
     and a.identification_hash = i.identification_hash
     and a.user_id = p_user_id
     and a.household_id = v_household;
  get diagnostics v_renewed = row_count;

  -- Everything else is a new row, as before (with its hash, if any).
  insert into public.bank_accounts(
    user_id, household_id, session_id, eb_account_uid, display_name, masked_identifier, currency, fronted_by,
    identification_hash
  )
  select p_user_id, v_household, v_session, i.eb_account_uid, i.display_name, i.masked_identifier, i.currency,
         p_fronted_by, i.identification_hash
    from pg_catalog.jsonb_to_recordset(p_accounts)
      as i(eb_account_uid text, display_name text, masked_identifier text, currency text, identification_hash text)
   where i.identification_hash is null
      or not exists (
        select 1 from public.bank_accounts a
         where a.session_id = v_session
           and a.user_id = p_user_id
           and a.identification_hash = i.identification_hash
      );
  get diagnostics v_new = row_count;

  -- Previous sessions left without accounts: revoke locally, report for the
  -- remote revoke (only those not already revoked).
  with emptied as (
    update private.bank_sessions s
       set revoked_at = pg_catalog.now()
     where s.id = any(v_old_sessions)
       and s.id <> v_session
       and s.user_id = p_user_id
       and s.revoked_at is null
       and not exists (select 1 from public.bank_accounts a where a.session_id = s.id)
    returning s.eb_session_id
  )
  select coalesce(pg_catalog.array_agg(eb_session_id order by eb_session_id), '{}') into v_stale from emptied;

  return pg_catalog.jsonb_build_object(
    'linked_new', v_new,
    'renewed', v_renewed,
    'stale_eb_session_ids', pg_catalog.to_jsonb(v_stale)
  );
end;
$$;

alter function public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb) owner to postgres;
revoke all on function public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.bank_feed_create_session(uuid, text, text, text, timestamptz, text, jsonb) to service_role;
