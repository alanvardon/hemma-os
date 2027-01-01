-- The one who pays confirms the transfer of a settlement in Månadsavslut: the same as
-- plan 172 does for Löner (20261210194127_salary_transfer_confirmation.sql), for
-- public.monthend_payments.
--
-- A settlement with something to transfer (amount > 0) gets a confirmation REQUEST, and
-- its payer (from_person) gets one 'monthend_transfer' email with a no-login link. They
-- confirm through an explicit POST on that page, or in Månadsavslut. Only the payer may
-- confirm or undo, by the rule of private.caller_may_create_salary_half: the caller's
-- login email is the slot's assigned_email, or the slot is unassigned. The a/b of
-- Månadsavslut are the household's slots a/b (20260719100000_household_person_identity.sql).
--
-- What is the same as for Löner:
--   * Confirmation is display state. No financial figure reads it.
--   * It is written ONLY by the security-definer functions below; sync_apply_rows never
--     learns these tables, so backups and the outbox are untouched.
--   * It is a SNAPSHOT (confirmed_from, confirmed_amount, exact numeric). It counts only
--     while the settlement's payer and amount equal it. Every write checks the figure the
--     person SAW, under a lock on the settlement.
--   * Tokens are stored as sha256 only, live for 60 days, and can confirm nothing but the
--     figure they were minted for.
--
-- What differs:
--   * The threshold is > 0 and not >= 0.5: a settlement is exact to the öre, and the page
--     shows a transfer for any amount above zero.
--   * Opening a settlement again deletes it, and with it (on delete cascade) its
--     confirmation and its links. Its queued email is then skipped by the sender.
--   * Only public.sync_settle_items asks. Restored backups and settlements from before this
--     migration get no request and no email; the payer can still confirm them in the app.
--
-- The email uses the existing queue (salary_emails, claimed by salary-email-send every 5
-- minutes) with a kind of its own: submission_id holds the settlement's id and month the
-- month it was queued in. salary_reminder_settings.email_results = false stops the
-- automatic one, as it does for Löner; a reminder somebody asks for is always sent.
--
-- Ownership: both tables are HOUSEHOLD-owned.
-- No cron, HTTP or extension wiring here: safe on `supabase db reset` and in CI.

-- ── confirmations: one row per settlement asked about or confirmed ────────────

create table public.monthend_transfer_confirmations (
  payment_id           text not null primary key
                         references public.monthend_payments(id) on delete cascade,
  household_id         uuid not null references public.households(id) on delete cascade,
  -- Set when it was settled; null when a payer confirms an older settlement in the app.
  requested_at         timestamptz,
  confirmed_at         timestamptz,
  confirmed_from       text check (confirmed_from in ('a', 'b')),
  confirmed_amount     numeric check (confirmed_amount > 0),
  confirmed_via        text check (confirmed_via in ('email', 'app')),
  -- auth.uid() on the app path; null on the email path. No foreign key: deleting an
  -- account must not touch this row.
  confirmed_by_user_id uuid,
  updated_at           timestamptz not null default now(),
  check (requested_at is not null or confirmed_at is not null),
  constraint monthend_transfer_confirmations_snapshot_check check (
    (confirmed_at is null) = (confirmed_from is null)
    and (confirmed_at is null) = (confirmed_amount is null)
    and (confirmed_at is null) = (confirmed_via is null)
  ),
  constraint monthend_transfer_confirmations_actor_check check (
    confirmed_by_user_id is null or confirmed_via = 'app'
  )
);

create index monthend_transfer_confirmations_household
  on public.monthend_transfer_confirmations (household_id);

alter table public.monthend_transfer_confirmations enable row level security;

create trigger set_updated_at before update on public.monthend_transfer_confirmations
  for each row execute function extensions.moddatetime('updated_at');

create policy hh_select on public.monthend_transfer_confirmations for select to authenticated
  using (household_id = (select private.current_household()));

