-- Plan 172 Stage 1 — the payer confirms the month's salary transfer.
--
-- When private.finalize_salary_month completes a month AND there is something
-- to transfer (transfer_amount >= 0.5, the threshold of transferSentence), the
-- month gets a confirmation REQUEST and the paying person (the row's
-- transfer_from slot) gets one 'transfer_confirm' email. They confirm either
-- through a tokenised no-login link (an explicit POST on the page; opening the
-- link never confirms) or in Löner. Only the payer slot may confirm or undo
-- (D3), by the same email rule as private.caller_may_create_salary_half: the
-- caller's login email is the slot's assigned_email, or the slot is unassigned.
--
-- D1: confirmation lives in its own table, written ONLY by the security-definer
--     functions below. sync_apply_rows never learns these tables or columns, so
--     JSON import/export and the outbox shape are untouched.
-- D2: a confirmation is a SNAPSHOT (confirmed_from, confirmed_amount, exact
--     numeric, never rounded). The month counts as confirmed only while the
--     row's current transfer_from + transfer_amount equal it; otherwise the UI
--     shows it as stale. Every write path checks the figure the person SAW
--     against the row, under the month's advisory lock and a row lock.
-- D4: nothing to transfer → no request row and no email.
-- D5: only months completed by finalize after this migration get a request;
--     a payer can still confirm an older month in-app (requested_at null).
-- D6: the email is on by default (salary_reminder_settings.request_transfer_confirm);
--     the sender decides send/skip at send time.
-- D7: undo clears the confirmed_* snapshot and keeps the request.
-- D8: confirmation is display state; no financial figure reads it.
--
-- Ownership: both new tables are HOUSEHOLD-owned (household_id → households on
-- delete cascade) and hang off the month row (submission_id →
-- salary_submissions on delete cascade), so a durable delete of the month
-- removes its confirmation and tokens. private.household_has_persisted_data
-- discovers them automatically (any public table with a household_id column).
--
-- Tokens: public.salary_transfer_tokens copies the salary_reminder_tokens model
-- (sha256 only, RLS on, NO policies, no client grants) and is deliberately a
-- separate table, so a confirm token can never be used to submit a salary half
-- and vice versa. The service-role helpers below mint, resolve and use them:
-- the Edge Functions never need direct table access for this feature.
--
-- Token revocation: every live token of the month is revoked on an in-app
-- confirm and on undo. A newly minted token does NOT revoke the older ones;
-- the sender calls public.activate_salary_transfer_token only after its email
-- went out, which revokes every OTHER live token of the month. A failed send
-- discards the new token instead, so the previous link keeps working
-- (review S14). An EMAIL confirm revokes
-- every OTHER live token but leaves the one just used live, so pressing the
-- button again (or reopening the link) answers 'already_confirmed' /
-- 'confirmed' instead of an invalid link (plan: "a second press returns
-- already_confirmed without writing"). That token can only ever re-confirm the
-- exact figure it was minted for; any figure change makes it 'changed'.
--
-- No cron, HTTP or extension wiring here: safe on `supabase db reset` and in CI.

-- ── settings: the D6 toggle, default ON ───────────────────────────────────────
-- Stops only the AUTOMATIC email; the in-app status and a manual resend still
-- work. The existing hh_insert / hh_update policies and grants cover it.

alter table public.salary_reminder_settings
  add column if not exists request_transfer_confirm boolean not null default true;

-- ── confirmations: one row per month row asked about or confirmed ─────────────

create table if not exists public.salary_transfer_confirmations (
  submission_id        text not null primary key
                         references public.salary_submissions(id) on delete cascade,
  household_id         uuid not null references public.households(id) on delete cascade,
  -- Set by finalize (D5); null when a payer confirms a legacy month in-app.
  requested_at         timestamptz,
  confirmed_at         timestamptz,
  -- The D2 snapshot. confirmed_to is not stored: it is always the other slot.
  confirmed_from       text check (confirmed_from in ('a', 'b')),
  confirmed_amount     numeric check (confirmed_amount >= 0.5),
  confirmed_via        text check (confirmed_via in ('email', 'app')),
  -- auth.uid() on the app path; null on the email path. No foreign key, like
  -- salary_emails.actor_user_id: deleting an account must not touch this row.
  confirmed_by_user_id uuid,
  updated_at           timestamptz not null default now(),
  check (requested_at is not null or confirmed_at is not null),
  constraint salary_transfer_confirmations_snapshot_check check (
    (confirmed_at is null) = (confirmed_from is null)
    and (confirmed_at is null) = (confirmed_amount is null)
    and (confirmed_at is null) = (confirmed_via is null)
  ),
  constraint salary_transfer_confirmations_actor_check check (
    confirmed_by_user_id is null or confirmed_via = 'app'
  )
);

create index if not exists salary_transfer_confirmations_household
  on public.salary_transfer_confirmations (household_id);

alter table public.salary_transfer_confirmations enable row level security;

create or replace trigger set_updated_at before update on public.salary_transfer_confirmations
  for each row execute function extensions.moddatetime('updated_at');

drop policy if exists hh_select on public.salary_transfer_confirmations;
create policy hh_select on public.salary_transfer_confirmations for select to authenticated
  using (household_id = (select private.current_household()));

-- Read-only for members; every write goes through the functions below (D1).
revoke all on table public.salary_transfer_confirmations from public, anon, authenticated;
grant select on table public.salary_transfer_confirmations to authenticated;
grant all on table public.salary_transfer_confirmations to service_role;

-- ── tokens: service role only ─────────────────────────────────────────────────

create table if not exists public.salary_transfer_tokens (
  id              uuid not null primary key default gen_random_uuid(),
  household_id    uuid not null references public.households(id) on delete cascade,
  submission_id   text not null references public.salary_submissions(id) on delete cascade,
  -- The slot the token was minted for: the payer at minting time.
  payer_slot      text not null check (payer_slot in ('a', 'b')),
  -- The figure shown in the email. A row whose figure no longer matches makes
  -- the token answer 'changed'; it can never confirm a different figure.
  minted_from     text not null check (minted_from in ('a', 'b')),
  minted_amount   numeric not null check (minted_amount >= 0.5),
  -- encode(sha256(token), 'hex'). The raw token is never stored.
  token_hash      text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Snapshot at minting, for audit and the live recipient re-check.
  recipient_email text not null check (recipient_email <> ''),
  -- 60 days after minting.
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  created_at      timestamptz not null default now(),
  check (payer_slot = minted_from)
);

create index if not exists salary_transfer_tokens_submission
  on public.salary_transfer_tokens (submission_id);
create index if not exists salary_transfer_tokens_household
  on public.salary_transfer_tokens (household_id);

alter table public.salary_transfer_tokens enable row level security;
-- Deliberately NO policies.

revoke all on table public.salary_transfer_tokens from public, anon, authenticated;
grant all on table public.salary_transfer_tokens to service_role;

-- ── salary_emails: the 'transfer_confirm' kind ────────────────────────────────
-- The kind and row-shape checks were created anonymously in
-- 20261025110000_salary_emails.sql; these are their generated names. Re-added
-- under explicit names. transfer_confirm reports one month row (submission_id)
-- and goes to its payer only; 'auto' (finalize) or 'manual' (resend).
-- skipped_reason is free text (length <= 64), so the sender's new skip reasons
-- 'already_confirmed' and 'nothing_to_transfer' need no constraint change, and
-- claim_salary_emails / complete_salary_email are kind-agnostic.

alter table public.salary_emails drop constraint if exists salary_emails_kind_check;
alter table public.salary_emails drop constraint if exists salary_emails_check;

alter table public.salary_emails add constraint salary_emails_kind_check
  check (kind in ('partner_submitted', 'month_results', 'transfer_confirm'));
alter table public.salary_emails add constraint salary_emails_shape_check check (
  (kind = 'partner_submitted' and submitter_slot is not null and submission_id is null and "trigger" = 'auto')
  or (kind = 'month_results' and submitter_slot is null and submission_id is not null)
  or (kind = 'transfer_confirm' and submitter_slot is null and submission_id is not null)
);

-- The drops above are `if exists` by generated name. If a database ever named
-- the old checks differently, they would silently survive and reject every
-- 'transfer_confirm' row — and finalize enqueues one, so every salary save
-- with a transfer would fail. Fail the migration loudly instead.
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_constraint c
     where c.conrelid = 'public.salary_emails'::regclass and c.contype = 'c'
       and c.conname not in ('salary_emails_kind_check', 'salary_emails_shape_check')
       and pg_catalog.pg_get_constraintdef(c.oid) like '%month_results%'
  ) then
    raise exception 'plan 172: an old salary_emails kind/shape check survived; drop it by name';
  end if;
