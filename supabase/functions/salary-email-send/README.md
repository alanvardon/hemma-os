# salary-email-send — runbook (plan 139, D7 + D8; plan 172)

One Edge Function sends the two salary emails that plan 139 adds, and plan
172's transfer-confirmation email:

| Kind | When it is queued | Who gets it | Content |
|---|---|---|---|
| `partner_submitted` (D7) | a person's half is **first** submitted, in the app or by the email link (AFTER INSERT trigger on `salary_submission_drafts`; edits never queue one) | the **other** slot's assigned email, if it is a current member and not the person who acted | who submitted, the month, an "Open Löner" button to `<APP_ORIGIN>/#/loner`. **No amounts** |
| `month_results` (D8) | `finalize_salary_month` completes a month (`trigger = 'auto'`), or someone clicks "Skicka resultatet igen" (`public.request_salary_results_email`, `trigger = 'manual'`) | both slots' assigned emails that are current members | each total, "Each takes home", who pays whom (or "Nothing to transfer"). No itemised lines, no notes. A resend after an earlier one is subjected "Updated: …". While the transfer is unconfirmed, the **payer's** copy also has the "Confirm the transfer" button (same link as below); the other person's copy never mentions confirming |
| `transfer_confirm` (plan 172) | a member clicks "Skicka bekräftelsemejlet igen" (`public.request_salary_transfer_email`, `trigger = 'manual'`). `finalize_salary_month` also queues one for a transfer ≥ 0.5 kr (`trigger = 'auto'`), which is only sent when **no** results email asks the payer, e.g. one that used up its attempts. `email_results` off stops it too | the **payer** slot's assigned email only (never the payee), if it is a current member | the payer and payee names, the month, the amount, one "Confirm the transfer" button to `<APP_ORIGIN>/#/overforing/<token>` (no login; the page is served by [`salary-transfer-confirm`](../salary-transfer-confirm/README.md)). No incomes, no notes |
| `monthend_transfer` (Månadsavslut) | somebody settles a month with something to transfer (`sync_settle_items`, `trigger = 'auto'`), or clicks "Påminn …" / "Skicka bekräftelsemejlet igen" (`public.request_monthend_transfer_email`, `trigger = 'manual'`) | the **payer** only, if their slot has an account that is a current member | the payer and payee names, what the settlement is called, the amount to the öre, and one "Confirm the transfer" button to the same page as above. No purchases, no note. `submission_id` holds the settlement's id. `email_results` off stops the automatic one, never a reminder |

| Caller | Auth |
|---|---|
| prod-only pg_cron, every 5 minutes | **none at the gateway** (`verify_jwt = false` in `supabase/config.toml`); the function itself requires one of the project's **secret keys** (`sb_secret_…`) in the `apikey` header (or as `Authorization: Bearer`), or the legacy `service_role` key. Anon/publishable keys and anything else get `403` |

None of this is deployed or scheduled by CI or by an agent. The owner runs
every step below by hand against the linked prod project, after the plan 139
PR is merged. The outbox and its functions (`salary_emails`,
`claim_salary_emails`, `complete_salary_email`,
`request_salary_results_email`, `salary_results_email_status`, the redefined
`finalize_salary_month`) ship in the normal migration
`20261025110000_salary_emails.sql`. Only the deploy, secrets and the cron below
are prod-only, and none of it belongs in `supabase/migrations/`.

**Never run `supabase config push`.** `config.toml` holds local-only values
and would overwrite production Auth settings.

## Rollout (owner only, after merge)

1. Apply the migrations (`20261025100000_salary_app_halves.sql`, then
   `20261025110000_salary_emails.sql`).
2. Deploy this function (section 1).
3. Create the Vault secrets and the 5-minute cron (section 3).

Until the cron exists, emails just **queue up** in `salary_emails`; the first
run sends them all. If that backlog would be stale by then (e.g. the cron is
added weeks after the migration), mark the old rows skipped **before**
scheduling:

```sql
update public.salary_emails
   set skipped_reason = 'rollout_backlog'
 where sent_at is null and skipped_reason is null
   and created_at < now() - interval '1 day';
```