-- Read-only for members; every write goes through the functions below.
revoke all on table public.monthend_transfer_confirmations from public, anon, authenticated;
grant select on table public.monthend_transfer_confirmations to authenticated;
grant all on table public.monthend_transfer_confirmations to service_role;

-- ── tokens: service role only ─────────────────────────────────────────────────

create table public.monthend_transfer_tokens (
  id              uuid not null primary key default gen_random_uuid(),
  household_id    uuid not null references public.households(id) on delete cascade,
  payment_id      text not null references public.monthend_payments(id) on delete cascade,
  -- The figure shown in the email: who pays, and how much.
  minted_from     text not null check (minted_from in ('a', 'b')),
  minted_amount   numeric not null check (minted_amount > 0),
  -- encode(sha256(token), 'hex'). The raw token is never stored.
  token_hash      text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  recipient_email text not null check (recipient_email <> ''),
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  created_at      timestamptz not null default now()
);

create index monthend_transfer_tokens_payment on public.monthend_transfer_tokens (payment_id);
create index monthend_transfer_tokens_household on public.monthend_transfer_tokens (household_id);

alter table public.monthend_transfer_tokens enable row level security;
-- Deliberately NO policies.

revoke all on table public.monthend_transfer_tokens from public, anon, authenticated;
grant all on table public.monthend_transfer_tokens to service_role;

-- ── salary_emails: the 'monthend_transfer' kind ───────────────────────────────

alter table public.salary_emails drop constraint salary_emails_kind_check;
alter table public.salary_emails drop constraint salary_emails_shape_check;

alter table public.salary_emails add constraint salary_emails_kind_check
  check (kind in ('partner_submitted', 'month_results', 'transfer_confirm', 'monthend_transfer'));
alter table public.salary_emails add constraint salary_emails_shape_check check (
  (kind = 'partner_submitted' and submitter_slot is not null and submission_id is null and "trigger" = 'auto')
  or (kind in ('month_results', 'transfer_confirm', 'monthend_transfer')
      and submitter_slot is null and submission_id is not null)
);

-- At most one UNSENT email per settlement in the queue.
create unique index salary_emails_monthend_transfer_one_unsent
  on public.salary_emails (household_id, submission_id)
  where kind = 'monthend_transfer' and sent_at is null and skipped_reason is null and attempts < 5;

-- ── shared helpers ────────────────────────────────────────────────────────────

-- Somebody pays somebody something. Rows in this table are written by clients, so the
-- two people are checked and not assumed.
create function private.monthend_has_transfer(p_payment public.monthend_payments)
    returns boolean
    language sql
    immutable
    set search_path to ''
    as $$
  select coalesce(
    p_payment.from_person in ('a', 'b') and p_payment.to_person in ('a', 'b')
    and p_payment.from_person <> p_payment.to_person
    and p_payment.amount > 0 and p_payment.amount <> 'NaN'::numeric, false);
$$;

-- p_keep: a token to leave live, or null.
create function private.revoke_monthend_transfer_tokens(p_payment_id text, p_keep uuid)
    returns void
    language sql
    security definer
    set search_path to ''
    as $$
  update public.monthend_transfer_tokens
     set revoked_at = pg_catalog.now()
   where payment_id = p_payment_id and revoked_at is null
     and (p_keep is null or id <> p_keep);
$$;

-- Not revoked, not expired, and its person is still the slot's and still a member.
create function private.monthend_transfer_token_live(p_token public.monthend_transfer_tokens)
    returns boolean
    language sql
    security definer
    stable
    set search_path to ''
    as $$
  select p_token.id is not null
     and p_token.revoked_at is null
     and p_token.expires_at > pg_catalog.now()
     and exists (
       select 1 from public.household_people hp
        where hp.household_id = p_token.household_id and hp.slot = p_token.minted_from
          and hp.assigned_email = pg_catalog.lower(p_token.recipient_email))
     and exists (
       select 1 from public.household_members m
         join auth.users u on u.id = m.user_id
        where m.household_id = p_token.household_id
          and pg_catalog.lower(u.email) = pg_catalog.lower(p_token.recipient_email));