end $$;

-- At most one UNSENT transfer email per month row in the queue (like
-- salary_emails_results_one_unsent, but per row: it names one figure).
create unique index if not exists salary_emails_transfer_one_unsent
  on public.salary_emails (household_id, submission_id)
  where kind = 'transfer_confirm' and sent_at is null and skipped_reason is null and attempts < 5;

-- The in-app payer rule (D3) is private.caller_may_create_salary_half,
-- reused unchanged (latest text: 20261025100000_salary_app_halves.sql).

-- ── shared: revoke a month row's live tokens ──────────────────────────────────
-- p_keep: a token to leave live (the one an email confirm just used), or null.

create or replace function private.revoke_salary_transfer_tokens(p_submission_id text, p_keep uuid)
    returns void
    language sql
    security definer
    set search_path to ''
    as $$
  update public.salary_transfer_tokens
     set revoked_at = pg_catalog.now()
   where submission_id = p_submission_id and revoked_at is null
     and (p_keep is null or id <> p_keep);
$$;

alter function private.revoke_salary_transfer_tokens(text, uuid) owner to postgres;
revoke all on function private.revoke_salary_transfer_tokens(text, uuid) from public, anon, authenticated;

-- ── shared: is a token usable right now? ──────────────────────────────────────
-- Not revoked, not expired, and still bound to its person: the payer slot's
-- assigned_email is still the recipient, and that person is still a current
-- member of the household (salary-reminder's live re-check, done in SQL).

create or replace function private.salary_transfer_token_live(p_token public.salary_transfer_tokens)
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
        where hp.household_id = p_token.household_id and hp.slot = p_token.payer_slot
          and hp.assigned_email = pg_catalog.lower(p_token.recipient_email))
     and exists (
       select 1 from public.household_members m
         join auth.users u on u.id = m.user_id
        where m.household_id = p_token.household_id
          and pg_catalog.lower(u.email) = pg_catalog.lower(p_token.recipient_email));