## 1. Deploy

```sh
supabase functions deploy salary-email-send --no-verify-jwt
```

`config.toml` already sets `verify_jwt = false`, which a plain `deploy`
honours; the flag is passed as well so it can't come up with the gateway check
on (the cron's `sb_secret_…` key would then be rejected before the function's
own check runs). Afterwards, check in the dashboard (Edge Functions →
salary-email-send → Details) that "Enforce JWT verification" is **off**.

## 2. Secrets

Already set by plan 131 / plan 132 (see [`../_shared/README.md`](../_shared/README.md)).
Confirm with `supabase secrets list` that these names exist:

- `RESEND_API_KEY`, `RESEND_FROM`: the shared Resend sender.
- `APP_ORIGIN`: the app origin, e.g. `https://www.vardon-family.se` (no
  trailing path). The function **refuses to run** without it (before claiming
  anything) and builds the button link as `<APP_ORIGIN>/#/loner` (needs a
  login; no token) for the plan 139 emails, and as
  `<APP_ORIGIN>/#/overforing/<token>` for `transfer_confirm`.

`EMAIL_DRY_RUN` must **not** be set in prod. With it set, the function marks
rows **sent** but sends nothing, so those emails would silently never go out.

`SUPABASE_URL`, `SUPABASE_SECRET_KEYS` and the legacy `SUPABASE_SERVICE_ROLE_KEY`
are injected automatically. The function uses the `default` secret key for its
database client, falling back to the legacy key.

## 3. Schedule: pg_cron every 5 minutes

Same Vault pattern as `salary-reminder-send` (the job body is readable by
anyone who can query `cron.job`, so the key is never inlined). `pg_cron`/`pg_net`
are already enabled by plan 72's runbook. You can reuse the secret key stored
for the reminder job (`salary_reminder_send_key`), or store a dedicated one so
each can be rotated alone:

```sql
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/salary-email-send', 'salary_email_send_url');
select vault.create_secret('<sb_secret_… key>', 'salary_email_send_key');

select cron.schedule(
  'salary-email-send',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'salary_email_send_url'),
    headers := jsonb_build_object(
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'salary_email_send_key'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb
  );
  $$
);
```

A run with nothing queued is a no-op (`{"ok":true,"claimed":0,…}`) and touches
no other table. (No plan-137 heartbeat exists in `_shared/` yet; when it lands,
register this job there.)

## What a run does

1. `claim_salary_emails(50)`: up to 50 rows that are unsent, unskipped, have
   fewer than 5 attempts and are not leased by a live run, oldest first. Each
   claim adds one attempt and sets a 15-minute lease (`claimed_at`), with
   `FOR UPDATE SKIP LOCKED`, so overlapping runs never take the same row.