$$;

-- False when one for this settlement already waits in the queue.
create function private.queue_monthend_transfer_email(
  p_household uuid, p_payment_id text, p_trigger text)
    returns boolean
    language plpgsql
    security definer
    set search_path to ''
    as $$
begin
  insert into public.salary_emails (household_id, month, kind, submission_id, "trigger", actor_user_id)
  values (p_household,
          pg_catalog.to_char(pg_catalog.timezone('Europe/Stockholm', pg_catalog.now()), 'YYYY-MM'),
          'monthend_transfer', p_payment_id, p_trigger, (select auth.uid()))
  on conflict (household_id, submission_id)
    where kind = 'monthend_transfer' and sent_at is null and skipped_reason is null and attempts < 5
    do nothing;
  return found;
end;
$$;

-- Called by sync_settle_items for the settlement it has just saved. Does nothing when
-- there is nothing to transfer.
create function private.request_monthend_transfer_confirmation(p_household uuid, p_payment_id text)
    returns void
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  pay public.monthend_payments%rowtype;
begin
  select * into pay from public.monthend_payments p
   where p.id = p_payment_id and p.household_id = p_household;
  if not found or not private.monthend_has_transfer(pay) then
    return;
  end if;
  insert into public.monthend_transfer_confirmations (payment_id, household_id, requested_at)
  values (p_payment_id, p_household, pg_catalog.now())
  on conflict (payment_id) do nothing;
  perform private.queue_monthend_transfer_email(p_household, p_payment_id, 'auto');
end;
$$;

-- What the email and its page show. The label is what the settlement was called.
create function private.monthend_transfer_details(
  p_payment public.monthend_payments, p_from text, p_amount numeric)
    returns jsonb
    language sql
    security definer
    stable
    set search_path to ''
    as $$
  select pg_catalog.jsonb_build_object(
    'household_id', p_payment.household_id,
    'payment_id', p_payment.id,
    'label', p_payment.period_label,
    'payer_slot', p_from,
    'payer_name', private.household_person_display_name(p_payment.household_id, p_from),
    'payee_name', private.household_person_display_name(p_payment.household_id,
                    case p_from when 'a' then 'b' else 'a' end),
    'amount', p_amount,
    'currency', coalesce((select nullif(ts.data ->> 'currency', '') from public.tool_state ts
                           where ts.household_id = p_payment.household_id
                             and ts.tool = 'manadsavslut-settings'), 'SEK'));
$$;

alter function private.monthend_has_transfer(public.monthend_payments) owner to postgres;
alter function private.revoke_monthend_transfer_tokens(text, uuid) owner to postgres;
alter function private.monthend_transfer_token_live(public.monthend_transfer_tokens) owner to postgres;
alter function private.queue_monthend_transfer_email(uuid, text, text) owner to postgres;
alter function private.request_monthend_transfer_confirmation(uuid, text) owner to postgres;
alter function private.monthend_transfer_details(public.monthend_payments, text, numeric) owner to postgres;
revoke all on function private.monthend_has_transfer(public.monthend_payments) from public, anon, authenticated;
revoke all on function private.revoke_monthend_transfer_tokens(text, uuid) from public, anon, authenticated;
revoke all on function private.monthend_transfer_token_live(public.monthend_transfer_tokens) from public, anon, authenticated;
revoke all on function private.queue_monthend_transfer_email(uuid, text, text) from public, anon, authenticated;
revoke all on function private.request_monthend_transfer_confirmation(uuid, text) from public, anon, authenticated;
revoke all on function private.monthend_transfer_details(public.monthend_payments, text, numeric) from public, anon, authenticated;

-- ── settle: redefined to ask for the confirmation ─────────────────────────────
-- Copied VERBATIM from 20260714110000_optimistic_concurrency.sql (no later migration
-- redefines it). The ONLY change is the call to
-- private.request_monthend_transfer_confirmation before the response is built.