$$;

alter function private.salary_transfer_token_live(public.salary_transfer_tokens) owner to postgres;
revoke all on function private.salary_transfer_token_live(public.salary_transfer_tokens) from public, anon, authenticated;

-- ── finalize hook: record the request and enqueue the payer's email ───────────
-- Called from finalize_salary_month's 'finalized' branch (which holds the
-- month's advisory lock) only when transfer_amount >= 0.5. Re-checks that
-- itself (defence in depth) and does nothing below the threshold (D4).
-- on conflict do nothing on both: finalizing must never fail a person's save
-- over an email or a duplicate request.

create or replace function private.request_salary_transfer_confirmation(p_household uuid, p_submission_id text)
    returns void
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  sub public.salary_submissions%rowtype;
begin
  select * into sub from public.salary_submissions s
   where s.id = p_submission_id and s.household_id = p_household;
  if not found then
    raise exception using errcode = '22023', message = 'invalid salary submission';
  end if;
  if sub.transfer_from is null or sub.transfer_from not in ('a', 'b')
     or sub.transfer_amount is null or sub.transfer_amount < 0.5 then
    return;
  end if;

  insert into public.salary_transfer_confirmations (submission_id, household_id, requested_at)
  values (p_submission_id, p_household, pg_catalog.now())
  on conflict (submission_id) do nothing;

  insert into public.salary_emails (household_id, month, kind, submission_id, "trigger", actor_user_id)
  values (p_household, sub.month, 'transfer_confirm', p_submission_id, 'auto', (select auth.uid()))
  on conflict (household_id, submission_id)
    where kind = 'transfer_confirm' and sent_at is null and skipped_reason is null and attempts < 5
    do nothing;
end;
$$;

alter function private.request_salary_transfer_confirmation(uuid, text) owner to postgres;
revoke all on function private.request_salary_transfer_confirmation(uuid, text) from public, anon, authenticated;

-- ── finalise: redefined to request the transfer confirmation (plan 172) ───────
--
-- Copied VERBATIM from the latest definition (20261025110000_salary_emails.sql;
-- no later migration redefines it). The ONLY change: after the D8 results-email
-- enqueue, the 'finalized' branch calls
-- private.request_salary_transfer_confirmation for the new row when its
-- transfer_amount >= 0.5 (D4). Everything else — locking, the outcomes, the
-- buildSubmission-shaped row, the results email, the grants — is unchanged;
-- the plan-132 and plan-139 comments above the earlier definitions still
-- describe it.

create or replace function private.finalize_salary_month(p_household uuid, p_month text)
    returns text
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  draft_a public.salary_submission_drafts%rowtype;
  draft_b public.salary_submission_drafts%rowtype;
  items_a jsonb;
  items_b jsonb;
  income_a numeric;
  income_b numeric;
  gap numeric;
  note_out text;
  new_id text;
