-- Plan 169, stage 4b — consent expiry and one-click renewal in the client.
--
-- private.bank_sessions is service-role only (its eb_session_id is a bearer-
-- like credential), so the client cannot see when a consent expires or which
-- bank to renew with. Denormalise three NON-secret session fields onto
-- public.bank_accounts:
--   aspsp_name           bank name as Enable Banking lists it (for "Förnya")
--   aspsp_country        'SE' | 'NO' (the Edge Function accepts nothing else)
--   consent_valid_until  the linking session's valid_until
-- eb_session_id is never copied.
--
-- Write path: only public.bank_feed_create_session (service_role) sets them,
-- for both new and renewed rows. The client column grants from 20261203100000
-- are deliberately unchanged: authenticated may still UPDATE only
-- display_name and fronted_by, and reads the new columns through the existing
-- table-level SELECT (household-readable, like the rest of the row's status).
--
-- Columns stay nullable: a NULL means "unknown", and the client then falls
-- back to the manual pick-a-bank renewal flow.

alter table public.bank_accounts
  add column aspsp_name text null
    check (aspsp_name is null or char_length(aspsp_name) between 1 and 200),
  add column aspsp_country text null
    check (aspsp_country is null or aspsp_country in ('SE', 'NO')),
  add column consent_valid_until timestamptz null;

-- Backfill existing rows from their linking session. A session country outside
-- SE/NO cannot come from the Edge Function; leave it NULL rather than fail.
update public.bank_accounts a
   set aspsp_name = case when char_length(s.aspsp_name) between 1 and 200 then s.aspsp_name end,
       aspsp_country = case when s.aspsp_country in ('SE', 'NO') then s.aspsp_country end,
       consent_valid_until = s.valid_until
  from private.bank_sessions s
 where s.id = a.session_id;

-- The client grants are unchanged; re-assert them so this migration's intent
-- is explicit (column-level UPDATE only on the two user-editable columns).
revoke all on public.bank_accounts from public, anon, authenticated;
grant select, delete on public.bank_accounts to authenticated;
grant update (display_name, fronted_by) on public.bank_accounts to authenticated;
grant select, insert, update, delete on public.bank_accounts to service_role;

-- ---------------------------------------------------------------------------
-- bank_feed_create_session: same signature and return type as
-- 20261203120000 (so CREATE OR REPLACE), body copied from that migration's
-- text. The only change: inserted AND renewed rows get the new session's
-- aspsp_name, aspsp_country and valid_until.
-- ---------------------------------------------------------------------------
create or replace function public.bank_feed_create_session(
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

  -- Renewal: re-point matched rows of the same user in the current household,
  -- and carry the new session's bank and consent expiry.
  update public.bank_accounts a
     set session_id = v_session,
         eb_account_uid = i.eb_account_uid,
         last_sync_error = null,
         masked_identifier = coalesce(a.masked_identifier, i.masked_identifier),
         aspsp_name = p_aspsp_name,
         aspsp_country = p_aspsp_country,
         consent_valid_until = p_valid_until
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
    identification_hash, aspsp_name, aspsp_country, consent_valid_until
  )
  select p_user_id, v_household, v_session, i.eb_account_uid, i.display_name, i.masked_identifier, i.currency,
         p_fronted_by, i.identification_hash, p_aspsp_name, p_aspsp_country, p_valid_until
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