2. Per row, it loads **at send time** the household's settings, people,
   current members (pending invites are not members) and the salary data, and
   calls the pure `salaryEmailDecision` (`_shared/salary-reminder-logic.ts`,
   unit-tested in `web/src/lib/salary-reminder-logic.test.ts`):
   - `partner_submitted` is **skipped** when `notify_partner` is off; when the
     month now has a `salary_submissions` row (the results email covers it,
     so the second submitter's partner never gets two emails); when the
     recipient has meanwhile submitted their own half; or when the other slot
     isn't a current member or is the person who acted. Otherwise it is sent to
     the other slot.
   - `month_results` is **skipped** when the reported row was deleted or lacks
     a figure, or, for `trigger = 'auto'` only, when `email_results` is off. A
     manual resend always sends. Otherwise it goes to both current-member
     slots (a non-member slot is dropped). The figures are the row's
     **current** values, so a resend carries an edit. If a results email
     for the same row was sent before, the subject is "Updated: salary results
     for <Month YYYY>" and it says "These figures replace the ones we sent on
     <date>".

     When there is a transfer to confirm (≥ 0.5 kr, this figure not confirmed
     yet, the payer is a recipient), it is
     **two** emails: the payer's with the confirm button, and the plain one.
     Both go in **one** request to Resend's batch endpoint, which takes all of
     them or none, so a retry never sends one person the same email twice. The
     link is minted as described below, and the emails are only sent if the
     mint returned the figure they show; if the month was edited in between,
     the attempt fails and the next run starts over. Otherwise it is one plain
     email to both.
   - `transfer_confirm` also loads the row's `salary_transfer_confirmations`
     snapshot. It is **skipped** when the row
     was deleted or lacks a figure; when the transfer is < 0.5 kr
     (`nothing_to_transfer`); when the **current** figure is already
     confirmed (`already_confirmed`); for `trigger = 'auto'` only, when
     `email_results` is off (`opted_out`), or when a results email
     for the same row was sent or will still be tried (`in_results_email`), so
     a completed month gives the payer one email; or when the payer slot
     isn't a current member (`no_recipient`). The old
     `salary_reminder_settings.request_transfer_confirm` column is no longer
     read or written: `email_results` is the one toggle for a completed
     month's automatic emails. Otherwise the function **mints
     first**: 32 random bytes → base64url token, then
     `mint_salary_transfer_token(submission_id, sha256_hex(token), payer email)`,
     which reads the current figure under the month lock, re-checks the
     recipient is the payer's assigned member, stores only the hash (60-day
     expiry). The mint does **not** revoke the row's older tokens. The email is built from the
     **mint result** (names, month, amount), so the email and the token always
     carry the same figure. A mint error from a race maps to a skip (`P0002`
     → `submission_deleted`, `22023` → `nothing_to_transfer`, `42501` →
     `no_recipient`); any other mint error is a `failed` attempt. If the send
     fails, the token is deleted (`discard_salary_transfer_token`) and the row
     is `failed` as usual, so the retry mints a fresh token; the previous
     email's link keeps working meanwhile. Only after a **successful** send
     does `activate_salary_transfer_token(token_id)` revoke the row's other
     live tokens (a failure there is logged and the row is still `sent`).
   - `monthend_transfer` works as `transfer_confirm`, on `monthend_payments`,
     `monthend_transfer_confirmations` and the `*_monthend_transfer_token`
     functions. Opening the settlement again removes its confirmation and links,
     and a row still queued is skipped as `submission_deleted`.
3. `complete_salary_email(id, outcome, detail)`: `sent` → `sent_at`; `skipped`
   → `skipped_reason` (e.g. `opted_out`, `month_complete`, `no_recipient`,
   `submission_deleted`, `already_confirmed`, `nothing_to_transfer`,
   `in_results_email`);
   `failed` → `last_error` (status code only, e.g.
   `Resend 503`) and the lease is released, so the **next** run retries it, up
   to 5 attempts in all. A run that dies mid-send leaves the lease, and the row
   is retried once the lease is 15 minutes old.

The response is `{ok, claimed, sent, skipped, failures}`; it is `500` if any row
failed. Failures are logged per row and the run carries on (fail loud, plan 44).

Throttle (D8): at most **one unsent** results email per month can be queued.
A second "Skicka resultatet igen" while one is waiting returns
`already_queued` ("Ett mejl är redan på väg"). A row that used up its 5
attempts no longer counts, so it can't block the month forever.

## 4. Verify in prod (by hand)

- Submit your half in Löner for a test month; within 5 minutes your partner
  should get "<you> has submitted their salary for <Month YYYY>".
- Invoke once by hand, without the key reaching shell history:
  ```sh
  read -rs SK    # paste the sb_secret_… key, press Enter
  curl -X POST "https://<project-ref>.supabase.co/functions/v1/salary-email-send" -H "apikey: $SK"
  unset SK
  ```
- Inspect the outbox (no addresses or amounts are stored in it):
  ```sql
  select id, household_id, month, kind, submitter_slot, "trigger", attempts,
         last_error, sent_at, skipped_reason, created_at
    from public.salary_emails order by created_at desc limit 20;
  ```

## Local testing (always dry-run)

Never use a real Resend key locally, and never set `RESEND_API_KEY` in the
local env file. Put it **outside the repo**:

```sh
cat > /tmp/salary-email.env <<'EOF'
EMAIL_DRY_RUN=1
APP_ORIGIN=http://localhost:5174
EOF
supabase functions serve salary-email-send --env-file /tmp/salary-email.env
```

With `EMAIL_DRY_RUN=1`, `sendEmail` returns before any network call and logs
only `[email dry-run] would send an email to <N> recipient(s)` per email (no
subject: the transfer-confirmation subject carries a name and an amount). For
an email with a confirm link the function also logs the one local-only link
line, exactly like `salary-reminder-send`:

```text
[local dry-run] a link: http://localhost:5174/#/overforing/<token>
```

It is printed **only** when `EMAIL_DRY_RUN=1` **and** `SUPABASE_URL`'s host is
not `supabase.co` or a subdomain of it (`localDryRunLinkLine`). A token in prod
logs would be a live credential.

Fictional fixture (local DB only, `docker exec -i supabase_db_hemma-os psql -U postgres`):
a household with two fictional member accounts assigned to `household_people`
slots `a`/`b`, then drafts inserted as `service_role` (or saved in the app at
http://localhost:5174). Then:

```sh
SK=<SECRET_KEY (sb_secret_…) from `supabase status`>
curl -X POST http://127.0.0.1:54321/functions/v1/salary-email-send -H "apikey: $SK"
```

Expected: one half → one partner dry-run line; the second half → one results
line ("Salary results for …") and the second submitter's partner row skipped as
`month_complete`; `select public.request_salary_results_email('<id>')` as a
member, then invoke → one more dry-run line (the "Updated: …" results email).
A month with a transfer ≥ 0.5 kr gives two results lines (one recipient each),
one `[local dry-run] <payer slot> link:` line, and the `transfer_confirm` row
skipped as `in_results_email`; drive that link through
`salary-transfer-confirm` (see its README). Run `supabase db reset` afterwards
to get back to the seed.

## Security notes

- The outbox has RLS on, **no policies** and no client grants; only the
  service role reads it. Members see only `salary_results_email_status()` (per
  month row: last sent time, whether one is queued) and can only enqueue a
  results email for a row in their **own** household (`42501` otherwise).
- **The results email is the first salary email that carries amounts**
  (totals, each takes home, the transfer). The owner approved this on
  2026-10-25 (plan 139 D8). Resend's dashboard logs, and both mailboxes, keep
  those figures. Itemised income lines and notes are never included. The
  partner email carries no amounts.
- Logs carry the outbox row id, household id, kind, slot(s), token id and
  Resend / Postgres status codes only. Never an address, a name, an email
  body, a token, a token hash or an amount (the one exception is the
  local-only dry-run link line above). Resend error bodies are cut to their
  status code, and `last_error` stores only that code.
- The payer's results email and the transfer-confirmation email (plan 172)
  carry a **bearer link**: whoever has it can confirm that one figure (no
  login). That is why the payer's results email is a separate message and never
  one email addressed to both. The raw token is never stored (sha256 only), expires
  after 60 days, and is revoked by a newer link's successful send, an in-app
  confirm or undo.
  Opening the link confirms nothing; only the page's button does.
- Link duplicate risk: if the send succeeds but recording `sent` fails,
  the retry mints and sends a new token, which then **revokes** the first
  email's link. The
  payer then has two emails, and only the newer link works.
- Duplicate risk: if a send succeeds but recording `sent` fails (database
  unavailable at that instant), the row is retried after its lease expires and
  the email can go out twice. Accepted; the reverse (losing an email) is worse.

## Rollback

```sql
select cron.unschedule('salary-email-send');
select vault.delete_secret((select id from vault.secrets where name = 'salary_email_send_url'));
select vault.delete_secret((select id from vault.secrets where name = 'salary_email_send_key'));
-- Stop everything still queued from going out if the cron is re-added later:
update public.salary_emails set skipped_reason = 'rolled_back'
 where sent_at is null and skipped_reason is null;
```

```sh
supabase functions delete salary-email-send
```

With the function gone, the database keeps queueing rows (the trigger and
finalize still enqueue), which is harmless; they are never sent. Dropping the
table, trigger or the finalize enqueue is a separate migration decision.