create or replace function public.sync_settle_items(
  p_operation_id text,
  p_payment jsonb,
  p_expected_revisions jsonb
) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  hid uuid := (select private.current_household());
  actor uuid := (select auth.uid());
  request_hash text;
  prior jsonb;
  response jsonb;
  payment_id text;
  item_ids text[];
  item_id text;
  key text;
  expected_keys text[];
  current_revisions jsonb := '{}'::jsonb;
  revisions jsonb := '{}'::jsonb;
  current_revision bigint;
  new_revision bigint;
  conflict boolean := false;
begin
  if actor is null then raise exception using errcode = '42501', message = 'authentication required'; end if;
  if hid is null then raise exception using errcode = '42501', message = 'no household'; end if;
  if p_payment is null or pg_catalog.jsonb_typeof(p_payment) <> 'object'
     or pg_catalog.jsonb_typeof(p_payment->'id') <> 'string'
     or length(p_payment->>'id') not between 1 and 512
     or pg_catalog.jsonb_typeof(p_payment->'item_ids') <> 'array'
     or pg_catalog.jsonb_array_length(p_payment->'item_ids') not between 1 and 1000
     or exists (
       select 1 from pg_catalog.jsonb_array_elements(p_payment->'item_ids') item
       where pg_catalog.jsonb_typeof(item) <> 'string'
     )
     or pg_catalog.octet_length(p_payment::text) > 1048576
     or exists (
       select 1 from pg_catalog.jsonb_object_keys(p_payment) supplied
       where not (supplied = any(array[
         'id','created_at','item_ids','from_person','to_person','amount','period_label','note'
       ]::text[]))
     ) then
    raise exception using errcode = '22023', message = 'invalid settlement payload';
  end if;
  payment_id := p_payment->>'id';
  select pg_catalog.array_agg(value order by value) into item_ids
    from pg_catalog.jsonb_array_elements_text(p_payment->'item_ids') value;
  if exists (select 1 from pg_catalog.unnest(item_ids) id
       where id = '' or length(id) > 512 or id ~ '[[:cntrl:]]')
     or (select count(distinct id) from pg_catalog.unnest(item_ids) id) <> cardinality(item_ids) then
    raise exception using errcode = '22023', message = 'invalid settlement item ids';
  end if;
  expected_keys := array['monthend_payments:' || payment_id]
    || (select pg_catalog.array_agg('monthend_items:' || id order by id)
        from pg_catalog.unnest(item_ids) id);
  perform private.sync_validate_expected_revisions(p_expected_revisions, expected_keys);
  if pg_catalog.jsonb_typeof(p_expected_revisions->('monthend_payments:' || payment_id)) <> 'null' then
    raise exception using errcode = '22023', message = 'settlement payment must be new';
  end if;
  request_hash := private.sync_request_hash(pg_catalog.jsonb_build_object(
    'rpc', 'sync_settle_items', 'payment', p_payment, 'expected', p_expected_revisions
  ));
  prior := private.sync_receipt(hid, actor, p_operation_id, request_hash);
  if prior is not null then return prior; end if;

  perform private.lock_sync_entity('00000000-0000-0000-0000-000000000000', 'monthend_payments', payment_id);
  perform private.lock_sync_entity(hid, 'monthend_payments', payment_id);
  for item_id in select id from pg_catalog.unnest(item_ids) id order by id loop
    perform private.lock_sync_entity('00000000-0000-0000-0000-000000000000', 'monthend_items', item_id);
    perform private.lock_sync_entity(hid, 'monthend_items', item_id);
  end loop;

  current_revision := private.sync_current_row_revision(hid, 'monthend_payments', payment_id);
  current_revisions := current_revisions || pg_catalog.jsonb_build_object(
    'monthend_payments:' || payment_id, current_revision
  );
  if current_revision is not null or private.sync_any_row_exists('monthend_payments', payment_id)
     or private.sync_tombstone_exists(hid, 'monthend_payments', payment_id) then
    conflict := true;
  end if;
  for item_id in select id from pg_catalog.unnest(item_ids) id order by id loop
    key := 'monthend_items:' || item_id;
    current_revision := private.sync_current_row_revision(hid, 'monthend_items', item_id);
    current_revisions := current_revisions || pg_catalog.jsonb_build_object(key, current_revision);
    if current_revision is null or (
      case when pg_catalog.jsonb_typeof(p_expected_revisions->key) = 'null' then null
           else (p_expected_revisions->>key)::bigint end
    ) is distinct from current_revision then conflict := true; end if;
  end loop;
  if conflict then
    return pg_catalog.jsonb_build_object('status', 'conflict', 'revisions', current_revisions);
  end if;

  insert into public.monthend_payments(
    id, household_id, created_at, item_ids, from_person, to_person,
    amount, period_label, note
  ) values (
    payment_id, hid,
    coalesce((p_payment->>'created_at')::timestamptz, pg_catalog.clock_timestamp()),
    p_payment->'item_ids', p_payment->>'from_person', p_payment->>'to_person',
    coalesce((p_payment->>'amount')::numeric, 0),
    coalesce(p_payment->>'period_label', ''), coalesce(p_payment->>'note', '')
  ) returning revision into new_revision;
  revisions := revisions || pg_catalog.jsonb_build_object(
    'monthend_payments:' || payment_id, new_revision
  );
  for item_id in select id from pg_catalog.unnest(item_ids) id order by id loop
    update public.monthend_items set paid = true, payment_id = p_payment->>'id'
      where household_id = hid and id = item_id
      returning revision into new_revision;
    revisions := revisions || pg_catalog.jsonb_build_object('monthend_items:' || item_id, new_revision);
  end loop;
  perform private.request_monthend_transfer_confirmation(hid, p_payment->>'id');
  response := pg_catalog.jsonb_build_object('status', 'applied', 'revisions', revisions);
  perform private.store_sync_receipt(hid, actor, p_operation_id, request_hash, response);
  return response;