begin
  if p_household is null then
    raise exception using errcode = '22023', message = 'invalid household';
  end if;
  if not private.is_salary_month(p_month) then
    raise exception using errcode = '22023', message = 'invalid salary month';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_household::text || p_month));

  if exists (select 1 from public.salary_submissions
              where household_id = p_household and month = p_month) then
    perform private.clear_salary_month(p_household, p_month);
    return 'already_logged';
  end if;

  -- FOR UPDATE: a concurrent re-submit either commits before we read (and is
  -- used) or waits until we commit (and then lands on an already-logged month).
  select * into draft_a from public.salary_submission_drafts
   where household_id = p_household and month = p_month and slot = 'a'
   for update;
  if not found then return 'pending'; end if;
  select * into draft_b from public.salary_submission_drafts
   where household_id = p_household and month = p_month and slot = 'b'
   for update;
  if not found then return 'pending'; end if;

  items_a := private.salary_owned_items(draft_a.income_items, 'a');
  items_b := private.salary_owned_items(draft_b.income_items, 'b');
  select coalesce(sum((e.item ->> 'amount')::numeric), 0) into income_a
    from pg_catalog.jsonb_array_elements(items_a) e(item);
  select coalesce(sum((e.item ->> 'amount')::numeric), 0) into income_b
    from pg_catalog.jsonb_array_elements(items_b) e(item);

  if income_a + income_b <= 0 then
    return 'zero_total';
  end if;

  gap := income_a - income_b;
  note_out := nullif(pg_catalog.concat_ws(' · ',
    nullif(pg_catalog.btrim(draft_a.note, E' \t\n\r\f\v'), ''),
    nullif(pg_catalog.btrim(draft_b.note, E' \t\n\r\f\v'), '')), '');

  insert into public.salary_submissions (
    household_id, month,
    person_a_name, income_a,
    person_b_name, income_b,
    transfer_from, transfer_to, transfer_amount,
    equal_share, note, income_items
  ) values (
    p_household, p_month,
    private.household_person_display_name(p_household, 'a'), income_a,
    private.household_person_display_name(p_household, 'b'), income_b,
    case when gap >= 0 then 'a' else 'b' end,
    case when gap >= 0 then 'b' else 'a' end,
    pg_catalog.trim_scale(abs(gap) * 0.5),
    pg_catalog.trim_scale((income_a + income_b) * 0.5),
    note_out,
    items_a || items_b
  )
  returning id into new_id;

  -- Plan 139 D8: the automatic results email for exactly this new row.
  insert into public.salary_emails (household_id, month, kind, submission_id, "trigger", actor_user_id)
  values (p_household, p_month, 'month_results', new_id, 'auto', (select auth.uid()))
  on conflict (household_id, month)
    where kind = 'month_results' and sent_at is null and skipped_reason is null and attempts < 5
    do nothing;

  -- Plan 172: ask the payer to confirm the transfer, only when there is one (D4).
  if (select s.transfer_amount from public.salary_submissions s where s.id = new_id) >= 0.5 then
    perform private.request_salary_transfer_confirmation(p_household, new_id);
  end if;

  perform private.clear_salary_month(p_household, p_month);
  return 'finalized';
end;
$$;

alter function private.finalize_salary_month(uuid, text) owner to postgres;
revoke all on function private.finalize_salary_month(uuid, text) from public, anon, authenticated;
grant execute on function private.finalize_salary_month(uuid, text) to service_role;

-- ── in-app confirm (authenticated, payer only) ────────────────────────────────
-- Household from the session, never an argument. Errors, in check order:
--   42501 — not in a household; the row is not in the caller's household
--           (indistinguishable from a missing id); the caller is not the payer.
--   22023 — the row has no valid payer slot / amount, or the amount is < 0.5.
--   40001 — the row's current transfer_from / transfer_amount differ from what
--           the caller saw (p_expected_*). Nothing is written.
-- Under the month's advisory lock (finalize's key) and a share lock on the row,
-- so an outbox edit of the figure cannot slip between the check and the write.
-- Returns {"status": s, "confirmed_at": t}:
--   'confirmed'         — the snapshot was written (or replaced a stale one);
--                         every live token of the month is revoked.
--   'already_confirmed' — this exact figure is already confirmed; nothing written.

create or replace function public.confirm_salary_transfer(
  p_submission_id text, p_expected_from text, p_expected_amount numeric)
    returns jsonb
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  hid uuid := (select private.current_household());
  uid uuid := (select auth.uid());
  sub_month text;
  sub public.salary_submissions%rowtype;
  conf public.salary_transfer_confirmations%rowtype;
  stamped timestamptz;
