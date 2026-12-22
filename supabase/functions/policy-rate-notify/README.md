# policy-rate-notify — prod runbook (plan 72)

This function is **not** deployed or scheduled by CI or by an agent. The
owner runs every step below by hand against the linked prod project — the
agent's Bash PATH has neither the linked CLI session nor prod credentials
(same pattern as plan 85's demo-household runbook).

The `notification_state` table (migration
`20260712110000_notification_state.sql`) is a normal migration and ships
through the usual pipeline. Everything in this file is prod-only wiring on
top of it: deploying the function, its secrets, and the cron schedule. None
of it belongs in `supabase/migrations/` — it must never run in CI or on
`supabase db reset`.

## 1. Deploy the function

**Already running with the old anon key in Vault? Don't deploy on its own.**
Follow [Migrating an existing install](#migrating-an-existing-install-plan-147):
until the Vault key is swapped, the daily cron gets `403` and no email goes out.

```sh
supabase functions deploy policy-rate-notify --no-verify-jwt
```

The function checks the caller itself: it requires one of the project's
**secret keys** (`sb_secret_…`) in the `apikey` header (or as
`Authorization: Bearer`), or the legacy `service_role` key. Anon/publishable
keys and anything else get `403 {"ok":false,"error":"forbidden"}`.

`config.toml` already sets `verify_jwt = false`, which a plain `deploy`
honours; the flag is passed as well so it can't come up with the gateway check
on (an `sb_secret_…` key isn't a JWT, so the gateway may reject it before the
function's own check runs). Afterwards, check in the dashboard (Edge Functions →
policy-rate-notify → Details) that "Enforce JWT verification" is **off**.

**Never run `supabase config push`.** `config.toml` holds local-only values and
would overwrite production Auth settings.

## 2. Set secrets

Secrets: see [`../_shared/README.md`](../_shared/README.md) (plan 131) for
the full Resend domain/key setup and the exact `supabase secrets set` command.

`APP_ORIGIN` is **required** — the owner-facing link in the email body (plan
130); the function throws and refuses to run without it rather than ever
falling back to a guessed or stale domain. Plan 132 reuses the same secret.

`SUPABASE_URL`, `SUPABASE_SECRET_KEYS` and the legacy
`SUPABASE_SERVICE_ROLE_KEY` do **not** need to be set — Supabase injects them
automatically into every deployed Edge Function. The function uses the
`default` secret key for its database client, falling back to the legacy key.

## 3. Enable extensions + schedule the cron

Run this SQL against prod (SQL editor or `supabase db execute --linked`).
It is deliberately kept out of `supabase/migrations/` because it stores a
secret key and schedules an HTTP call — neither belongs in a migration that
CI or `db reset` can execute.

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
```

The function runs **every day** and has no decision calendar (removed
2026-11-25: the hand-mirrored calendar went stale and skipped the 2026-11-03
decision). It fetches the last 400 days of the daily `SECBREPOEFF` series and
emails a household only when the latest rate **value** differs from the one
stored in `notification_state`. That series changes on the rate's
**effective** date (about a week after the 09:30 announcement), so the email
arrives on the effective date and says "gällande från <effective date>".

Any daily time works. The two schedules below predate that change and are
kept as-is: a second same-day run is a no-op (`notification_state` already
holds the value), so you can leave both or unschedule one.

- `40 7 * * *` → 07:40 UTC
- `40 8 * * *` → 08:40 UTC

Store the function URL and a **secret key** in **Supabase Vault** rather than
pasting the key inline into the cron job body (the job body is visible to
anyone who can query `cron.job`). The key is in Dashboard → Project Settings →
API Keys → **Publishable and secret API keys** → Secret keys, and starts with
`sb_secret_`. It is not a JWT: the anon or publishable key gets `403`.

```sql
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/policy-rate-notify', 'policy_rate_notify_url');
select vault.create_secret('<sb_secret_… key>', 'policy_rate_notify_key');
```

Then schedule using `pg_net`'s `http_post`, reading both out of Vault at call
time:

```sql
select cron.schedule(
  'policy-rate-notify-summer',
  '40 7 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'policy_rate_notify_url'),
    headers := jsonb_build_object(
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'policy_rate_notify_key'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb
  );
  $$
);

select cron.schedule(
  'policy-rate-notify-winter',
  '40 8 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'policy_rate_notify_url'),
    headers := jsonb_build_object(
      'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'policy_rate_notify_key'),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb
  );
  $$
);
```

## 4. Verify

- **Run it once** (any day). Easiest without a key in shell history: in the
  SQL editor, run the cron job's own `net.http_post` body from step 3, then
  read the reply:
  ```sql
  select status_code, content, created from net._http_response order by id desc limit 3;
  ```
  It should return `{"ok":true,"notified":N,"failures":0,"ratePoint":{...}}`.
  `N` is the number of households whose stored rate differs from today's;
  each of their members gets exactly one email. `pg_net` keeps replies for
  about 6 hours only, so check soon after.
- **Inspect state:**
  ```sql
  select household_id, key, value, notified_at from public.notification_state order by notified_at desc;
  ```
  `value` is the JSON-serialised `{date, value}` point last emailed about;
  `date` is the effective date. Only `value` decides whether to email.
- **Confirm no second email on re-run:** run it again immediately. It should
  return `notified:0`: `notification_state` already holds the current value,
  so `shouldNotify` returns false. This is also why the two daily schedules
  never double-send.
- **Check function logs** in the dashboard (Edge Functions → policy-rate-notify
  → Logs) for the `policy-rate-notify: {...}` summary line, or any
  `console.error` — a `500` means at least one household failed, or the whole
  run did (fail-loud per plan 44; never silently swallowed). A run that failed
  outright answers only `{"ok":false,"error":"server_error"}`; the reason is in
  the log. Logs carry household ids, counts, the rate and status codes, never an
  address. A `403` is not logged: the caller lacked a secret key.

### First run — suppress the baseline email (optional)

A household with **no** `notification_state` row yet is treated as "never
notified", so `shouldNotify(null, …)` returns `true`: on the *first* decision
date after deploy it will receive one email stating the current rate **even if
the rate did not change that day**. This is a one-time baseline, harmless, and
self-correcting (the row is written after). To suppress it entirely, pre-seed
the current rate for every household before the first decision date so the
first real change is the first email:

```sql
-- Seed today's published rate as the baseline for all households (run once,
-- after checking the current value at api.riksbank.se — SECBREPOEFF/Latest).
insert into public.notification_state (household_id, key, value)
select id, 'policy_rate', '{"date":"<YYYY-MM-DD>","value":<rate>}'
from public.households
on conflict (household_id, key) do nothing;
```

## Migrating an existing install (plan 147)

For an install from before plan 147, where `policy_rate_notify_key` holds the
anon key and the gateway checks the JWT. A new install skips this section.

**Deploying the function without swapping the Vault key makes the daily cron
get `403`.** Swapping the key without deploying can make it get `401` from the
gateway. Either way no rate email goes out, and `cron.job_run_details` still says
"succeeded", because it only records that the request was queued. So do steps 1–3
**in one sitting, outside 07:40–08:45 UTC**, so that no scheduled run lands in
the gap.

1. In the SQL editor, copy the secret key that `salary-email-send` already uses
   (the key never passes through a terminal):
   ```sql
   select vault.update_secret(
     (select id from vault.secrets where name = 'policy_rate_notify_key'),
     (select decrypted_secret from vault.decrypted_secrets where name = 'salary_email_send_key'));
   ```
   Check the result without showing the key. **Stop here unless it says `true`:**
   ```sql
   select starts_with(decrypted_secret, 'sb_secret_') as is_secret_key
     from vault.decrypted_secrets where name = 'policy_rate_notify_key';
   ```
2. Deploy, then check that "Enforce JWT verification" is **off** (section 1):
   ```sh
   supabase functions deploy policy-rate-notify --no-verify-jwt
   ```
3. Run the cron job's own `net.http_post` body once in the SQL editor, wait a few
   seconds, then read the reply:
   ```sql
   select status_code, content, created from net._http_response order by id desc limit 3;
   ```
   Expect `200` and `"ok":true`, normally with `"notified":0`. Read the reply that
   has `ratePoint` in it: `salary-email-send` writes its own `"ok":true` to the
   same table every 5 minutes. A `403` means the Vault key is wrong. A `401`
   comes from the gateway: check that "Enforce JWT verification" is off, and if it
   is, move the jobs to the `apikey` header (below).
4. After the next 07:40 UTC run, check its reply the same way. `pg_net` keeps
   replies for about 6 hours.

The old cron jobs send the key as `Authorization: Bearer`, which the function
also accepts, so you don't have to reschedule them. To move them to the `apikey`
header anyway, run section 3's two `cron.schedule` statements again (the same
job names replace the old jobs), but only once you are sure you won't roll back.

### Rollback

Do both steps in one sitting, outside 07:40–08:45 UTC, for the same reason.

1. Put the anon key back (Project Settings → API Keys → Legacy → `anon`):
   ```sql
   select vault.update_secret(
     (select id from vault.secrets where name = 'policy_rate_notify_key'),
     '<legacy anon JWT>');
   ```
2. Redeploy the version from before plan 147, from a checkout of that commit and
   **without** `--no-verify-jwt`, then check in the dashboard that "Enforce JWT
   verification" is **on**. That version has no check of its own, so with it off
   anyone could call it.

If you had moved the cron jobs to the `apikey` header, reschedule them with
`'Authorization', 'Bearer ' || (select …)` in the same sitting: that is where the
gateway check looks for a JWT. Then run the job's body once, as in step 3 of the
cutover, and expect `200`.

## Reversal

```sql
select cron.unschedule('policy-rate-notify-summer');
select cron.unschedule('policy-rate-notify-winter');
select vault.delete_secret((select id from vault.secrets where name = 'policy_rate_notify_url'));
select vault.delete_secret((select id from vault.secrets where name = 'policy_rate_notify_key'));
```

```sh
supabase secrets unset RESEND_API_KEY RESEND_FROM
```

`notification_state` rows and the function deployment itself are left in
place unless the whole feature is being removed — dropping the table is a
separate, explicit decision (it's a normal migration-managed table, not
prod-only state).