end;
$$;
alter function public.sync_settle_items(text,jsonb,jsonb) owner to postgres;
revoke all on function public.sync_settle_items(text,jsonb,jsonb) from public, anon;
grant execute on function public.sync_settle_items(text,jsonb,jsonb) to authenticated;

-- ── in-app confirm (authenticated, payer only) ────────────────────────────────
-- Errors, in check order:
--   42501  not in a household
--   P0002  no such settlement in the caller's household (not saved yet, or opened again)
--   22023  nothing to transfer
--   42501  the caller is not the payer
--   40001  payer or amount differ from what the caller saw; nothing is written
-- Returns {"status": 'confirmed' | 'already_confirmed', "confirmed_at": t}.

create function public.confirm_monthend_transfer(
  p_payment_id text, p_expected_from text, p_expected_amount numeric)
    returns jsonb
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  hid uuid := (select private.current_household());
  uid uuid := (select auth.uid());
  pay public.monthend_payments%rowtype;
  conf public.monthend_transfer_confirmations%rowtype;
  stamped timestamptz;
begin
  if uid is null or hid is null then
    raise exception using errcode = '42501', message = 'not in a household';
  end if;
  select * into pay from public.monthend_payments p
   where p.id = p_payment_id and p.household_id = hid
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'no settlement';
  end if;
  if not private.monthend_has_transfer(pay) then
    raise exception using errcode = '22023', message = 'no transfer to confirm';
  end if;
  if not private.caller_may_create_salary_half(hid, pay.from_person) then
    raise exception using errcode = '42501', message = 'not the payer';
  end if;
  if p_expected_from is distinct from pay.from_person
     or p_expected_amount is distinct from pay.amount then
    raise exception using errcode = '40001', message = 'settlement transfer changed';
  end if;

  select * into conf from public.monthend_transfer_confirmations c where c.payment_id = p_payment_id;
  if found and conf.confirmed_at is not null
     and conf.confirmed_from = pay.from_person and conf.confirmed_amount = pay.amount then
    return pg_catalog.jsonb_build_object('status', 'already_confirmed', 'confirmed_at', conf.confirmed_at);
  end if;

  insert into public.monthend_transfer_confirmations as c (
    payment_id, household_id, confirmed_at, confirmed_from, confirmed_amount,
    confirmed_via, confirmed_by_user_id
  ) values (p_payment_id, hid, pg_catalog.now(), pay.from_person, pay.amount, 'app', uid)
  on conflict (payment_id) do update
    set confirmed_at = excluded.confirmed_at,
        confirmed_from = excluded.confirmed_from,
        confirmed_amount = excluded.confirmed_amount,
        confirmed_via = excluded.confirmed_via,
        confirmed_by_user_id = excluded.confirmed_by_user_id
  returning c.confirmed_at into stamped;

  perform private.revoke_monthend_transfer_tokens(p_payment_id, null);
  return pg_catalog.jsonb_build_object('status', 'confirmed', 'confirmed_at', stamped);