begin
  if uid is null or hid is null then
    raise exception using errcode = '42501', message = 'not in a household';
  end if;
  select s.month into sub_month from public.salary_submissions s
   where s.id = p_submission_id and s.household_id = hid;
  if not found then
    raise exception using errcode = '42501', message = 'not your salary month';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(hid::text || sub_month));

  select * into sub from public.salary_submissions s
   where s.id = p_submission_id and s.household_id = hid
   for share;
  if not found then
    raise exception using errcode = '42501', message = 'not your salary month';
  end if;
  if sub.transfer_from is null or sub.transfer_from not in ('a', 'b') or sub.transfer_amount is null then
    raise exception using errcode = '22023', message = 'no transfer to confirm';
  end if;
  if not private.caller_may_create_salary_half(hid, sub.transfer_from) then
    raise exception using errcode = '42501', message = 'not the payer';
  end if;
  if p_expected_from is distinct from sub.transfer_from
     or p_expected_amount is distinct from sub.transfer_amount then
    raise exception using errcode = '40001', message = 'salary transfer changed';
  end if;
  if sub.transfer_amount < 0.5 then
    raise exception using errcode = '22023', message = 'no transfer to confirm';
  end if;

  select * into conf from public.salary_transfer_confirmations c
   where c.submission_id = p_submission_id
   for update;
  if found and conf.confirmed_at is not null
     and conf.confirmed_from = sub.transfer_from and conf.confirmed_amount = sub.transfer_amount then
    return pg_catalog.jsonb_build_object('status', 'already_confirmed', 'confirmed_at', conf.confirmed_at);
  end if;

  insert into public.salary_transfer_confirmations as c (
    submission_id, household_id, confirmed_at, confirmed_from, confirmed_amount,
    confirmed_via, confirmed_by_user_id
  ) values (
    p_submission_id, hid, pg_catalog.now(), sub.transfer_from, sub.transfer_amount, 'app', uid
  )
  on conflict (submission_id) do update
    set confirmed_at = excluded.confirmed_at,
        confirmed_from = excluded.confirmed_from,
        confirmed_amount = excluded.confirmed_amount,
        confirmed_via = excluded.confirmed_via,
        confirmed_by_user_id = excluded.confirmed_by_user_id
  returning c.confirmed_at into stamped;

  perform private.revoke_salary_transfer_tokens(p_submission_id, null);
  return pg_catalog.jsonb_build_object('status', 'confirmed', 'confirmed_at', stamped);
end;
$$;

alter function public.confirm_salary_transfer(text, text, numeric) owner to postgres;
revoke all on function public.confirm_salary_transfer(text, text, numeric) from public, anon;
grant execute on function public.confirm_salary_transfer(text, text, numeric) to authenticated;

-- ── in-app undo (authenticated, payer only, D7) ───────────────────────────────
-- The payer is the row's CURRENT transfer_from. Clears the confirmed_*
-- snapshot and keeps requested_at, so the month is "awaiting" again. A row
-- that was never requested (a legacy month confirmed by hand, D5) is deleted
-- instead, so the month goes back to showing no status at all. Every live
-- token of the month is revoked.
-- Returns 'undone', or 'not_confirmed' when there was nothing to undo (nothing
-- written). Errors: 42501 as for confirm; 22023 no valid payer slot.

create or replace function public.undo_salary_transfer_confirmation(p_submission_id text)
    returns text
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  hid uuid := (select private.current_household());
  uid uuid := (select auth.uid());
  sub_month text;
  sub public.salary_submissions%rowtype;
  conf public.salary_transfer_confirmations%rowtype;
begin
  if uid is null or hid is null then
    raise exception using errcode = '42501', message = 'not in a household';
  end if;
  select s.month into sub_month from public.salary_submissions s
   where s.id = p_submission_id and s.household_id = hid;
  if not found then
    raise exception using errcode = '42501', message = 'not your salary month';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(hid::text || sub_month));

  select * into sub from public.salary_submissions s
   where s.id = p_submission_id and s.household_id = hid
   for share;
  if not found then
    raise exception using errcode = '42501', message = 'not your salary month';
  end if;
  if sub.transfer_from is null or sub.transfer_from not in ('a', 'b') then
    raise exception using errcode = '22023', message = 'no transfer to confirm';
  end if;
  if not private.caller_may_create_salary_half(hid, sub.transfer_from) then
    raise exception using errcode = '42501', message = 'not the payer';
  end if;

  select * into conf from public.salary_transfer_confirmations c
   where c.submission_id = p_submission_id and c.household_id = hid
   for update;
  if not found or conf.confirmed_at is null then
    return 'not_confirmed';
  end if;

  if conf.requested_at is null then
    delete from public.salary_transfer_confirmations where submission_id = p_submission_id;
  else
    update public.salary_transfer_confirmations
       set confirmed_at = null, confirmed_from = null, confirmed_amount = null,
           confirmed_via = null, confirmed_by_user_id = null
     where submission_id = p_submission_id;
  end if;

  perform private.revoke_salary_transfer_tokens(p_submission_id, null);
  return 'undone';
end;
$$;

