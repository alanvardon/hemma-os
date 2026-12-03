-- Plan 169, stage 1 — bank feed for Månadsavslut (Enable Banking).
--
-- Ownership (decisions D1, D2, D5, D6 approved by the owner):
--   private.bank_sessions     user-owned; Edge Function (service role) only.
--                              Session ids are bearer-like credentials for
--                              reading a bank account, so no client grants.
--   private.bank_auth_states  short-lived OAuth `state` for the connect flow;
--                              Edge Function only.
--   public.bank_accounts      user-owned, household-READABLE (status only, so a
--                              partner can see that a card is linked) but only
--                              the linking user may rename it, change
--                              fronted_by, or delete it. Rows are created by
--                              the Edge Function, never by the client.
--   public.bank_inbox         user-PRIVATE (D2). Fetched transactions include
--                              personal purchases; a row only becomes
--                              household-visible when its owner imports it
--                              into monthend_items (a separate, client-side
--                              write). The partner can never read the inbox.
--
-- Household lifecycle: the repo has no cleanup-on-leave pattern
-- (leave_household only removes the membership row; household-owned data stays
-- with the household). Bank rows follow the same model:
--   * Deleting a household (only done for data-free households, and
--     private.household_has_persisted_data counts public.bank_accounts because
--     it has household_id) cascades through bank_sessions/bank_accounts to
--     bank_inbox via the FKs below.
--   * Deleting an auth user cascades their sessions, accounts and inbox.
--   * After leave_household the leaver's accounts keep the old household_id;
--     the RLS below then hides them from the leaver for UPDATE/DELETE and keeps
--     them status-visible to the remaining member. The Edge Function must
--     refuse to sync an account whose household_id is not the caller's
--     current household (stage 3). Revoking such consent is a disconnect
--     concern for the function, not something this migration guesses at.
--
-- Scheduling private.purge_bank_inbox() (pg_cron) is deliberately NOT done
-- here (D7: no cron in this plan). Scheduling it in production is a follow-up
-- for the owner.

-- ---------------------------------------------------------------------------
-- private.bank_sessions
-- ---------------------------------------------------------------------------
create table private.bank_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  eb_session_id text not null unique,
  aspsp_name text not null,
  aspsp_country text not null,
  valid_until timestamptz not null,
  revoked_at timestamptz null,
  created_at timestamptz not null default now(),
  -- Target of bank_accounts' composite FK: an account always belongs to the
  -- same user and household as the session that linked it.
  unique (id, user_id, household_id)
);

alter table private.bank_sessions enable row level security;
revoke all on private.bank_sessions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- private.bank_auth_states
-- ---------------------------------------------------------------------------
create table private.bank_auth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  aspsp_name text,
  aspsp_country text,
  fronted_by text check (fronted_by in ('a', 'b')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

alter table private.bank_auth_states enable row level security;
revoke all on private.bank_auth_states from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- public.bank_accounts
-- ---------------------------------------------------------------------------
create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  household_id uuid not null default private.current_household()
    references public.households(id) on delete cascade,
  session_id uuid not null,
  eb_account_uid text not null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 200),
  -- Last four digits at most (D2: never a full account number).
  masked_identifier text check (masked_identifier ~ '^[^0-9]*[0-9]{0,4}$'),
  -- D5: Månadsavslut computes in SEK only; enforced here, not only in the UI.
  currency text not null check (currency = 'SEK'),
  -- D6: whose card this is (slot a/b in household_people).
  fronted_by text not null check (fronted_by in ('a', 'b')),
  synced_through date null,
  last_sync_at timestamptz null,
  last_sync_error text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (session_id, eb_account_uid),
  -- Target of bank_inbox's composite FK.
  unique (id, user_id),
  foreign key (session_id, user_id, household_id)
    references private.bank_sessions(id, user_id, household_id) on delete cascade
);

create index bank_accounts_household_id_idx on public.bank_accounts(household_id);

create trigger set_updated_at before update on public.bank_accounts
  for each row execute function extensions.moddatetime('updated_at');

alter table public.bank_accounts enable row level security;

create policy bank_accounts_household_read on public.bank_accounts
  for select to authenticated
  using (household_id = (select private.current_household()));

create policy bank_accounts_owner_update on public.bank_accounts
  for update to authenticated
  using (
    household_id = (select private.current_household())
    and user_id = (select auth.uid())
  )
  with check (
    household_id = (select private.current_household())
    and user_id = (select auth.uid())
  );

create policy bank_accounts_owner_delete on public.bank_accounts
  for delete to authenticated
  using (
    household_id = (select private.current_household())
    and user_id = (select auth.uid())
  );

-- No INSERT policy or grant: the Edge Function creates rows as service_role.
-- The owner may only rename an account or change whose card it is.
revoke all on public.bank_accounts from public, anon, authenticated;
grant select, delete on public.bank_accounts to authenticated;
grant update (display_name, fronted_by) on public.bank_accounts to authenticated;
grant select, insert, update, delete on public.bank_accounts to service_role;

-- ---------------------------------------------------------------------------
-- public.bank_inbox
-- ---------------------------------------------------------------------------
create table public.bank_inbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_id uuid not null,
  -- entry_reference, or a stable hash when the bank omits it. Dedup key.
  ext_id text not null,
  -- D3: transaction_date ?? booking_date (purchase date).
  date_purchased date not null,
  description text not null,
  -- Positive = spend, negative = refund (same sign as TriageRow.charge).
  charge numeric(12,2) not null check (charge <> 0),
  state text not null default 'new' check (state in ('new', 'imported', 'dismissed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz null,
  -- A decision always carries its timestamp (the purge keys off it), and
  -- returning a row to 'new' clears it.
  constraint bank_inbox_decided_at_matches_state
    check ((state = 'new') = (decided_at is null)),
  unique (account_id, ext_id),
  -- The inbox row's owner is always the account's owner.
  foreign key (account_id, user_id)
    references public.bank_accounts(id, user_id) on delete cascade
);

create index bank_inbox_user_state_idx on public.bank_inbox(user_id, state);
create index bank_inbox_purge_idx on public.bank_inbox(decided_at) where state <> 'new';

alter table public.bank_inbox enable row level security;

create policy bank_inbox_owner_read on public.bank_inbox
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy bank_inbox_owner_update on public.bank_inbox
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- No INSERT/DELETE for clients: the Edge Function inserts (on conflict do
-- nothing, so a dismissed row is never resurrected); rows go away through the
-- account cascade or the purge.
revoke all on public.bank_inbox from public, anon, authenticated;
grant select on public.bank_inbox to authenticated;
grant update (state, decided_at) on public.bank_inbox to authenticated;
grant select, insert, update, delete on public.bank_inbox to service_role;

-- ---------------------------------------------------------------------------
-- private.purge_bank_inbox — D2 retention: decided rows older than 90 days,
-- plus expired connect-flow states. Not scheduled here (see header).
-- ---------------------------------------------------------------------------
create function private.purge_bank_inbox()
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  delete from public.bank_inbox
   where state in ('imported', 'dismissed')
     and decided_at < pg_catalog.now() - interval '90 days';

  delete from private.bank_auth_states
   where expires_at < pg_catalog.now();
end;
$$;

alter function private.purge_bank_inbox() owner to postgres;
revoke all on function private.purge_bank_inbox() from public, anon, authenticated;