end;
$$;

-- ── in-app undo (authenticated, payer only) ───────────────────────────────────
-- Clears the snapshot and keeps the request, so it waits again. One that was never asked
-- for is deleted. Returns 'undone' or 'not_confirmed'. Errors as for confirm.

create function public.undo_monthend_transfer_confirmation(p_payment_id text)
    returns text
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  hid uuid := (select private.current_household());
  pay public.monthend_payments%rowtype;
  conf public.monthend_transfer_confirmations%rowtype;
begin
  if (select auth.uid()) is null or hid is null then
    raise exception using errcode = '42501', message = 'not in a household';
  end if;
  select * into pay from public.monthend_payments p
   where p.id = p_payment_id and p.household_id = hid
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'no settlement';
  end if;
  if pay.from_person is null or not private.caller_may_create_salary_half(hid, pay.from_person) then
    raise exception using errcode = '42501', message = 'not the payer';
  end if;

  select * into conf from public.monthend_transfer_confirmations c where c.payment_id = p_payment_id;
  if not found or conf.confirmed_at is null then
    return 'not_confirmed';
  end if;
  if conf.requested_at is null then
    delete from public.monthend_transfer_confirmations where payment_id = p_payment_id;
  else
    update public.monthend_transfer_confirmations
       set confirmed_at = null, confirmed_from = null, confirmed_amount = null,
           confirmed_via = null, confirmed_by_user_id = null
     where payment_id = p_payment_id;
  end if;
  perform private.revoke_monthend_transfer_tokens(p_payment_id, null);
  return 'undone';
end;
$$;

-- ── a reminder (authenticated) ────────────────────────────────────────────────
-- Any member may ask; the email only ever goes to the payer.
-- Returns 'queued' or 'already_queued'.

create function public.request_monthend_transfer_email(p_payment_id text)
    returns text
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  hid uuid := (select private.current_household());
  pay public.monthend_payments%rowtype;
begin
  if (select auth.uid()) is null or hid is null then
    raise exception using errcode = '42501', message = 'not in a household';
  end if;
  select * into pay from public.monthend_payments p where p.id = p_payment_id and p.household_id = hid;
  if not found then
    raise exception using errcode = 'P0002', message = 'no settlement';
  end if;
  if not private.monthend_has_transfer(pay) then
    raise exception using errcode = '22023', message = 'no transfer to confirm';
  end if;
  return case when private.queue_monthend_transfer_email(hid, p_payment_id, 'manual')
              then 'queued' else 'already_queued' end;
end;
$$;

-- ── sender: mint, discard, activate (service role only) ───────────────────────
-- As for Löner: mint first and build the email from what is RETURNED; activate after the
-- email went out (which retires the older links), or discard if it did not.
-- Mint errors: 22023 bad hash / nothing to transfer; P0002 no such settlement;
--              42501 the recipient is not the payer, or not a member.

