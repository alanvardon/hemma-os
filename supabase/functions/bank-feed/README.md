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

The database side is two migrations:

- `20261203100000_bank_feed.sql`: tables and RLS.
- `20261203110000_bank_feed_rpc.sql`: the `bank_feed_*` RPCs. Only
  `service_role` may execute them.

The pgTAP tests are `supabase/tests/database/bank_feed_test.sql` and
`bank_feed_rpc_test.sql`.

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

1. Apply both migrations to production in order:
   `20261203100000_bank_feed.sql`, then `20261203110000_bank_feed_rpc.sql`.
2. Deploy the function: `supabase functions deploy bank-feed`. Keep
   `verify_jwt = true`. Do **not** run `supabase config push`.
3. Set the secrets: `ENABLE_BANKING_APP_ID`, `ENABLE_BANKING_PRIVATE_KEY`, and
   `APP_ORIGIN=https://www.vardon-family.se`.
4. In the Enable Banking Control Panel, register the production redirect URL
   `https://www.vardon-family.se/`. In restricted mode, link only the
   household's card accounts (D1).
5. Optional: schedule `private.purge_bank_inbox()` daily with pg_cron. This
   enforces the 90-day retention of decided inbox rows and clears expired
   connect states. It is not scheduled by the migrations (D7).
6. Smoke test in production: connect one card, run `sync`, and check the
   function logs. They should contain only actions, account ids, counts and
   error codes.
