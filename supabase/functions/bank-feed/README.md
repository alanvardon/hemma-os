# bank-feed: Enable Banking feed for Månadsavslut (plan 169)

This function connects a household member's card or bank account through
Enable Banking (BankID redirect). It fetches booked transactions into that
user's private `bank_inbox`. The API contract, error codes and logging rule
are in the header comment of `../_shared/bank-feed-handler.ts`, which holds the
request handler (auth, dispatch, actions) and is tested by
`web/src/lib/bank-feed-handler.test.ts`; `index.ts` only wires the real Deno
env, Supabase clients and Enable Banking client into it. The Enable Banking client and sync
logic are in `../_shared/bank-feed-api.ts`, tested by
`web/src/lib/bank-feed-api.test.ts`. The transaction mapping is in
`../_shared/bank-feed-logic.ts`, tested by `web/src/lib/bank-feed-logic.test.ts`.

The database side is five migrations:

- `20261203100000_bank_feed.sql`: tables and RLS.
- `20261203110000_bank_feed_rpc.sql`: the `bank_feed_*` RPCs. Only
  `service_role` may execute them.
- `20261203120000_bank_feed_renewal.sql`: renewing a consent keeps the linked
  accounts.
- `20261203130000_bank_feed_consent_fields.sql`: bank name and consent expiry on
  `bank_accounts`.
- `20261223010000_bank_feed_hardening.sql` (plan 170, stage 2): tighter client
  rights, retention of undecided rows, and the limits below.

The pgTAP tests are the four `supabase/tests/database/bank_feed*_test.sql`
files.

## What the client may do with `bank_accounts`

- **Read:** only the columns in `BANK_ACCOUNT_COLUMNS`
  (`web/src/lib/bank-feed-store.ts`), for accounts in the user's household.
  `eb_account_uid`, `identification_hash` and `session_id` are never readable,
  and `select('*')` is refused. A new column stays unreadable until a migration
  grants it.
- **Change:** `display_name` and `fronted_by`, on the user's own accounts.
- **Delete:** never directly. Disconnecting goes through this function, which
  also revokes the consent at the bank.

## Retention

`private.purge_bank_inbox()` deletes:

- decided inbox rows (imported or dismissed) 90 days after the decision;
- undecided inbox rows (`new`) 180 days after they were fetched;
- connect states that have expired.

Items already imported into Månadsavslut are not affected. The migrations don't
schedule the function, so nothing is deleted until step 5 of the rollout
checklist is done.

## Limits

- **Link attempts:** a user can have five open attempts. An attempt is open until
  it is completed or 15 minutes have passed, also when the user gave up or the
  bank didn't answer. The sixth gets 429 `rate_limited`, and the app asks the
  user to wait 15 minutes.
- **Sync:** an account that was fetched successfully less than 60 seconds ago is
  not fetched again. The answer has zero counts and no error for it. A failed
  fetch never blocks a retry.

## Secrets

| Name | What |
|---|---|
| `ENABLE_BANKING_APP_ID` | Enable Banking application id (the JWT `kid`). |
| `ENABLE_BANKING_PRIVATE_KEY` | The application's private key, PKCS#8 PEM (`-----BEGIN PRIVATE KEY-----`). Literal `\n` escapes are accepted. |
| `APP_ORIGIN` | App origin without a trailing slash. It sets CORS and the BankID redirect (`APP_ORIGIN + '/'`). |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SECRET_KEYS` / `SUPABASE_SERVICE_ROLE_KEY` | Provided by the platform. |

All secrets are read on every call. If one is missing, the function returns
500 `server_error` and logs `missing config <NAME>` with the name only. Never
commit a key. Keep env files **outside the repository**.

## Local development (sandbox only)

Local development uses an Enable Banking **sandbox** application with mock
banks. It must never use the production application or a real account.

1. In the Enable Banking Control Panel, create a sandbox application. Add
   `http://localhost:5174/` as an allowed redirect URL. Download the private
   key.
2. Create an env file outside the repo, e.g. `~/.config/hemma-os/bank-feed.sandbox.env`:
   ```
   ENABLE_BANKING_APP_ID=<sandbox app id>
   ENABLE_BANKING_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
   APP_ORIGIN=http://localhost:5174
   ```
3. Apply the migrations locally and serve:
   ```sh
   supabase migration up --local
   supabase functions serve bank-feed --env-file ~/.config/hemma-os/bank-feed.sandbox.env
   ```
4. Call it with a local dev user's access token, e.g.
   `{"action":"list_banks","country":"SE"}`. Use the sandbox users that
   `list_banks`' underlying `/aspsps` lists to finish BankID.

Without an env file, the function still serves. An authenticated call then
returns 500 `server_error`, and the log shows `missing config ENABLE_BANKING_APP_ID`.

## Production rollout checklist (owner only)

Agents never do any of this.

1. Apply the bank-feed migrations to production in order (the list at the top).
   If the feed is already live, follow *Rolling out the hardening migration*
   below instead.
2. Deploy the function: `supabase functions deploy bank-feed`. Keep
   `verify_jwt = true`. Do **not** run `supabase config push`.
3. Set the secrets: `ENABLE_BANKING_APP_ID`, `ENABLE_BANKING_PRIVATE_KEY`, and
   `APP_ORIGIN=https://www.vardon-family.se`.
4. In the Enable Banking Control Panel, register the production redirect URL
   `https://www.vardon-family.se/`. In restricted mode, link only the
   household's card accounts (D1).
5. Schedule `private.purge_bank_inbox()` daily with pg_cron. Without it, the
   retention above is not enforced. It is not scheduled by the migrations (D7).
6. Smoke test in production: connect one card, run `sync`, and check the
   function logs. They should contain only actions, account ids, counts and
   error codes.

### Rolling out the hardening migration (plan 170, stage 2)

The web app, the database and the function are released separately. Use this
order, because every step in between then works:

1. **Web app.** The new app names the columns it reads. They all exist before the
   migration too. The app it replaces uses `select('*')`, which the migration
   makes the database refuse.
2. **Migration** `20261223010000_bank_feed_hardening.sql`. The function that is
   already deployed keeps working: it ignores the new `synced_recently` column,
   and a sixth link attempt gets 500 `server_error` until step 3.
3. **Function:** `supabase functions deploy bank-feed`. From now on the sixth
   attempt gets 429 `rate_limited`, and repeated syncs don't reach the bank.

A browser tab that still runs the old app after step 2 can't list the linked
accounts, so the bank buttons are missing until the page is reloaded. No data is
lost.