create function public.mint_monthend_transfer_token(
  p_payment_id text, p_token_hash text, p_recipient_email text)
    returns jsonb
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  recipient text := pg_catalog.lower(pg_catalog.btrim(p_recipient_email));
  pay public.monthend_payments%rowtype;
  tok public.monthend_transfer_tokens%rowtype;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'invalid token hash';
  end if;
  select * into pay from public.monthend_payments p where p.id = p_payment_id for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'no settlement';
  end if;
  if not private.monthend_has_transfer(pay) then
    raise exception using errcode = '22023', message = 'no transfer to confirm';
  end if;
  insert into public.monthend_transfer_tokens (
    household_id, payment_id, minted_from, minted_amount, token_hash, recipient_email, expires_at
  ) values (
    pay.household_id, pay.id, pay.from_person, pay.amount, p_token_hash,
    coalesce(nullif(recipient, ''), '-'), pg_catalog.now() + interval '60 days'
  )
  returning * into tok;
  -- Raising takes the insert back.
  if not private.monthend_transfer_token_live(tok) then
    raise exception using errcode = '42501', message = 'recipient is not the payer';
  end if;
  return private.monthend_transfer_details(pay, tok.minted_from, tok.minted_amount)
    || pg_catalog.jsonb_build_object('token_id', tok.id);
end;
$$;

create function public.discard_monthend_transfer_token(p_token_id uuid)
    returns void
    language sql
    security definer
    set search_path to ''
    as $$
  delete from public.monthend_transfer_tokens where id = p_token_id;
$$;

create function public.activate_monthend_transfer_token(p_token_id uuid)
    returns void
    language sql
    security definer
    set search_path to ''
    as $$
  select private.revoke_monthend_transfer_tokens(t.payment_id, t.id)
    from public.monthend_transfer_tokens t where t.id = p_token_id;
$$;

-- ── endpoint: what a link is about (service role only) ────────────────────────
-- READ-ONLY. NULL for every link that can't be used, so that the endpoint answers all of
-- them alike. Otherwise the details (amount: the MINTED one), token_id, status
-- ('awaiting' | 'confirmed' | 'changed') and confirmed_at.

create function public.monthend_transfer_token_context(p_token_hash text)
    returns jsonb
    language plpgsql
    stable
    security definer
    set search_path to ''
    as $$
declare
  tok public.monthend_transfer_tokens%rowtype;
  pay public.monthend_payments%rowtype;
  conf public.monthend_transfer_confirmations%rowtype;
  status text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into tok from public.monthend_transfer_tokens t where t.token_hash = p_token_hash;
  if not found or not private.monthend_transfer_token_live(tok) then
    return null;
  end if;
  select * into pay from public.monthend_payments p
   where p.id = tok.payment_id and p.household_id = tok.household_id;
  if not found then
    return null;
  end if;
  select * into conf from public.monthend_transfer_confirmations c where c.payment_id = tok.payment_id;

  if pay.from_person is distinct from tok.minted_from or pay.amount is distinct from tok.minted_amount then
    status := 'changed';
  elsif conf.confirmed_at is not null
     and conf.confirmed_from = tok.minted_from and conf.confirmed_amount = tok.minted_amount then
    status := 'confirmed';
  else
    status := 'awaiting';
  end if;
  return private.monthend_transfer_details(pay, tok.minted_from, tok.minted_amount)
    || pg_catalog.jsonb_build_object(
      'token_id', tok.id,
      'status', status,
      'confirmed_at', case when status = 'confirmed' then conf.confirmed_at end);
end;
$$;

-- ── endpoint: confirm through a link (service role only) ──────────────────────
-- P0002 when the link can't be used (any more). Otherwise
-- {"status": 'confirmed' | 'already_confirmed' | 'changed', "confirmed_at": t | null}.
-- The link stays live, so a second press answers 'already_confirmed'.

create function public.confirm_monthend_transfer_by_token(p_token_id uuid)
    returns jsonb
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  tok public.monthend_transfer_tokens%rowtype;
  pay public.monthend_payments%rowtype;
  conf public.monthend_transfer_confirmations%rowtype;
  stamped timestamptz;
