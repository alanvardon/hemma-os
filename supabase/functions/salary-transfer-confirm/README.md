# salary-transfer-confirm — runbook (plan 172)

The public, no-login endpoint behind the `<APP_ORIGIN>/#/overforing/<token>`
page. The payer opens the link from their results email (or a separate
confirmation email), sent by
[`salary-email-send`](../salary-email-send/README.md), and presses one button to confirm that they made the month's salary transfer. It is
a structural copy of `salary-reminder` (plan 132's `#/lon/<token>` endpoint)
and keeps every guarantee it has.

| Caller | Auth |
|---|---|
| the `TransferConfirmPage` in the browser (no Supabase session) | **none at the gateway** (`verify_jwt = false` in `supabase/config.toml`). The link token in the request body is the only credential; the page sends the publishable key as `apikey` / `Authorization: Bearer`, like `SalarySubmitPage` |

## Contract

`POST <SUPABASE_URL>/functions/v1/salary-transfer-confirm`, JSON body.

| Request | 200 response |
|---|---|
| `{"action":"context","token":"<43-char token>"}` | `{"month":"2026-11","payerName":"Anna","payeeName":"Bo","amount":4250,"status":"awaiting"}`; `status` is `awaiting`, `confirmed` (then also `"confirmedAt":"<ISO>"`) or `changed`. **Read-only**: it never confirms |
| `{"action":"confirm","token":"<43-char token>"}` | `{"status":"confirmed","confirmedAt":"<ISO>"}`, `{"status":"already_confirmed","confirmedAt":"<ISO>"}` or `{"status":"changed"}`. **Idempotent**: a second press writes nothing |

- A link for a settlement in **Månadsavslut** is answered here too. Its `context` is
  `{"kind":"monthend","label":"November 2026","payerName":"Sam","payeeName":"Alex","amount":70.25,"currency":"SEK","status":"awaiting"}`
  (`label` can be empty); `confirm` answers as above. The token is looked up as a
  salary one first, then as a settlement's, and an unusable one is the same 404.
- `amount` is the **minted** figure: exactly what the email said. Display
  rounding is the page's job.
- `changed`: the month's figure (direction or amount) was edited after the
  email went out. The token can never confirm a different figure; the payer
  has to open Löner.
- Nothing about ids, slots, the household or any address is returned.

| Status | Body | When |
|---|---|---|
| 204 | (none) | `OPTIONS` preflight |
| 405 | `{"error":"method_not_allowed"}` | not `POST` |
| 413 | `{"error":"too_large"}` | body over 4 KiB (declared or streamed) |
| 400 | `{"error":"bad_request"}` | not JSON, not an object, or `action` not `context`/`confirm` |
| 404 | `{"error":"invalid_link"}` | **every** token failure: bad format, unknown, revoked, expired, payer slot reassigned, payer no longer a member, revoked between context and confirm |
| 500 | `{"error":"server_error"}` | database error, malformed RPC result, missing env |

405, 413 and 400 are decided **before** the token is looked at, so they never
depend on it, and the 404 body is byte-identical for every token failure. Only
a valid token holder ever sees 200 or 500. CORS allows only `APP_ORIGIN`; every
response is `Cache-Control: no-store`.

## How it works

1. The token must match `^[A-Za-z0-9_-]{43}$` (32 bytes, base64url) or it is
   a 404 without a database round trip.
2. The function hashes it (sha256 hex) and calls
   `public.salary_transfer_token_context(hash)` (service role only). That
   returns `NULL` for every unusable token → 404. Otherwise it returns the
   minted figure, names and `status`.
3. `context` projects that result to the public fields above.
4. `confirm` calls `public.confirm_salary_transfer_by_token(token_id)`, which
   re-checks the token and the figure under the month's advisory lock. It
   writes the D2 snapshot (`confirmed_via = 'email'`) and revokes the row's
   other live tokens; the used token stays live, so a second press answers
   `already_confirmed`. `P0002` (the token died in between) → the same 404.

Logs carry the token row id and household id only (`confirm token <id>
household <id> → <status>`, and DB error codes). Never the token, its hash, an
address, a name or an amount.

## Deploy (owner only, after merge)

```sh
supabase functions deploy salary-transfer-confirm --no-verify-jwt
```

Check in the dashboard (Edge Functions → salary-transfer-confirm → Details)
that "Enforce JWT verification" is **off**. It needs only `APP_ORIGIN` (already
set by plan 131/132; the function answers 500 without it) and the injected
`SUPABASE_URL` / `SUPABASE_SECRET_KEYS`. The migration
`20261210194127_salary_transfer_confirmation.sql` and
`20270101100000_monthend_transfer_confirmation.sql` must be applied first: without the
second one, a link that is not a salary one answers 500 instead of 404.

**Never run `supabase config push`.** `config.toml` holds local-only values and
would overwrite production Auth settings.

## Local testing (fictional data only)

```sh
cat > /tmp/salary.env <<'EOF'
EMAIL_DRY_RUN=1
APP_ORIGIN=http://localhost:5174
EOF
supabase functions serve --env-file /tmp/salary.env
```

1. Make a fictional household with both slots assigned to member accounts and
   submit both halves with a transfer (e.g. 52 000 / 43 500 → A pays B 4 250;
   `supabase/test-salary-transfer-confirmation.sql` shows the fixture). The
   finalize queues a `month_results` row, whose email to the payer has the link.
2. Invoke `salary-email-send` with the local secret key (see its README) and
   copy the token from its `[local dry-run] a link: …/#/overforing/<token>`
   line.
3. Drive the endpoint with the publishable key from `supabase status`:

```sh
PK=<PUBLISHABLE_KEY>
URL=http://127.0.0.1:54321/functions/v1/salary-transfer-confirm
curl -s -X POST "$URL" -H "apikey: $PK" -H 'Content-Type: application/json' \
  -d '{"action":"context","token":"<token>"}'   # awaiting
curl -s -X POST "$URL" -H "apikey: $PK" -H 'Content-Type: application/json' \
  -d '{"action":"confirm","token":"<token>"}'   # confirmed, then already_confirmed
```

Edit the month's figure (e.g. `update public.salary_submissions set
transfer_amount = 4500 where id = '<id>'` as postgres) and both actions answer
`changed`. A malformed, unknown, revoked or expired token gives the identical
`{"error":"invalid_link"}` 404. Run `supabase db reset` afterwards.

## Rollback

```sh
supabase functions delete salary-transfer-confirm
```

Emailed links then fail at the network level; nothing is confirmed. Members
can still confirm in Löner.