alter function public.undo_salary_transfer_confirmation(text) owner to postgres;
revoke all on function public.undo_salary_transfer_confirmation(text) from public, anon;
grant execute on function public.undo_salary_transfer_confirmation(text) to authenticated;

-- ── manual resend ("Skicka bekräftelsemejlet igen", authenticated) ────────────
-- Mirrors public.request_salary_results_email: household from the session, the
-- row must be in it (else 42501), 'manual' trigger, always sends regardless of
-- request_transfer_confirm. Any member may ask; the email only ever goes to
-- the payer. 22023 when there is nothing to transfer (D4). Returns 'queued' or
-- 'already_queued' (an unsent transfer email for this row is waiting).

create or replace function public.request_salary_transfer_email(p_submission_id text)
    returns text
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  hid uuid := (select private.current_household());
  uid uuid := (select auth.uid());
  sub public.salary_submissions%rowtype;
  new_id uuid;
begin
  if uid is null or hid is null then
    raise exception using errcode = '42501', message = 'not in a household';
  end if;
  select * into sub from public.salary_submissions s
   where s.id = p_submission_id and s.household_id = hid;
  if not found or not private.is_salary_month(sub.month) then
    raise exception using errcode = '42501', message = 'not your salary month';
  end if;
  if sub.transfer_from is null or sub.transfer_from not in ('a', 'b')
     or sub.transfer_amount is null or sub.transfer_amount < 0.5 then
    raise exception using errcode = '22023', message = 'no transfer to confirm';
  end if;

  insert into public.salary_emails (household_id, month, kind, submission_id, "trigger", actor_user_id)
  values (hid, sub.month, 'transfer_confirm', p_submission_id, 'manual', uid)
  on conflict (household_id, submission_id)
    where kind = 'transfer_confirm' and sent_at is null and skipped_reason is null and attempts < 5
    do nothing
  returning id into new_id;

  return case when new_id is null then 'already_queued' else 'queued' end;
end;
$$;

alter function public.request_salary_transfer_email(text) owner to postgres;
revoke all on function public.request_salary_transfer_email(text) from public, anon;
grant execute on function public.request_salary_transfer_email(text) to authenticated;

-- ── sender: mint a token for the payer (service role only) ────────────────────
-- Called by salary-email-send for a transfer_confirm row it decided to send,
-- BEFORE building the email: build the email from the RETURNED figure, so the
-- email and the token always carry the same amount. Under the month's lock and
-- a share lock on the row, it reads the current figure, checks the recipient
-- is the payer slot's assigned email AND a current member, revokes every older
-- live token for the row, and stores sha256(token) only.
--   p_token_hash      — encode(sha256(raw token), 'hex'), 64 lowercase hex.
--   p_recipient_email — the address the email goes to (compared lowercased).
-- Errors: 22023 bad hash / empty recipient / nothing to transfer;
--         P0002 no such row; 42501 recipient is not the payer or not a member.
-- Returns {token_id, household_id, submission_id, month, payer_slot,
--          payee_slot, payer_name, payee_name, amount, expires_at}.
-- Does NOT revoke older tokens: the previous link must keep working if this
-- email never goes out. After a successful send, call
-- public.activate_salary_transfer_token; if the send fails, delete the token
-- with public.discard_salary_transfer_token.

create or replace function public.mint_salary_transfer_token(
  p_submission_id text, p_token_hash text, p_recipient_email text)
    returns jsonb
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  recipient text := pg_catalog.lower(pg_catalog.btrim(p_recipient_email));
  sub_household uuid;
  sub_month text;
  sub public.salary_submissions%rowtype;
  tok public.salary_transfer_tokens%rowtype;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'invalid token hash';
  end if;
  if recipient is null or recipient = '' then
    raise exception using errcode = '22023', message = 'invalid recipient';
  end if;
  select s.household_id, s.month into sub_household, sub_month
    from public.salary_submissions s where s.id = p_submission_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'no salary month';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(sub_household::text || sub_month));

  select * into sub from public.salary_submissions s
   where s.id = p_submission_id and s.household_id = sub_household
   for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'no salary month';
  end if;
  if sub.transfer_from is null or sub.transfer_from not in ('a', 'b')
     or sub.transfer_amount is null or sub.transfer_amount < 0.5 then
    raise exception using errcode = '22023', message = 'no transfer to confirm';
  end if;
  if not exists (
       select 1 from public.household_people hp
        where hp.household_id = sub.household_id and hp.slot = sub.transfer_from
          and hp.assigned_email = recipient)
     or not exists (
       select 1 from public.household_members m
         join auth.users u on u.id = m.user_id
        where m.household_id = sub.household_id and pg_catalog.lower(u.email) = recipient) then
    raise exception using errcode = '42501', message = 'recipient is not the payer';
  end if;

  insert into public.salary_transfer_tokens (
    household_id, submission_id, payer_slot, minted_from, minted_amount,
    token_hash, recipient_email, expires_at
  ) values (
    sub.household_id, p_submission_id, sub.transfer_from, sub.transfer_from, sub.transfer_amount,
    p_token_hash, recipient, pg_catalog.now() + interval '60 days'
  )
  returning * into tok;

  return pg_catalog.jsonb_build_object(
    'token_id', tok.id,
    'household_id', tok.household_id,
    'submission_id', tok.submission_id,
    'month', sub.month,
    'payer_slot', tok.payer_slot,
    'payee_slot', case tok.payer_slot when 'a' then 'b' else 'a' end,
    'payer_name', private.household_person_display_name(tok.household_id, tok.payer_slot),
    'payee_name', private.household_person_display_name(tok.household_id,
                    case tok.payer_slot when 'a' then 'b' else 'a' end),
    'amount', tok.minted_amount,
    'expires_at', tok.expires_at);