begin
  -- The settlement is locked first, as everywhere else; then the token is read.
  select p.* into pay from public.monthend_payments p
   where p.id = (select t.payment_id from public.monthend_transfer_tokens t where t.id = p_token_id)
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'invalid transfer token';
  end if;
  select * into tok from public.monthend_transfer_tokens t where t.id = p_token_id for update;
  if not found or tok.household_id <> pay.household_id
     or not private.monthend_transfer_token_live(tok) then
    raise exception using errcode = 'P0002', message = 'invalid transfer token';
  end if;
  if pay.from_person is distinct from tok.minted_from or pay.amount is distinct from tok.minted_amount then
    return pg_catalog.jsonb_build_object('status', 'changed', 'confirmed_at', null);
  end if;

  select * into conf from public.monthend_transfer_confirmations c where c.payment_id = tok.payment_id;
  if found and conf.confirmed_at is not null
     and conf.confirmed_from = tok.minted_from and conf.confirmed_amount = tok.minted_amount then
    return pg_catalog.jsonb_build_object('status', 'already_confirmed', 'confirmed_at', conf.confirmed_at);
  end if;

  insert into public.monthend_transfer_confirmations as c (
    payment_id, household_id, confirmed_at, confirmed_from, confirmed_amount, confirmed_via
  ) values (tok.payment_id, tok.household_id, pg_catalog.now(), tok.minted_from, tok.minted_amount, 'email')
  on conflict (payment_id) do update
    set confirmed_at = excluded.confirmed_at,
        confirmed_from = excluded.confirmed_from,
        confirmed_amount = excluded.confirmed_amount,
        confirmed_via = excluded.confirmed_via,
        confirmed_by_user_id = null
  returning c.confirmed_at into stamped;

  perform private.revoke_monthend_transfer_tokens(tok.payment_id, tok.id);
  return pg_catalog.jsonb_build_object('status', 'confirmed', 'confirmed_at', stamped);
end;
$$;

-- ── who may run what ──────────────────────────────────────────────────────────

alter function public.confirm_monthend_transfer(text, text, numeric) owner to postgres;
alter function public.undo_monthend_transfer_confirmation(text) owner to postgres;
alter function public.request_monthend_transfer_email(text) owner to postgres;
revoke all on function public.confirm_monthend_transfer(text, text, numeric) from public, anon;
revoke all on function public.undo_monthend_transfer_confirmation(text) from public, anon;
revoke all on function public.request_monthend_transfer_email(text) from public, anon;
grant execute on function public.confirm_monthend_transfer(text, text, numeric) to authenticated;
grant execute on function public.undo_monthend_transfer_confirmation(text) to authenticated;
grant execute on function public.request_monthend_transfer_email(text) to authenticated;

alter function public.mint_monthend_transfer_token(text, text, text) owner to postgres;
alter function public.discard_monthend_transfer_token(uuid) owner to postgres;
alter function public.activate_monthend_transfer_token(uuid) owner to postgres;
alter function public.monthend_transfer_token_context(text) owner to postgres;
alter function public.confirm_monthend_transfer_by_token(uuid) owner to postgres;
revoke all on function public.mint_monthend_transfer_token(text, text, text) from public, anon, authenticated;
revoke all on function public.discard_monthend_transfer_token(uuid) from public, anon, authenticated;
revoke all on function public.activate_monthend_transfer_token(uuid) from public, anon, authenticated;
revoke all on function public.monthend_transfer_token_context(text) from public, anon, authenticated;
revoke all on function public.confirm_monthend_transfer_by_token(uuid) from public, anon, authenticated;
grant execute on function public.mint_monthend_transfer_token(text, text, text) to service_role;
grant execute on function public.discard_monthend_transfer_token(uuid) to service_role;
grant execute on function public.activate_monthend_transfer_token(uuid) to service_role;
grant execute on function public.monthend_transfer_token_context(text) to service_role;
grant execute on function public.confirm_monthend_transfer_by_token(uuid) to service_role;