end;
$$;

alter function public.mint_salary_transfer_token(text, text, text) owner to postgres;
revoke all on function public.mint_salary_transfer_token(text, text, text) from public, anon, authenticated;
grant execute on function public.mint_salary_transfer_token(text, text, text) to service_role;

-- ── sender: drop a token whose email was never sent (service role only) ───────

create or replace function public.discard_salary_transfer_token(p_token_id uuid)
    returns void
    language sql
    security definer
    set search_path to ''
    as $$
  delete from public.salary_transfer_tokens where id = p_token_id;
$$;

alter function public.discard_salary_transfer_token(uuid) owner to postgres;
revoke all on function public.discard_salary_transfer_token(uuid) from public, anon, authenticated;
grant execute on function public.discard_salary_transfer_token(uuid) to service_role;

-- ── sender: the email went out, retire the month's older links ──────────────
-- Called by salary-email-send only AFTER the send succeeded. Revokes every
-- OTHER live token of the token's month row and leaves this one live. An
-- unknown id (e.g. already discarded, or the row was deleted) is a no-op.

create or replace function public.activate_salary_transfer_token(p_token_id uuid)
    returns void
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  tok_submission text;
begin
  select t.submission_id into tok_submission
    from public.salary_transfer_tokens t where t.id = p_token_id;
  if not found then
    return;
  end if;
  perform private.revoke_salary_transfer_tokens(tok_submission, p_token_id);
end;
$$;

alter function public.activate_salary_transfer_token(uuid) owner to postgres;
revoke all on function public.activate_salary_transfer_token(uuid) from public, anon, authenticated;
grant execute on function public.activate_salary_transfer_token(uuid) to service_role;

-- ── endpoint: resolve a token to its page context (service role only) ─────────
-- READ-ONLY; never confirms. p_token_hash is sha256(raw token) as hex.
-- Returns NULL for EVERY unusable token — malformed hash, unknown, revoked,
-- expired, payer slot reassigned, payer no longer a member — so the endpoint
-- answers one identical 404 for all of them. Otherwise:
--   {token_id, household_id, submission_id, month, payer_slot, payee_slot,
--    payer_name, payee_name, amount, status, confirmed_at}
-- amount is the MINTED figure (what the email said). status:
--   'changed'   — the row's current transfer_from / transfer_amount differ from
--                 the minted figure (this token can never confirm);
--   'confirmed' — the minted figure is the confirmed one (confirmed_at set);
--   'awaiting'  — otherwise (confirmed_at null).
-- A deleted month row cascades its tokens away, so it reads as unknown (NULL).

create or replace function public.salary_transfer_token_context(p_token_hash text)
    returns jsonb
    language plpgsql
    stable
    security definer
    set search_path to ''
    as $$
declare
  tok public.salary_transfer_tokens%rowtype;
  sub public.salary_submissions%rowtype;
  conf public.salary_transfer_confirmations%rowtype;
  status text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into tok from public.salary_transfer_tokens t where t.token_hash = p_token_hash;
  if not found or not private.salary_transfer_token_live(tok) then
    return null;
  end if;
  select * into sub from public.salary_submissions s
   where s.id = tok.submission_id and s.household_id = tok.household_id;
  if not found then
    return null;
  end if;
  select * into conf from public.salary_transfer_confirmations c
   where c.submission_id = tok.submission_id and c.household_id = tok.household_id;

  if sub.transfer_from is distinct from tok.minted_from
     or sub.transfer_amount is distinct from tok.minted_amount then
    status := 'changed';
  elsif conf.confirmed_at is not null
     and conf.confirmed_from = tok.minted_from and conf.confirmed_amount = tok.minted_amount then
    status := 'confirmed';
  else
    status := 'awaiting';
  end if;

  return pg_catalog.jsonb_build_object(
    'token_id', tok.id,
    'household_id', tok.household_id,
    'submission_id', tok.submission_id,
    'month', sub.month,
    'payer_slot', tok.payer_slot,
    'payee_slot', case tok.payer_slot when 'a' then 'b' else 'a' end,
    'payer_name', private.household_person_display_name(tok.household_id, tok.payer_slot),
    'payee_name', private.household_person_display_name(tok.household_id,
                    case tok.payer_slot when 'a' then 'b' else 'a' end),
    'amount', tok.minted_amount,
    'status', status,
    'confirmed_at', case when status = 'confirmed' then conf.confirmed_at end);
end;
$$;

alter function public.salary_transfer_token_context(text) owner to postgres;
revoke all on function public.salary_transfer_token_context(text) from public, anon, authenticated;
grant execute on function public.salary_transfer_token_context(text) to service_role;

-- ── endpoint: confirm through a token (service role only) ─────────────────────
-- Called by salary-transfer-confirm after salary_transfer_token_context
-- resolved the token. Re-checks everything under the month's advisory lock and
-- a lock on the token and the row. The token's MINTED figure is the expected
-- one; confirmed_via = 'email', confirmed_by_user_id null.
-- Raises P0002 'invalid salary transfer token' if the token is (now) unknown,
-- revoked, expired or no longer bound to a member payer — map it to the same
-- 404 as every other token failure. Otherwise returns
-- {"status": s, "confirmed_at": t}:
--   'confirmed'         — the snapshot was written; every OTHER live token of
--                         the row is revoked (this one stays usable, idempotently);
--   'already_confirmed' — the minted figure is already confirmed; nothing written;
--   'changed'           — the row's figure no longer matches; nothing written
--                         (confirmed_at null).

create or replace function public.confirm_salary_transfer_by_token(p_token_id uuid)
    returns jsonb
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  tok public.salary_transfer_tokens%rowtype;
  sub_month text;
  sub public.salary_submissions%rowtype;
  conf public.salary_transfer_confirmations%rowtype;
  stamped timestamptz;
begin
  select * into tok from public.salary_transfer_tokens t where t.id = p_token_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'invalid salary transfer token';
  end if;
  select s.month into sub_month from public.salary_submissions s
   where s.id = tok.submission_id and s.household_id = tok.household_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'invalid salary transfer token';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(tok.household_id::text || sub_month));

  select * into tok from public.salary_transfer_tokens t where t.id = p_token_id for update;
  if not found or not private.salary_transfer_token_live(tok) then
    raise exception using errcode = 'P0002', message = 'invalid salary transfer token';
  end if;
  select * into sub from public.salary_submissions s
   where s.id = tok.submission_id and s.household_id = tok.household_id
   for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'invalid salary transfer token';
  end if;

  if sub.transfer_from is distinct from tok.minted_from
     or sub.transfer_amount is distinct from tok.minted_amount then
    return pg_catalog.jsonb_build_object('status', 'changed', 'confirmed_at', null);
  end if;

  select * into conf from public.salary_transfer_confirmations c
   where c.submission_id = tok.submission_id
   for update;
  if found and conf.confirmed_at is not null
     and conf.confirmed_from = tok.minted_from and conf.confirmed_amount = tok.minted_amount then
    return pg_catalog.jsonb_build_object('status', 'already_confirmed', 'confirmed_at', conf.confirmed_at);
  end if;

  insert into public.salary_transfer_confirmations as c (
    submission_id, household_id, confirmed_at, confirmed_from, confirmed_amount,
    confirmed_via, confirmed_by_user_id
  ) values (
    tok.submission_id, tok.household_id, pg_catalog.now(), tok.minted_from, tok.minted_amount, 'email', null
  )
  on conflict (submission_id) do update
    set confirmed_at = excluded.confirmed_at,
        confirmed_from = excluded.confirmed_from,
        confirmed_amount = excluded.confirmed_amount,
        confirmed_via = excluded.confirmed_via,
        confirmed_by_user_id = excluded.confirmed_by_user_id
  returning c.confirmed_at into stamped;

  perform private.revoke_salary_transfer_tokens(tok.submission_id, tok.id);
  return pg_catalog.jsonb_build_object('status', 'confirmed', 'confirmed_at', stamped);
end;
$$;

alter function public.confirm_salary_transfer_by_token(uuid) owner to postgres;
revoke all on function public.confirm_salary_transfer_by_token(uuid) from public, anon, authenticated;
grant execute on function public.confirm_salary_transfer_by_token(uuid) to service_role;
