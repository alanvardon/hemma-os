/* save-sync.spec.ts — the save/sync golden path for Bolånekoll (plan 79).
 *
 * Locks in, as a repeatable suite, the verification that was done by hand for
 * PR #237 (audit H2): a mutation that succeeds must survive a real reload, and
 * a mutation whose network write FAILS must surface a toast, keep the dialog
 * (and the user's input) open, survive reload from the dirty cache, and replay
 * after connectivity returns without an unhandled rejection.
 *
 * No live Supabase anywhere: the prod bundle is built with the Supabase origin
 * pinned to localhost:54321 (see playwright.config.ts) and every request to it
 * is intercepted with page.route. Auth is satisfied by seeding a far-future
 * supabase-js session into localStorage — getSession() restores it without a
 * network call — plus a mocked claim_household RPC.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'

const SUPABASE = 'http://localhost:54321'
// supabase-js derives its storage key from the URL hostname: sb-<host>-auth-token.
const AUTH_STORAGE_KEY = 'sb-localhost-auth-token'
// household_identity() returns a real uuid household_id; the client's defensive
// parser rejects a non-uuid envelope as unconfigured (the sync-scope claim id is
// separate and unvalidated).
const HH_UUID = '00000000-aaaa-4aaa-8aaa-000000000001'

// A structurally valid (unverified — the client never checks the signature)
// JWT + session envelope that supabase-js accepts from storage. expires_at in
// 2100 keeps the client from ever attempting a token refresh over the network.
function fakeSession(aal?: 'aal2'): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const exp = 4102444800 // 2100-01-01
  const user = {
    id: 'user-e2e',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'e2e@local.test',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
  }
  const jwt = [
    b64({ alg: 'HS256', typ: 'JWT' }),
    b64({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp, ...(aal && { aal }) }),
    // 16 characters: supabase-js reads the token's level (plan 170) only from a
    // token whose three parts all have a possible base64url length.
    'e2e-signature-00',
  ].join('.')
  return JSON.stringify({
    access_token: jwt,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    refresh_token: 'e2e-refresh',
    user,
  })
}

// A minimal stand-in for the plan-111 household_identity jsonb view, mutated by
// the identity RPCs so a real assign → reload round trip can be verified.
interface IdentityView {
  household_id: string | null
  my_person_id: string | null
  my_profile_name: string | null
  people: { id: string; slot: 'a' | 'b'; display_name: string; assigned_email: string | null }[]
}

interface Backend {
  /** When true, revisioned mortgage writes die at the network layer. */
  failInserts: boolean
  /** Simulate a second device changing an already loaded loan part. */
  remoteUpdatePart(currentLabel: string, nextLabel: string): void
  /** The current household identity view the RPCs read/write (plan 111). */
  identity: IdentityView
  /** Plan 139: simulate the partner's emailed half landing as a pending draft
      (what the salary-submit Edge Function inserts as the service role). */
  partnerEmailsHalf(month: string, slot: 'a' | 'b', items: { label: string; amount: number }[]): void
  /** Plan 140: the household's attic_plans rows as the cloud holds them. */
  atticPlans: Record<string, unknown>[]
  cvDocuments: Record<string, unknown>[]
  cvThemes: Record<string, unknown>[]
  failCvWrites: boolean
  /** Simulate the partner saving a newer attic plan (bumps the revision). */
  remoteUpdateAtticPlan(mutate: (plan: { items: Record<string, unknown>[] }) => void): void
  /** The household's monthend_items rows as the cloud holds them. */
  monthendItems: Record<string, unknown>[]
  /** Plan 206: the household's Bostadskalkyl scenarios as the cloud holds them. */
  scenarios: Record<string, unknown>[]
  /** Plan 169: the bank feed as the cloud holds it. */
  bank: BankState
}

// Plan 169 bank feed, mocked at the network boundary: the bank_accounts /
// bank_inbox REST tables plus the bank-feed Edge Function (no Enable Banking).
interface BankState {
  accounts: Record<string, unknown>[]
  inbox: Record<string, unknown>[]
  /** Transactions the next successful sync "fetches" into the inbox. */
  feed: Record<string, unknown>[]
  /** When set, sync answers every account with this error instead. */
  syncError: 'consent_expired' | 'bank_unavailable' | null
  /** Every PATCH the client made to bank_inbox. */
  inboxPatches: { ids: string[]; state: string }[]
  syncCalls: number
  /** Plan 170: set when the user has an authenticator app; this is the code it shows. */
  secondFactorCode: string | null
}

// A list the way PostgREST sends it. The total in Content-Range is how the app
// knows that a list is complete (plan 204); without it, the read has failed.
function list(rows: unknown[]) {
  const range = rows.length ? `0-${rows.length - 1}` : '*'
  return {
    json: rows,
    headers: { 'content-range': `${range}/${rows.length}`, 'access-control-expose-headers': 'content-range' },
  }
}

// Seed the auth session and mock the whole Supabase origin. Inserted loan
// parts are recorded and served back on subsequent GETs, so a reload proves
// the real save→read round trip (not just the localStorage write-through
// cache). Everything else reads empty and accepts writes.
//
// Plan 109c additions: banks/mortgages/rate periods join the generic
// sync_apply_rows table map (agreement creation, bank-profile edits, rate
// periods all go through the same outbox RPC as loan parts), plus two
// hand-written mocks for the atomic bank-change/revert RPCs
// (sync_change_mortgage_bank / sync_revert_mortgage_bank_change) that mirror
// the real migration's request/response contract
// (supabase/migrations/20260716100000_mortgage_agreement_lifecycle.sql) —
// archive-then-insert for a switch, delete-then-reactivate for a revert.
async function mockBackend(page: Page): Promise<Backend> {
  const parts: Record<string, unknown>[] = []
  const payments: Record<string, unknown>[] = []
  const banks: Record<string, unknown>[] = []
  const mortgages: Record<string, unknown>[] = []
  const periods: Record<string, unknown>[] = []
  const monthendItems: Record<string, unknown>[] = []
  const scenarios: Record<string, unknown>[] = []
  const salaryRows: Record<string, unknown>[] = []
  const salaryDrafts: Record<string, unknown>[] = []
  // Plan 172: written only by the (mocked) SECURITY DEFINER RPCs, like the real table.
  const transferConfirmations: Record<string, unknown>[] = []
  const atticPlans: Record<string, unknown>[] = []
  const cvDocuments: Record<string, unknown>[] = []
  const cvThemes: Record<string, unknown>[] = []
  const bank: BankState = { accounts: [], inbox: [], feed: [], syncError: null, inboxPatches: [], syncCalls: 0, secondFactorCode: null }
  const resources: Record<string, Record<string, unknown>[]> = {
    salary_submissions: salaryRows,
    salary_submission_drafts: salaryDrafts,
    salary_transfer_confirmations: transferConfirmations,
    mortgage_loan_parts: parts,
    mortgage_payments: payments,
    mortgage_banks: banks,
    mortgages,
    mortgage_rate_periods: periods,
    monthend_items: monthendItems,
    monthend_payments: [],
    monthend_transfer_confirmations: [],
    scenarios,
    attic_plans: atticPlans,
    cv_documents: cvDocuments,
    cv_themes: cvThemes,
    bank_accounts: bank.accounts,
    house_items: [],
  }
  const receipts = new Map<string, unknown>()
  const PERSON_A = '11111111-1111-4111-8111-111111111111'
  const PERSON_B = '22222222-2222-4222-8222-222222222222'
  // private.finalize_salary_month: with both halves pending, write the month's
  // salary_submissions row and clear the drafts (zero total stays pending).
  const finalizeSalaryMonth = (month: string, at: string): 'pending' | 'zero_total' | 'finalized' => {
    const halves = salaryDrafts.filter((d) => d.month === month)
    if (halves.length < 2) return 'pending'
    const sum = (slot: string) => halves.filter((d) => d.slot === slot)
      .flatMap((d) => d.income_items as { amount: number }[]).reduce((t, i) => t + i.amount, 0)
    const incomeA = sum('a'), incomeB = sum('b')
    if (incomeA + incomeB <= 0) return 'zero_total'
    const nameOf = (slot: 'a' | 'b') => backend.identity.people.find((p) => p.slot === slot)?.display_name ?? null
    salaryRows.push({
      id: `sub-${month}`, created_at: at, updated_at: at, revision: 1, month,
      person_a_name: nameOf('a'), person_b_name: nameOf('b'), income_a: incomeA, income_b: incomeB,
      transfer_from: incomeA >= incomeB ? 'a' : 'b', transfer_to: incomeA >= incomeB ? 'b' : 'a',
      transfer_amount: Math.abs(incomeA - incomeB) / 2, equal_share: (incomeA + incomeB) / 2, note: null,
      income_items: halves.flatMap((d) => (d.income_items as { label: string; amount: number }[])
        .map((i) => ({ owner: d.slot, label: i.label, amount: i.amount }))),
    })
    for (let i = salaryDrafts.length - 1; i >= 0; i--) if (salaryDrafts[i].month === month) salaryDrafts.splice(i, 1)
    // private.request_salary_transfer_confirmation: only when something is to be transferred.
    if (Math.abs(incomeA - incomeB) / 2 >= 0.5) {
      transferConfirmations.push({
        submission_id: `sub-${month}`, requested_at: at, confirmed_at: null,
        confirmed_from: null, confirmed_amount: null, confirmed_via: null,
      })
    }
    return 'finalized'
  }
  const backend: Backend = {
    failInserts: false,
    remoteUpdatePart(currentLabel, nextLabel) {
      const part = parts.find((row) => row.label === currentLabel)
      if (!part) throw new Error(`Missing mocked loan part: ${currentLabel}`)
      part.label = nextLabel
      part.revision = Number(part.revision) + 1
    },
    // Starts as a provisioned-but-unconfigured household (people: []), which is
    // what household_identity() returns before "Personer i hushållet" is saved.
    identity: { household_id: HH_UUID, my_person_id: null, my_profile_name: null, people: [] },
    atticPlans,
    cvDocuments,
    cvThemes,
    monthendItems,
    scenarios,
    bank,
    failCvWrites: false,
    remoteUpdateAtticPlan(mutate) {
      const row = atticPlans[0]
      if (!row) throw new Error('No mocked attic plan to update')
      const plan = structuredClone(row.plan) as { items: Record<string, unknown>[] }
      mutate(plan)
      row.plan = plan
      row.revision = Number(row.revision) + 1
    },
    partnerEmailsHalf(month, slot, items) {
      salaryDrafts.push({
        month, slot, income_items: items, note: null, submitted_via: 'email',
        updated_at: new Date().toISOString(),
      })
      finalizeSalaryMonth(month, new Date().toISOString())
    },
  }

  await page.addInitScript(
    ([key, session]) => window.localStorage.setItem(key, session),
    [AUTH_STORAGE_KEY, fakeSession()] as const,
  )

  await page.route(`${SUPABASE}/**`, async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    // Plan 170: with an authenticator app, a session that hasn't entered a code is
    // refused by the function, and sees and changes no inbox rows, without an error.
    const needsCode = bank.secondFactorCode !== null && req.headers().authorization !== `Bearer ${JSON.parse(fakeSession('aal2')).access_token}`
    if (path === '/functions/v1/bank-feed' && req.method() === 'POST' && needsCode) {
      return route.fulfill({ status: 403, json: { error: 'mfa_required' } })
    }
    if (path === '/rest/v1/bank_inbox' && needsCode) {
      return route.fulfill(req.method() === 'GET' ? list([]) : { status: 204, body: '' })
    }
    // Plan 169: the bank-feed Edge Function. Only `sync` is exercised here.
    if (path === '/functions/v1/bank-feed' && req.method() === 'POST') {
      const body = req.postDataJSON() as { action?: string }
      if (body.action !== 'sync') return route.fulfill({ status: 400, json: { error: 'bad_request' } })
      bank.syncCalls++
      const results = bank.accounts.map((a) => ({
        id: a.id, inserted: 0, pending: 0, skipped: 0,
        ...(bank.syncError ? { error: bank.syncError } : {}),
      }))
      if (!bank.syncError && bank.accounts[0]) {
        for (const tx of bank.feed) {
          bank.inbox.push({ account_id: bank.accounts[0].id, state: 'new', ...tx })
        }
        results[0].inserted = bank.feed.length
        bank.feed = []
        bank.accounts[0].last_sync_at = new Date().toISOString()
      }
      return route.fulfill({ json: { accounts: results } })
    }
    // Riksbank proxy is best-effort in the app — a 503 quietly drops the card.
    if (path.startsWith('/functions/')) return route.fulfill({ status: 503, body: '' })
    if (path === '/rest/v1/rpc/claim_household') return route.fulfill({ json: 'hh-e2e' })
    // Defensive: the seeded session shouldn't trigger auth traffic, but if a
    // future supabase-js version phones home, don't let it hang the test.
    if (path === '/auth/v1/user') {
      const factors = bank.secondFactorCode === null ? undefined
        : [{ id: 'factor-e2e', factor_type: 'totp', status: 'verified', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }]
      return route.fulfill({ json: { ...JSON.parse(fakeSession()).user, factors } })
    }
    if (path === '/auth/v1/factors/factor-e2e/challenge') return route.fulfill({ json: { id: 'challenge-e2e', type: 'totp', expires_at: 4102444800 } })
    if (path === '/auth/v1/factors/factor-e2e/verify') {
      return (req.postDataJSON() as { code: string }).code === bank.secondFactorCode
        ? route.fulfill({ json: JSON.parse(fakeSession('aal2')) })
        : route.fulfill({ status: 422, json: { code: 422, error_code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' } })
    }
    if (path.startsWith('/auth/')) return route.fulfill({ json: {} })
    if (path === '/rest/v1/bank_inbox') {
      if (req.method() === 'GET') {
        const wanted = new URL(req.url()).searchParams.get('state')
        return route.fulfill(list(bank.inbox.filter((r) => !wanted || wanted === `eq.${String(r.state)}`)))
      }
      if (req.method() === 'PATCH') {
        const raw = new URL(req.url()).searchParams.get('id') ?? ''
        const ids = raw.replace(/^in\.\(|\)$/g, '').split(',').map((v) => v.replace(/"/g, ''))
        const { state } = req.postDataJSON() as { state: string }
        // Only rows in the state the client expects: undecided ones to decide, decided ones to undo.
        const from = new URL(req.url()).searchParams.get('state') ?? ''
        bank.inboxPatches.push({ ids, state })
        for (const row of bank.inbox) if (ids.includes(String(row.id)) && from.includes(String(row.state))) row.state = state
        return route.fulfill({ status: 204, body: '' })
      }
    }
    if (path === '/rest/v1/rpc/sync_apply_rows' && req.method() === 'POST') {
      if (backend.failInserts) return route.abort('failed')
      const body = req.postDataJSON() as {
        p_operation_id: string
        p_resource: string
        p_rows: Record<string, unknown>[]
        p_expected_revisions: Record<string, number | null>
        p_seed: boolean
      }
      const prior = receipts.get(body.p_operation_id)
      if (prior) return route.fulfill({ json: prior })
      const collection = resources[body.p_resource]
      if (!collection) return route.fulfill({ status: 400, json: {} })
      const current = Object.fromEntries(body.p_rows.map((row) => {
        const existing = collection.find((entry) => entry.id === row.id)
        return [`${body.p_resource}:${String(row.id)}`, existing ? Number(existing.revision) : null]
      }))
      const conflict = Object.entries(current).some(([key, revision]) =>
        !(body.p_seed && revision !== null) && body.p_expected_revisions[key] !== revision)
      if (conflict) return route.fulfill({ json: { status: 'conflict', revisions: current } })
      const revisions: Record<string, number> = {}
      for (const row of body.p_rows) {
        const index = collection.findIndex((entry) => entry.id === row.id)
        const revision = index < 0 ? 1 : Number(collection[index].revision) + 1
        // The real sync_apply_rows UPDATE only assigns the keys present in the
        // payload (mortgage-store.ts's NULLABLE_EXPLICIT comment) — an omitted
        // nullable column (e.g. a part edit that never threads mortgage_id
        // through) leaves the DB value untouched. Merge onto the existing row
        // rather than replacing it, or an update would silently null out any
        // column the client didn't resend.
        const saved = index < 0 ? { ...row, revision } : { ...collection[index], ...row, revision }
        if (index < 0) collection.push(saved); else if (!body.p_seed) collection[index] = saved
        revisions[`${body.p_resource}:${String(row.id)}`] = index >= 0 && body.p_seed
          ? Number(collection[index].revision) : revision
      }
      const response = { status: 'applied', revisions }
      receipts.set(body.p_operation_id, response)
      return route.fulfill({ json: response })
    }
    // Plan 149 sync_delete_rows (attic_plans arm of
    // supabase/migrations/20261126100000_attic_plans_delete.sql): revision-
    // checked delete, receipt-backed, each deleted id acknowledged as null.
    // The server-side tombstone ledger is not modelled — the row simply goes.
    if (path === '/rest/v1/rpc/sync_delete_rows' && req.method() === 'POST') {
      if (backend.failInserts) return route.abort('failed')
      const body = req.postDataJSON() as {
        p_operation_id: string
        p_resource: string
        p_ids: string[]
        p_expected_revisions: Record<string, number | null>
      }
      const prior = receipts.get(body.p_operation_id)
      if (prior) return route.fulfill({ json: prior })
      const collection = resources[body.p_resource]
      if (!collection) return route.fulfill({ status: 400, json: { code: '22023', message: 'unsupported resource' } })
      const current = Object.fromEntries(body.p_ids.map((id) => {
        const existing = collection.find((entry) => entry.id === id)
        return [`${body.p_resource}:${id}`, existing ? Number(existing.revision) : null]
      }))
      if (Object.entries(current).some(([key, revision]) => body.p_expected_revisions[key] !== revision)) {
        return route.fulfill({ json: { status: 'conflict', revisions: current } })
      }
      for (const id of body.p_ids) {
        const index = collection.findIndex((entry) => entry.id === id)
        if (index >= 0) collection.splice(index, 1)
      }
      const response = {
        status: 'applied',
        revisions: Object.fromEntries(body.p_ids.map((id) => [`${body.p_resource}:${id}`, null])),
      }
      receipts.set(body.p_operation_id, response)
      return route.fulfill({ json: response })
    }
    // How many purchases the other person has left to sort: none.
    if (path === '/rest/v1/rpc/bank_left_to_sort') return route.fulfill({ json: {} })
    // Settling: the payment and its items in one step, mirroring sync_settle_items.
    if (path === '/rest/v1/rpc/sync_settle_items' && req.method() === 'POST') {
      const body = req.postDataJSON() as { p_operation_id: string; p_payment: { id: string; item_ids: string[] }; p_expected_revisions: Record<string, number | null> }
      const prior = receipts.get(body.p_operation_id)
      if (prior) return route.fulfill({ json: prior })
      const rows = monthendItems.filter((row) => body.p_payment.item_ids.includes(String(row.id)))
      const current = Object.fromEntries(rows.map((row) => [`monthend_items:${String(row.id)}`, Number(row.revision)]))
      if (rows.some((row) => row.paid) || Object.entries(current).some(([key, revision]) => body.p_expected_revisions[key] !== revision)) {
        return route.fulfill({ json: { status: 'conflict', revisions: current } })
      }
      resources.monthend_payments.push({ created_at: new Date().toISOString(), ...body.p_payment, revision: 1 })
      const revisions: Record<string, number> = { [`monthend_payments:${body.p_payment.id}`]: 1 }
      for (const row of rows) {
        Object.assign(row, { paid: true, payment_id: body.p_payment.id, revision: Number(row.revision) + 1 })
        revisions[`monthend_items:${String(row.id)}`] = Number(row.revision)
      }
      resources.monthend_transfer_confirmations.push({ payment_id: body.p_payment.id, requested_at: new Date().toISOString(), confirmed_at: null, confirmed_from: null, confirmed_amount: null })
      const response = { status: 'applied', revisions }
      receipts.set(body.p_operation_id, response)
      return route.fulfill({ json: response })
    }
    // The one who pays says that the transfer is made.
    if (path === '/rest/v1/rpc/confirm_monthend_transfer' && req.method() === 'POST') {
      const body = req.postDataJSON() as { p_payment_id: string; p_expected_from: string; p_expected_amount: number }
      const paid = resources.monthend_payments.find((row) => row.id === body.p_payment_id)
      if (!paid) return route.fulfill({ status: 400, json: { code: 'P0002', message: 'no settlement' } })
      if (paid.from_person !== body.p_expected_from || paid.amount !== body.p_expected_amount) return route.fulfill({ status: 400, json: { code: '40001', message: 'changed' } })
      const confirmed_at = new Date().toISOString()
      Object.assign(resources.monthend_transfer_confirmations.find((row) => row.payment_id === paid.id)!, { confirmed_at, confirmed_from: paid.from_person, confirmed_amount: paid.amount })
      return route.fulfill({ json: { status: 'confirmed', confirmed_at } })
    }
    // Atomic bank change: archive the old agreement and insert the new
    // agreement + parts in one step, mirroring sync_change_mortgage_bank.
    if (path === '/rest/v1/rpc/sync_change_mortgage_bank' && req.method() === 'POST') {
      const body = req.postDataJSON() as {
        p_operation_id: string
        p_old_mortgage_id: string
        p_expected_old_revision: number | null
        p_new_mortgage: { id: string; label: string; bank_id: string }
        p_new_parts: Array<{ id: string; label: string; balance: number; planned_amortization?: number | null }>
        p_effective_date: string
      }
      const prior = receipts.get(body.p_operation_id)
      if (prior) return route.fulfill({ json: prior })
      const oldRow = mortgages.find((m) => m.id === body.p_old_mortgage_id)
      const oldRevision = oldRow ? Number(oldRow.revision) : null
      if (!oldRow || oldRow.archived || oldRevision !== body.p_expected_old_revision) {
        return route.fulfill({
          json: { status: 'conflict', revisions: { [`mortgages:${body.p_old_mortgage_id}`]: oldRevision } },
        })
      }
      oldRow.archived = true
      oldRow.end_date = body.p_effective_date
      oldRow.revision = oldRevision + 1
      const newMortgage: Record<string, unknown> = {
        id: body.p_new_mortgage.id, bank_id: body.p_new_mortgage.bank_id, label: body.p_new_mortgage.label,
        start_date: body.p_effective_date, archived: false, end_date: null,
        revision: 1, created_at: new Date().toISOString(),
      }
      mortgages.push(newMortgage)
      const newParts = body.p_new_parts.map((part) => ({
        id: part.id, label: part.label, loan_number: '',
        start_balance: part.balance, start_date: body.p_effective_date, archived: false,
        mortgage_id: newMortgage.id, original_balance: part.balance, original_date: body.p_effective_date,
        planned_amortization: part.planned_amortization ?? null,
        planned_amortization_start: part.planned_amortization != null ? body.p_effective_date : null,
        planned_amortization_end: null, revision: 1, created_at: new Date().toISOString(),
      }))
      parts.push(...newParts)
      const revisions: Record<string, number | null> = {
        [`mortgages:${oldRow.id}`]: Number(oldRow.revision),
        [`mortgages:${newMortgage.id}`]: 1,
      }
      for (const p of newParts) revisions[`mortgage_loan_parts:${p.id}`] = 1
      const response = { status: 'applied', mortgage: newMortgage, old_mortgage: oldRow, parts: newParts, revisions }
      receipts.set(body.p_operation_id, response)
      return route.fulfill({ json: response })
    }
    // Ångra bankbyte: delete the pristine new agreement + its parts and
    // reactivate the predecessor, mirroring sync_revert_mortgage_bank_change.
    if (path === '/rest/v1/rpc/sync_revert_mortgage_bank_change' && req.method() === 'POST') {
      const body = req.postDataJSON() as {
        p_operation_id: string
        p_mortgage_id: string
        p_expected_revisions: Record<string, number | null>
      }
      const prior = receipts.get(body.p_operation_id)
      if (prior) return route.fulfill({ json: prior })
      const target = mortgages.find((m) => m.id === body.p_mortgage_id)
      if (!target) {
        return route.fulfill({ json: { status: 'conflict', revisions: { [`mortgages:${body.p_mortgage_id}`]: null } } })
      }
      const previous = mortgages.find((m) =>
        m.id !== target.id && m.archived && (m.end_date ?? null) === (target.start_date ?? null))
      if (!previous) return route.fulfill({ status: 400, json: {} })
      const partIds = parts.filter((p) => p.mortgage_id === target.id).map((p) => String(p.id))
      const current: Record<string, number | null> = {
        [`mortgages:${target.id}`]: Number(target.revision),
        [`mortgages:${previous.id}`]: Number(previous.revision),
      }
      for (const id of partIds) {
        const p = parts.find((row) => row.id === id)
        current[`mortgage_loan_parts:${id}`] = p ? Number(p.revision) : null
      }
      const mismatch = Object.entries(current).some(([key, rev]) => body.p_expected_revisions[key] !== rev)
      if (mismatch) return route.fulfill({ json: { status: 'conflict', revisions: current } })
      for (const id of partIds) {
        const index = parts.findIndex((p) => p.id === id)
        if (index >= 0) parts.splice(index, 1)
      }
      const targetIndex = mortgages.findIndex((m) => m.id === target.id)
      if (targetIndex >= 0) mortgages.splice(targetIndex, 1)
      previous.archived = false
      previous.end_date = null
      previous.revision = Number(previous.revision) + 1
      const revisions: Record<string, number | null> = {
        [`mortgages:${target.id}`]: null, [`mortgages:${previous.id}`]: Number(previous.revision),
      }
      for (const id of partIds) revisions[`mortgage_loan_parts:${id}`] = null
      const response = { status: 'applied', mortgage: previous, revisions }
      receipts.set(body.p_operation_id, response)
      return route.fulfill({ json: response })
    }
    // Plan 139 save_salary_half: upsert one half; the second half finalizes the
    // month into a salary_submissions row (same maths as private.finalize_salary_month).
    if ((path === '/rest/v1/rpc/save_cv_document' || path === '/rest/v1/rpc/save_cv_theme') && req.method() === 'POST') {
      if (backend.failCvWrites) return route.fulfill({ status: 503, json: { message: 'CV storage unavailable' } })
      const { p_id: id, p_expected_revision: expected, p_owner_id: owner_id, p_payload: payload } = req.postDataJSON() as {
        p_id: string
        p_expected_revision: number
        p_owner_id: string
        p_payload: Record<string, unknown>
      }
      const collection = path.endsWith('document') ? cvDocuments : cvThemes
      const row = collection.find((item) => item.id === id && item.owner_id === owner_id)
      if ((row?.revision ?? 0) !== expected) {
        return route.fulfill({ status: 400, json: { code: 'CV409', message: 'CV revision conflict' } })
      }
      if (row) Object.assign(row, { payload, revision: expected + 1 })
      else collection.push({ id, owner_id, payload, revision: 1 })
      return route.fulfill({ json: expected + 1 })
    }
    // Revision-checked hard delete; a missing row is a successful no-op.
    if ((path === '/rest/v1/rpc/delete_cv_document' || path === '/rest/v1/rpc/delete_cv_theme') && req.method() === 'POST') {
      if (backend.failCvWrites) return route.fulfill({ status: 503, json: { message: 'CV storage unavailable' } })
      const { p_id: id, p_expected_revision: expected, p_owner_id: owner_id } = req.postDataJSON() as {
        p_id: string
        p_expected_revision: number
        p_owner_id: string
      }
      const collection = path.endsWith('document') ? cvDocuments : cvThemes
      const index = collection.findIndex((item) => item.id === id && item.owner_id === owner_id)
      if (index >= 0) {
        if (collection[index].revision !== expected) {
          return route.fulfill({ status: 400, json: { code: 'CV409', message: 'CV revision conflict' } })
        }
        collection.splice(index, 1)
      }
      return route.fulfill({ status: 204, body: '' })
    }
    if (path === '/rest/v1/rpc/save_salary_half' && req.method() === 'POST') {
      const b = req.postDataJSON() as {
        p_month: string; p_slot: 'a' | 'b'; p_items: { label: string; amount: number }[]
        p_note: string | null; p_expected_updated_at: string | null
      }
      if (salaryRows.some((r) => r.month === b.p_month)) return route.fulfill({ json: { status: 'already_logged' } })
      const updatedAt = new Date().toISOString()
      const at = salaryDrafts.findIndex((d) => d.month === b.p_month && d.slot === b.p_slot)
      const draft = {
        month: b.p_month, slot: b.p_slot, income_items: b.p_items, note: b.p_note,
        submitted_via: 'app', updated_at: updatedAt,
      }
      if (at >= 0) salaryDrafts[at] = draft; else salaryDrafts.push(draft)
      const outcome = finalizeSalaryMonth(b.p_month, updatedAt)
      return route.fulfill({ json: outcome === 'pending' ? { status: 'pending', updated_at: updatedAt }
        : outcome === 'zero_total' ? { status: 'zero_total', updated_at: updatedAt }
        : { status: 'finalized', updated_at: null } })
    }
    // ── Plan 172 transfer confirmation RPCs (payer rule: Alex = slot a) ──
    if (path === '/rest/v1/rpc/confirm_salary_transfer' && req.method() === 'POST') {
      const b = req.postDataJSON() as { p_submission_id: string; p_expected_from: string; p_expected_amount: number }
      const sub = salaryRows.find((r) => r.id === b.p_submission_id)
      if (!sub) return route.fulfill({ status: 400, json: { code: '22023', message: 'unknown submission' } })
      if (sub.transfer_from !== b.p_expected_from || sub.transfer_amount !== b.p_expected_amount) {
        return route.fulfill({ status: 400, json: { code: '40001', message: 'the transfer changed' } })
      }
      const at = transferConfirmations.findIndex((c) => c.submission_id === b.p_submission_id)
      const prior = at >= 0 ? transferConfirmations[at] : null
      if (prior?.confirmed_at && prior.confirmed_from === b.p_expected_from && prior.confirmed_amount === b.p_expected_amount) {
        return route.fulfill({ json: { status: 'already_confirmed', confirmed_at: prior.confirmed_at } })
      }
      const confirmedAt = new Date().toISOString()
      const next = {
        submission_id: b.p_submission_id, requested_at: prior?.requested_at ?? null, confirmed_at: confirmedAt,
        confirmed_from: b.p_expected_from, confirmed_amount: b.p_expected_amount, confirmed_via: 'app',
      }
      if (at >= 0) transferConfirmations[at] = next; else transferConfirmations.push(next)
      return route.fulfill({ json: { status: 'confirmed', confirmed_at: confirmedAt } })
    }
    if (path === '/rest/v1/rpc/undo_salary_transfer_confirmation' && req.method() === 'POST') {
      const b = req.postDataJSON() as { p_submission_id: string }
      const row = transferConfirmations.find((c) => c.submission_id === b.p_submission_id)
      if (!row?.confirmed_at) return route.fulfill({ json: 'not_confirmed' })
      Object.assign(row, { confirmed_at: null, confirmed_from: null, confirmed_amount: null, confirmed_via: null })
      return route.fulfill({ json: 'undone' })
    }
    if (path === '/rest/v1/rpc/request_salary_transfer_email' && req.method() === 'POST') {
      return route.fulfill({ json: 'queued' })
    }
    // ── Plan 111 identity RPCs (stateful, keyed to the seeded household) ──
    if (path === '/rest/v1/rpc/household_identity' && req.method() === 'POST') {
      // SQL NULL (no household) reads as an unusable envelope on the client; a
      // configured household returns its full view.
      return route.fulfill({ json: backend.identity.household_id ? backend.identity : null })
    }
    if (path === '/rest/v1/rpc/assign_household_people' && req.method() === 'POST') {
      const b = req.postDataJSON() as Record<string, string | null>
      const nameFor = (email: string | null, slot: 'a' | 'b') =>
        email === 'e2e@local.test' ? (backend.identity.my_profile_name ?? email) : (email ?? `Person ${slot.toUpperCase()}`)
      backend.identity.household_id = HH_UUID
      backend.identity.people = [
        { id: PERSON_A, slot: 'a', display_name: nameFor(b.p_slot_a_email, 'a'), assigned_email: b.p_slot_a_email ?? null },
        { id: PERSON_B, slot: 'b', display_name: nameFor(b.p_slot_b_email, 'b'), assigned_email: b.p_slot_b_email ?? null },
      ]
      // "Du" is the slot carrying the signed-in account's own email.
      backend.identity.my_person_id = b.p_slot_a_email === 'e2e@local.test' ? PERSON_A
        : b.p_slot_b_email === 'e2e@local.test' ? PERSON_B : null
      return route.fulfill({ json: backend.identity })
    }
    if (path === '/rest/v1/rpc/set_my_profile_name' && req.method() === 'POST') {
      const b = req.postDataJSON() as { p_name: string | null }
      backend.identity.my_profile_name = b.p_name
      backend.identity.people = backend.identity.people.map((p) =>
        p.assigned_email === 'e2e@local.test' ? { ...p, display_name: b.p_name ?? 'e2e@local.test' } : p)
      return route.fulfill({ json: null })
    }
    if (path === '/rest/v1/rpc/household_roster' && req.method() === 'POST') {
      const mine = backend.identity.people.find((p) => p.assigned_email === 'e2e@local.test')
      return route.fulfill({ json: [{
        user_id: 'user-e2e', role: 'owner', email: 'e2e@local.test',
        display_name: backend.identity.my_profile_name ?? 'e2e@local.test', slot: mine?.slot ?? null,
      }] })
    }
    if (resources[path.slice('/rest/v1/'.length)] && req.method() === 'GET') {
      return route.fulfill(list(resources[path.slice('/rest/v1/'.length)]))
    }
    if (path.startsWith('/rest/')) {
      if (req.method() === 'GET') return route.fulfill(list([]))
      return route.fulfill({ status: 201, body: '' })
    }
    return route.fulfill({ status: 404, body: '' })
  })

  return backend
}

// Collect uncaught page exceptions (incl. unhandled promise rejections) — the
// pre-#237 bug's signature. Asserted empty at the end of every test.
function trackPageErrors(page: Page): Error[] {
  const errors: Error[] = []
  page.on('pageerror', (e) => errors.push(e))
  return errors
}

// Every tool dialog is a <dialog class="bk-dialog"> in the DOM — [open]
// selects the one showModal() actually opened. Plan 109c can still have two
// native <dialog>s open at once (editing an archived part from inside Tidigare
// avtal opens PartDialog on top of the still-open history dialog), so a plain
// hasText filter is unreliable — a trigger button's own text can match a filter
// meant for the dialog it opens. Filter by the dialog's <h3 class="dialog-title">
// HEADING instead — exactly one per dialog, so a substring match against just
// that element is unambiguous. (Plan 127 removed the rate-period case: the rate
// actions now close PartDialog and open the one standalone PeriodDialog.)
function dialogWithHeading(page: Page, heading: string) {
  return page.locator('dialog.bk-dialog[open]').filter({ has: page.locator('.dialog-title', { hasText: heading }) })
}

// BankPicker's <select> is wrapped by FormField's `<label><span>Bank</span>
// <select>…</select></label>`. Its computed accessible name is "Bank" PLUS the
// currently selected option's own text (the label wraps the control, and a
// <select>'s rendered option is real DOM text), so getByLabel('Bank') never
// matches a stable, exact string. Target the field structurally instead: the
// <label> whose caption <span> is exactly "Bank".
function bankSelect(dialog: import('@playwright/test').Locator) {
  return dialog.locator('label.form-field:has(span:text-is("Bank")) select')
}

// Plan 109c — a mortgage agreement is the parent of the loan parts; the first
// empty-hero action creates it (label/start date + a bank) before any loan
// part can be added. The picker only offers "Egen bank…" in a fresh household
// (no catalogue rows are seeded and no household bank exists yet).
async function createAgreement(page: Page, opts: { label?: string; bankLabel?: string } = {}) {
  await page.locator('.empty-hero').getByRole('button', { name: 'Skapa bolåneavtal' }).click()
  const dialog = dialogWithHeading(page, 'Skapa bolåneavtal')
  await expect(dialog.getByRole('heading', { name: 'Skapa bolåneavtal', exact: false })).toBeVisible()
  if (opts.label) await dialog.getByLabel('Namn').fill(opts.label)
  await bankSelect(dialog).selectOption({ label: 'Egen bank…' })
  await dialog.getByLabel('Bankens namn').fill(opts.bankLabel ?? 'E2E Bank')
  await dialog.getByRole('button', { name: 'Skapa' }).click()
  await expect(dialog).not.toBeVisible()
}

async function openAddLoanPartDialog(page: Page) {
  // Fresh household → the empty-hero is the entry point, but a loan part now
  // requires an agreement to exist first (plan 109c).
  await createAgreement(page)
  await page.locator('.empty-hero').getByRole('button', { name: '+ Lägg till lånedel' }).click()
  const dialog = page.locator('dialog.bk-dialog[open]')
  await expect(dialog.getByRole('heading', { name: 'Lägg till lånedel' })).toBeVisible()
  return dialog
}

// Adds the FIRST loan part of a freshly created (empty) agreement — the
// empty-hero's "+ Lägg till lånedel" CTA, same dialog as openAddLoanPartDialog
// uses but without also creating the agreement (the caller already did that).
async function addFirstLoanPart(page: Page, label: string, startBalance: string) {
  await page.locator('.empty-hero').getByRole('button', { name: '+ Lägg till lånedel' }).click()
  const dialog = page.locator('dialog.bk-dialog[open]')
  await expect(dialog.getByRole('heading', { name: 'Lägg till lånedel' })).toBeVisible()
  await dialog.getByLabel('Namn', { exact: true }).fill(label)
  await dialog.getByLabel('Startsaldo').fill(startBalance)
  await dialog.getByRole('button', { name: 'Spara', exact: true }).click()
  await expect(dialog).not.toBeVisible()
}

// Bolånekoll's views are in the address. Changing it doesn't reload the page.
const showView = (page: Page, view: 'overview' | 'payments' | 'loan') => page.goto(`/#/bolanekoll?view=${view}`)

/** Picks a row in one of Bolånekoll's menus: "Lägg till" or "Avtal …". */
async function choose(page: Page, menu: string, item: string) {
  await page.getByRole('button', { name: menu, exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

/** A loan part is edited from the panel behind its line in Loan & rates. */
async function editPart(page: Page, label: string) {
  await showView(page, 'loan')
  await page.locator('.lt', { hasText: label }).locator('.lt-who').click()
  await page.locator('dialog.bk-explain[open]').getByRole('button', { name: 'Redigera', exact: true }).click()
}

// Drives the Byt bank wizard end to end (Bank → Lånedelar → Granska →
// Bekräfta) to a brand-new custom bank, optionally renaming the (single)
// copied draft loan part. Assumes no total mismatch (default balances), so
// the sum-mismatch acknowledgement checkbox never appears.
async function switchBank(page: Page, opts: { newAgreementLabel: string; newBankLabel: string; renameDraft?: string }) {
  await showView(page, 'loan')
  await choose(page, 'Avtal …', 'Byt bank')
  const dialog = dialogWithHeading(page, 'Byt bank')
  await expect(dialog.getByRole('heading', { name: 'Byt bank', exact: false })).toBeVisible()
  await dialog.getByLabel('Namn på nytt avtal').fill(opts.newAgreementLabel)
  await bankSelect(dialog).selectOption({ label: 'Egen bank…' })
  await dialog.getByLabel('Bankens namn').fill(opts.newBankLabel)
  await dialog.getByRole('button', { name: 'Nästa' }).click() // → step 2, Lånedelar
  // exact: true — a substring match also catches the draft's "Ta bort lånedel" button.
  if (opts.renameDraft) await dialog.getByLabel('Lånedel', { exact: true }).fill(opts.renameDraft)
  await dialog.getByRole('button', { name: 'Nästa' }).click() // → step 3, Granska
  await dialog.getByRole('button', { name: 'Nästa' }).click() // → step 4, Bekräfta
  await dialog.getByRole('button', { name: 'Byt bank' }).click() // atomic confirm
  await expect(dialog).not.toBeVisible()
}

test('a saved loan part survives a real reload (save → cloud → re-read)', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  await page.goto('/#/bolanekoll')

  const dialog = await openAddLoanPartDialog(page)
  await dialog.getByLabel('Namn', { exact: true }).fill('E2E Testlån')
  await dialog.getByLabel('Startsaldo').fill('1000000')
  await dialog.getByRole('button', { name: 'Spara', exact: true }).click()

  await expect(page.locator('.bk-toast.show')).toHaveText('Lånedel tillagd.')
  await expect(dialog).not.toBeVisible()
  await showView(page, 'loan')
  await expect(page.locator('.ld-name', { hasText: 'E2E Testlån' })).toBeVisible()

  // page.reload(), NOT a same-hash page.goto — that's a same-document nav and
  // wouldn't actually reload (project_web_landmines.md). The row must come back
  // from the (mocked) backend read on a cold mount.
  await page.reload()
  await expect(page.locator('.ld-name', { hasText: 'E2E Testlån' })).toBeVisible()

  expect(errors).toEqual([])
})

for (const [name, viewport] of [['computer', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  // It used to be measured against the page: after a scroll it flew in from
  // hundreds of pixels away.
  test(`the mark of the chosen tab stays in its row while it slides, on a ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await mockBackend(page)
    await page.goto('/#/bolanekoll')
    await createAgreement(page)
    await addFirstLoanPart(page, 'E2E Testlån', '1000000')
    await expect(page.locator('.tool-bar-mark')).toBeVisible()
    const outside = await page.evaluate(async () => {
      const spacer = document.createElement('div')
      spacer.style.cssText = 'height: 3000px'
      document.querySelector('.bk-root')!.append(spacer)
      const row = document.querySelector('.tool-bar-tabs')!
      let worst = 0
      for (const next of [1, 2, 3, 0, 2]) {
        window.scrollTo(0, 700)
        row.querySelectorAll<HTMLElement>('.tool-bar-tab')[next].click()
        for (let frame = 0; frame < 40; frame++) {
          await new Promise(requestAnimationFrame)
          const mark = row.querySelector('.tool-bar-mark')!.getBoundingClientRect()
          const box = row.getBoundingClientRect()
          worst = Math.max(worst, box.top - mark.top, mark.bottom - box.bottom, box.left - mark.left, mark.right - box.right)
        }
      }
      return worst
    })
    expect(outside).toBeLessThanOrEqual(4)
  })
}

test('an extra amortering is one canonical payment and one linked Extra amorteringar row after reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  await page.goto('/#/bolanekoll')

  const partDialog = await openAddLoanPartDialog(page)
  await partDialog.getByLabel('Namn', { exact: true }).fill('E2E amortering')
  await partDialog.getByLabel('Startsaldo').fill('1000000')
  await partDialog.getByRole('button', { name: 'Spara', exact: true }).click()
  await expect(partDialog).not.toBeVisible()

  await choose(page, 'Lägg till', 'Betalning')
  const paymentDialog = page.locator('dialog.bk-dialog[open]')
  await expect(paymentDialog.getByRole('heading', { name: 'Lägg till betalning' })).toBeVisible()
  await paymentDialog.getByLabel('Typ').selectOption('extra_amortization')
  // Same-day rows need the bank's post-amortering Saldo to establish ordering
  // against the origination snapshot. This is the manual entry path that was
  // previously unavailable.
  await paymentDialog.getByLabel('Belopp').fill('20000')
  await paymentDialog.getByLabel('Saldo efteråt (valfritt)').fill('980000')
  await paymentDialog.getByRole('button', { name: 'Spara' }).click()

  await expect(page.locator('.bk-toast.show')).toHaveText('Betalning sparad.')
  await expect(paymentDialog).not.toBeVisible()
  const remainingDebt = page.locator('.own-bank')
  // NumberFlow exposes each rolling digit to the DOM, so visible text is not a
  // stable financial assertion. The canonical current-debt attribute is the
  // exact resolved value used for the Overview's bar.
  await expect(remainingDebt).toHaveAttribute('data-current-debt', '980000')
  const expectInLedger = async () => {
    await showView(page, 'payments')
    await expect(page.locator('#betalningar')).toContainText(/20\s*000 kr/)
    await page.locator('#betalningar').getByRole('radio', { name: 'Extra', exact: true }).click()
    await expect(page.locator('#extra-amorteringar')).toContainText(/20\s*000 kr/)
  }
  await expectInLedger()

  await showView(page, 'overview')
  await page.reload()
  await expect(remainingDebt).toHaveAttribute('data-current-debt', '980000')
  await expectInLedger()
  expect(errors).toEqual([])
})

test('a failed save survives reload and replays after connectivity returns', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  await page.goto('/#/bolanekoll')
  // Create the agreement (a normal, succeeding write) before flipping
  // failInserts — this test is specifically about a loan-part save failing,
  // not about the agreement itself failing to create.
  await createAgreement(page)
  backend.failInserts = true

  await page.locator('.empty-hero').getByRole('button', { name: '+ Lägg till lånedel' }).click()
  const dialog = page.locator('dialog.bk-dialog[open]')
  await expect(dialog.getByRole('heading', { name: 'Lägg till lånedel' })).toBeVisible()
  await dialog.getByLabel('Namn', { exact: true }).fill('Spöklån')
  await dialog.getByRole('button', { name: 'Spara', exact: true }).click()

  // The user must SEE that it is not in the cloud…
  await expect(page.locator('.bk-toast.show')).toHaveText('Lånedel tillagd. Inte sparat i molnet än.')
  // …and the form closes: the row is on this device, and a second Save would
  // add it once more.
  await expect(dialog).toHaveCount(0)
  await showView(page, 'loan')
  await expect(page.locator('.ld-name', { hasText: 'Spöklån' })).toHaveCount(1)
  await expect(page.locator('.persistence-notice')).toContainText('Väntar på anslutning')

  // The queued row is durable and wins the older empty cloud read on reload.
  await page.reload()
  await expect(page.locator('.ld-name', { hasText: 'Spöklån' })).toBeVisible()
  await expect(page.locator('.persistence-notice')).toContainText('Väntar på anslutning')

  // `online` is a retry hint; only the now-successful request confirms the
  // recovery. A queue that passed through waiting/failed keeps a truthful
  // completion message (routine saves stay silent — plan 113).
  backend.failInserts = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.locator('.persistence-notice')).toContainText('Väntande ändringar sparade')
  await page.reload()
  await expect(page.locator('.ld-name', { hasText: 'Spöklån' })).toHaveCount(1)

  expect(errors).toEqual([])
})

test('a stale device can reload the cloud version or keep its own version', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/bolanekoll')

  const addDialog = await openAddLoanPartDialog(page)
  await addDialog.getByLabel('Namn', { exact: true }).fill('Gemensam grund')
  await addDialog.getByRole('button', { name: 'Spara', exact: true }).click()
  await expect(addDialog).not.toBeVisible()

  // This tab loaded revision 1. Another device advances the row to revision 2.
  backend.remoteUpdatePart('Gemensam grund', 'Molnversion')
  await editPart(page, 'Gemensam grund')
  const editDialog = page.locator('dialog.bk-dialog[open]')
  await editDialog.getByLabel('Namn', { exact: true }).fill('Min första version')
  await editDialog.getByRole('button', { name: 'Spara', exact: true }).click()

  await expect(page.locator('.persistence-conflict')).toContainText('Det här ändrades på en annan enhet.')
  await page.getByRole('button', { name: 'Ladda molnversionen' }).click()
  await expect(page.locator('.ld-name', { hasText: 'Molnversion' })).toBeVisible()
  await expect(page.locator('.ld-name', { hasText: 'Min första version' })).toHaveCount(0)

  // Repeat from the now-current revision 2, choosing the local version. The
  // coordinator retries it against revision 3 and the backend issues revision 4.
  backend.remoteUpdatePart('Molnversion', 'Ny molnversion')
  await editPart(page, 'Molnversion')
  const secondEditDialog = page.locator('dialog.bk-dialog[open]')
  await secondEditDialog.getByLabel('Namn', { exact: true }).fill('Behåll min version')
  await secondEditDialog.getByRole('button', { name: 'Spara', exact: true }).click()

  await expect(page.locator('.persistence-conflict')).toBeVisible()
  await page.getByRole('button', { name: 'Behåll min version' }).click()
  await expect(page.locator('.persistence-conflict')).not.toBeVisible()
  await page.reload()
  await expect(page.locator('.ld-name', { hasText: 'Behåll min version' })).toBeVisible()
  await expect(page.locator('.ld-name', { hasText: 'Ny molnversion' })).toHaveCount(0)

  expect(errors).toEqual([])
})

// ── Plan 206 — a scenario is saved once per pause, and never loses the last edit ──

// Opens a saved scenario priced 6 000 000 kr and records the price in every
// scenario save the browser sends from then on.
async function openSavedScenario(page: Page, backend: Backend) {
  backend.scenarios.push({
    id: 'sc-e2e', name: 'Testhuset', saved_at: '2026-07-01T00:00:00.000Z', revision: 1,
    inputs: { newPrice: 6_000_000 }, constants: null,
  })
  const savedPrices: number[] = []
  page.on('request', (request) => {
    if (!request.url().endsWith('/rest/v1/rpc/sync_apply_rows')) return
    const body = request.postDataJSON() as { p_resource: string; p_rows: { inputs: { newPrice: number } }[] }
    if (body.p_resource === 'scenarios') savedPrices.push(body.p_rows[0].inputs.newPrice)
  })
  await page.goto('/#/bostadskalkyl/sc-e2e')
  await expect(page.getByLabel('Bostadens namn')).toHaveValue('Testhuset')
  const price = page.getByRole('textbox', { name: 'Den nya bostadens pris' })
  await expect(price).toHaveValue(/^6\s000\s000$/)
  return { price, savedPrices }
}

const cloudPrice = (backend: Backend) => (backend.scenarios[0].inputs as { newPrice: number }).newPrice

test('Bostadskalkyl: a price changed right before a reload is still there', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  const { price } = await openSavedScenario(page, backend)

  await price.fill('7250000')
  await page.reload() // at once: the pause before saving has not passed

  await expect(price).toHaveValue(/^7\s250\s000$/)
  await expect.poll(() => cloudPrice(backend)).toBe(7_250_000)
  expect(errors).toEqual([])
})

test('Bostadskalkyl: a deleted home that is brought back is still there after a reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  await openSavedScenario(page, backend)
  await page.goto('/#/bostadskalkyl')
  await page.getByRole('button', { name: 'Mer om Testhuset' }).click()
  await page.getByRole('menuitem', { name: 'Ta bort' }).click()
  await expect(page.getByRole('heading', { name: 'Lägg till den första bostaden' })).toBeVisible()
  await expect.poll(() => backend.scenarios.length).toBe(0)

  await page.getByRole('button', { name: 'Ångra' }).click()
  await expect.poll(() => backend.scenarios.map((home) => home.name)).toEqual(['Testhuset'])
  // The database refuses a deleted id for ever, so it comes back with another.
  expect(backend.scenarios[0].id).not.toBe('sc-e2e')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Testhuset', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('Bostadskalkyl: typing a seven-digit price sends one save', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  const { price, savedPrices } = await openSavedScenario(page, backend)

  await price.fill('')
  await price.pressSequentially('7250000')
  await expect.poll(() => cloudPrice(backend)).toBe(7_250_000)
  await page.waitForTimeout(2500) // a second save would have been sent by now
  expect(savedPrices).toEqual([7_250_000])
  expect(errors).toEqual([])
})

// ── Plan 109c — bank change / Ångra bankbyte / history (acceptance criteria) ──

// ── The calculators keep one set of saved values each, in tool_state ──
for (const [tool, path, label, saved, edited] of [
  ['konsultkalkyl', 'konsultkalkyl', 'Timpris', { rate: 1_250, hoursPerWeek: 37.5 }, { rate: 1_300 }],
  ['lonevaxling', 'lonevaxling', 'Din lön före skatt', { grossSalaryMonthly: 72_500, sacrificeMonthly: 4_500 }, { grossSalaryMonthly: 73_000 }],
  ['studentloan', 'student-loan', 'Kvar på lånet', { balance_gbp: 30_500, opportunity_rate_pct: 4.5 }, { balance_gbp: 29_000 }],
] as const) {
  test(`${tool}: a slow read shows no fields, which then have the saved values, and an edit survives a reload`, async ({ page }) => {
    const errors = trackPageErrors(page)
    await mockBackend(page)
    const row = { tool, data: { ...saved } as Record<string, number | string>, revision: 3 }
    let answer = () => {}
    const waiting = new Promise<void>((resolve) => { answer = resolve })
    await page.route(`${SUPABASE}/rest/v1/tool_state?*`, async (route) => {
      await waiting
      await route.fulfill(list([row]))
    })
    await page.route(`${SUPABASE}/rest/v1/rpc/sync_apply_tool_state`, async (route) => {
      row.data = (route.request().postDataJSON() as { p_data: Record<string, number | string> }).p_data
      row.revision++
      await route.fulfill({ json: { status: 'applied', revisions: { [`tool_state:${tool}`]: row.revision } } })
    })
    const [before, after] = [Object.values(saved)[0], Object.values(edited)[0]].map((n) => new RegExp(`^${n.toLocaleString('sv-SE').replace(/\s/g, '\\s')}$`))

    await page.goto(`/#/${path}`)
    const field = page.getByRole('textbox', { name: label, exact: true })
    await expect(page.locator('main').getByRole('status')).toBeVisible()
    await expect(page.locator('main input')).toHaveCount(0)
    answer()
    await expect(field).toHaveValue(before)

    await field.focus()
    await field.fill(String(Object.values(edited)[0]))
    await expect.poll(() => row.data).toMatchObject({ ...saved, ...edited })
    await page.reload()
    await expect(field).toHaveValue(after)

    // The kommun is saved with its tax, and is still chosen after a reload.
    if (tool === 'studentloan') {
      expect(errors).toEqual([])
      return
    }
    const openRates = () => page.getByRole('button', { name: /Så räknar vi/ }).click()
    const kommun = page.getByRole('combobox', { name: 'Din kommun' })
    await openRates()
    await kommun.click()
    await kommun.fill('taby')
    await page.getByRole('option', { name: /^Täby/ }).click()
    await expect.poll(() => row.data.kommun).toBe('0160')
    expect(row.data.municipalTaxPct).toBeLessThan(31)
    await page.reload()
    await openRates()
    await expect(kommun).toHaveValue('Täby')
    expect(errors).toEqual([])
  })
}

test('a bank switch survives reload with clean parts and a missing-rate prompt', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  await page.goto('/#/bolanekoll')

  await createAgreement(page, { label: 'Bolån hos Gamla banken', bankLabel: 'Gamla banken' })
  await addFirstLoanPart(page, 'Del 1', '500000')

  await switchBank(page, {
    newAgreementLabel: 'Bolån hos Nya banken', newBankLabel: 'Nya banken', renameDraft: 'Del 1 (ny bank)',
  })

  await expect(page.locator('.bk-toast.show')).toHaveText(
    'Bankbyte genomfört. Lägg till räntevillkor för de nya lånedelarna.',
  )
  await expect(page.locator('.agreement-name')).toHaveText('Bolån hos Nya banken')
  await expect(page.locator('.agreement-summary h2')).toHaveText('Nya banken')
  // Rates are deliberately never copied — the fresh agreement's part(s) must
  // prompt for räntevillkor instead of silently forecasting at 0 %.
  await showView(page, 'overview')
  await expect(page.locator('.missing-rate-prompt')).toBeVisible()
  await expect(page.getByRole('button', { name: '+ Lägg till räntevillkor: Del 1 (ny bank)' })).toBeVisible()
  await expect(page.locator('.own-bank')).toHaveAttribute('data-current-debt', '500000')
  await showView(page, 'loan')
  await expect(page.locator('.ld-name', { hasText: 'Del 1 (ny bank)' })).toBeVisible()
  // The bank change archives the AGREEMENT, not the old parts, so the ACTIVE
  // ledger scopes by the mortgage link: ONLY the new agreement's part shows and
  // the remaining debt is the new agreement's alone (500 000) — the old
  // agreement's 500 000 is NOT merged in. Before the fix the ledger filtered by
  // the part's own `!archived` flag and rendered both parts / a doubled balance.
  await expect(page.locator('.lt')).toHaveCount(1)
  await expect(page.locator('.lt .ld-name')).toHaveText(/Del 1 \(ny bank\)/)

  await choose(page, 'Avtal …', 'Tidigare avtal')
  const history = dialogWithHeading(page, 'Tidigare avtal')
  await expect(history.locator('.agreement-status.is-closed')).toHaveText('Avslutat')
  await expect(history.locator('.history-detail-bank')).toHaveText('Gamla banken')
  await expect(history.locator('.history-parts')).toContainText('Del 1')
  await history.getByRole('button', { name: 'Stäng' }).click()
  await expect(history).not.toBeVisible()

  // page.reload(), NOT a same-hash page.goto — see project_web_landmines.md.
  await page.reload()

  await expect(page.locator('.agreement-name')).toHaveText('Bolån hos Nya banken')
  await expect(page.locator('.agreement-summary h2')).toHaveText('Nya banken')
  await showView(page, 'overview')
  await expect(page.locator('.missing-rate-prompt')).toBeVisible()
  await expect(page.getByRole('button', { name: '+ Lägg till räntevillkor: Del 1 (ny bank)' })).toBeVisible()

  await showView(page, 'loan')
  await choose(page, 'Avtal …', 'Tidigare avtal')
  const historyAfterReload = dialogWithHeading(page, 'Tidigare avtal')
  await expect(historyAfterReload.locator('.agreement-status.is-closed')).toHaveText('Avslutat')
  await expect(historyAfterReload.locator('.history-detail-bank')).toHaveText('Gamla banken')
  await expect(historyAfterReload.locator('.history-parts')).toContainText('Del 1')

  expect(errors).toEqual([])
})

test('Ångra bankbyte reverts a pristine switch, survives reload, and disappears once the new agreement has a transaction', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  await page.goto('/#/bolanekoll')

  await createAgreement(page, { label: 'Bolån A', bankLabel: 'Bank A' })
  await addFirstLoanPart(page, 'Del 1', '400000')

  await switchBank(page, { newAgreementLabel: 'Bolån B', newBankLabel: 'Bank B', renameDraft: 'Del 1 hos Bank B' })
  await expect(page.locator('.agreement-summary h2')).toHaveText('Bank B')

  await choose(page, 'Avtal …', 'Tidigare avtal')
  const history = dialogWithHeading(page, 'Tidigare avtal')
  await expect(history.getByRole('group', { name: 'Ångra bankbyte' })).toBeVisible()

  await history.getByRole('button', { name: 'Ångra bankbyte' }).click()

  // The revert guard is now a themed ConfirmDialog (plan 91), not a native
  // confirm(): confirm it to fire the RPC.
  const revertConfirm = page.getByRole('dialog', { name: 'Ångra bankbytet?' })
  await revertConfirm.getByRole('button', { name: 'Ångra bankbyte' }).click()

  await expect(page.locator('.bk-toast.show')).toHaveText('Bankbytet ångrades.')
  await expect(history).not.toBeVisible()
  await expect(page.locator('.agreement-name')).toHaveText('Bolån A')
  await expect(page.locator('.agreement-summary h2')).toHaveText('Bank A')

  await page.reload()
  await expect(page.locator('.agreement-name')).toHaveText('Bolån A')
  await expect(page.locator('.agreement-summary h2')).toHaveText('Bank A')

  // Switch again, then record a transaction on the new agreement — Ångra
  // bankbyte must disappear permanently once history exists (plan acceptance).
  await switchBank(page, { newAgreementLabel: 'Bolån C', newBankLabel: 'Bank C', renameDraft: 'Del 1 hos Bank C' })
  await expect(page.locator('.agreement-summary h2')).toHaveText('Bank C')

  await choose(page, 'Lägg till', 'Betalning')
  const paymentDialog = page.locator('dialog.bk-dialog[open]')
  await expect(paymentDialog.getByRole('heading', { name: 'Lägg till betalning' })).toBeVisible()
  await paymentDialog.getByLabel('Typ').selectOption('extra_amortization')
  await paymentDialog.getByLabel('Lånedel').selectOption({ label: 'Del 1 hos Bank C' })
  await paymentDialog.getByLabel('Belopp').fill('5000')
  await paymentDialog.getByLabel('Saldo efteråt (valfritt)').fill('395000')
  await paymentDialog.getByRole('button', { name: 'Spara' }).click()
  await expect(paymentDialog).not.toBeVisible()

  await choose(page, 'Avtal …', 'Tidigare avtal')
  const historyAfterTransaction = dialogWithHeading(page, 'Tidigare avtal')
  await expect(historyAfterTransaction.getByRole('group', { name: 'Ångra bankbyte' })).toHaveCount(0)

  expect(errors).toEqual([])
})

// ── Plan 213 — undo, the what-if rate and the views ─────────────────────────

/** An agreement with one loan part and one extra amortisation on it. */
async function addPartAndExtra(page: Page) {
  const partDialog = await openAddLoanPartDialog(page)
  await partDialog.getByLabel('Namn', { exact: true }).fill('E2E del')
  await partDialog.getByLabel('Startsaldo').fill('1000000')
  await partDialog.getByRole('button', { name: 'Spara', exact: true }).click()
  await expect(partDialog).not.toBeVisible()
  await choose(page, 'Lägg till', 'Betalning')
  const dialog = page.locator('dialog.bk-dialog[open]')
  await dialog.getByLabel('Typ').selectOption('extra_amortization')
  await dialog.getByLabel('Belopp').fill('20000')
  await dialog.getByLabel('Saldo efteråt (valfritt)').fill('980000')
  await dialog.getByRole('button', { name: 'Spara' }).click()
  await expect(dialog).not.toBeVisible()
}

test('a deleted payment that is undone is still there, once, after a reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  await page.goto('/#/bolanekoll')
  await addPartAndExtra(page)

  await showView(page, 'payments')
  const rows = page.locator('.pay-row')
  await expect(rows).toHaveCount(1)
  const content = await rows.innerText()
  const id = await rows.getAttribute('data-payment-id')

  await rows.click()
  await page.locator('dialog.bk-dialog[open]').getByRole('button', { name: 'Ta bort', exact: true }).click()
  await expect(rows).toHaveCount(0)
  await page.locator('.undo-toast').getByRole('button', { name: 'Ångra' }).click()
  await expect(rows).toHaveCount(1)
  // A deleted id is refused for good, so the row comes back under a new one.
  await expect(rows).not.toHaveAttribute('data-payment-id', id!)

  await page.reload()
  await expect(rows).toHaveCount(1)
  expect(await rows.innerText()).toBe(content)
  expect(errors).toEqual([])
})

test('a what-if rate set with the slider is still there after a reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  // Bolånekoll's settings, as the cloud holds them.
  let settings: Record<string, unknown> | null = null
  let revision = 0
  await page.route(`${SUPABASE}/rest/v1/tool_state?*bolanekoll-settings*`, (route) =>
    route.fulfill(list(settings ? [{ tool: 'bolanekoll-settings', data: settings, revision }] : [])))
  await page.route(`${SUPABASE}/rest/v1/rpc/sync_apply_tool_state`, async (route) => {
    const body = route.request().postDataJSON() as { p_tool: string; p_data: Record<string, unknown> }
    if (body.p_tool !== 'bolanekoll-settings') return route.fallback()
    settings = body.p_data
    revision++
    await route.fulfill({ json: { status: 'applied', revisions: { 'tool_state:bolanekoll-settings': revision } } })
  })
  await page.goto('/#/bolanekoll')
  await addPartAndExtra(page)
  // Without a rate for today there is nothing to compare, and no rate slider.
  await editPart(page, 'E2E del')
  await dialogWithHeading(page, 'Redigera lånedel').getByRole('button', { name: '+ Lägg till ränteperiod' }).click()
  const periodDialog = dialogWithHeading(page, 'Ny räntesats')
  await periodDialog.getByLabel('Räntesats %').fill('3.5')
  await periodDialog.getByRole('button', { name: 'Spara' }).click()
  await expect(periodDialog).not.toBeVisible()

  await page.getByRole('link', { name: /^Tänk om/ }).click()
  const slider = page.locator('#whatIfRate-slider')
  const box = (await slider.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.43, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  const field = page.locator('#whatIfRate')
  await expect(field).toHaveValue(/^4,\d\d$/)
  const chosen = await field.inputValue()
  await expect.poll(() => settings?.what_if_rate_pct).toBe(Number(chosen.replace(',', '.')))

  // Without the copy on this device, the value can only come from the cloud.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (!key.startsWith('sb-')) localStorage.removeItem(key)
  })
  await page.reload()
  await expect(field).toHaveValue(chosen)
  expect(errors).toEqual([])
})

test('the payment filter is kept while the views are changed', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  await page.goto('/#/bolanekoll')
  await addPartAndExtra(page)

  const tab = (name: RegExp) => page.getByRole('link', { name })
  const down = page.locator('#betalningar').getByRole('radio', { name: 'Kontantinsats', exact: true })
  await tab(/^Betalningar/).click()
  await down.click()
  await expect(page.locator('.pay-row')).toHaveCount(0)
  await tab(/^Lån & räntor/).click()
  await expect(page.locator('#betalningar')).toHaveCount(0)
  await tab(/^Betalningar/).click()
  await expect(down).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.pay-row')).toHaveCount(0)
  expect(errors).toEqual([])
})

// ── House calendar ──────────────────────────────────────────────────────────

test('House calendar: what is marked as done stays done after a reload, with the next time worked out', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const backend = await mockBackend(page)
  await page.goto('/#/huskalendern')
  await page.getByRole('button', { name: 'Sotning' }).click()
  await page.getByLabel('När?').fill('2026-01-15')
  await page.getByLabel('Kommer tillbaka').selectOption('2')

  // A save that doesn't reach the cloud is said, kept on the device and sent later.
  backend.failInserts = true
  await page.getByRole('button', { name: 'Spara', exact: true }).click()
  await expect(page.locator('.bk-toast.show')).not.toBeEmpty()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await expect(page.locator('.hk-list .line')).toHaveCount(1)
  backend.failInserts = false
  await page.reload()
  const line = page.locator('.hk-list .line', { hasText: 'Sotning' })
  await expect(line).toContainText('försenat')

  await page.locator('.hk-ring').getByRole('button', { name: 'Klart: Sotning' }).click()
  await expect(page.locator('.undo-toast.open')).toContainText('Nästa gång')
  await page.reload()
  await expect(line).toHaveCount(1)
  await expect(line).toContainText(/om \d+ (månader|år)/)
  await page.getByRole('link', { name: 'Gjort' }).click()
  await expect(page.locator('main .lines .line')).toHaveCount(1)
  expect(errors).toEqual([])
})

// ── Plan 111 — signed-in household person identity ───────────────────────────

test('identity setup marks the signed-in person "Du", persists across reload, and clears on household transition', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  await page.goto('/#/')

  // The homepage trigger is the anonymous two-person icon until a mapping exists.
  await page.getByRole('button', { name: 'Hushåll' }).click()
  await expect(page.locator('.household-btn-avatar')).toHaveCount(0)

  // Set your own profile name, then assign yourself as Person A.
  await page.getByLabel('Ditt namn').fill('Alex')
  await page.getByRole('button', { name: 'Spara', exact: true }).click()
  await page.getByRole('button', { name: 'Kom igång' }).click()
  await expect(page.getByRole('button', { name: 'Spara personer' })).toBeVisible()
  await page.getByLabel('Person A').selectOption('e2e@local.test')
  await page.getByRole('button', { name: 'Spara personer' }).click()

  // The Du marker renders only from the server-confirmed view — assert it on the
  // people list (rows carry a slot badge, unlike the Medlemmar list).
  const peopleRows = page.locator('.hh-list-row').filter({ has: page.locator('.hh-person-slot') })
  await expect(peopleRows.filter({ hasText: 'Alex' })).toContainText('(du)')
  await page.getByRole('button', { name: 'Stäng' }).click()

  // Mapped → the trigger becomes the current person's initial avatar (still
  // labelled "Hushåll"), and it survives a real reload from the server view.
  await expect(page.locator('.household-btn-avatar')).toHaveText('AL')
  await expect(page.getByRole('button', { name: 'Hushåll' })).toBeVisible()
  await page.reload()
  await expect(page.locator('.household-btn-avatar')).toHaveText('AL')

  // A household transition (server now reports no household) must not leave a
  // stale identity avatar behind — it reverts to the anonymous icon.
  backend.identity = { household_id: null, my_person_id: null, my_profile_name: null, people: [] }
  await page.reload()
  await expect(page.locator('.household-btn-avatar')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Hushåll' })).toBeVisible()

  expect(errors).toEqual([])
})

test('a second account mapped to the other person sees ITS OWN perspective as Du', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  // The invited partner is canonical person B and is mapped to B — their view
  // must mark Sam (not the household creator, Alex) as "Du".
  backend.identity = {
    household_id: HH_UUID,
    my_person_id: '22222222-2222-4222-8222-222222222222',
    my_profile_name: 'Sam',
    people: [
      { id: '11111111-1111-4111-8111-111111111111', slot: 'a', display_name: 'Alex', assigned_email: 'creator@local.test' },
      { id: '22222222-2222-4222-8222-222222222222', slot: 'b', display_name: 'Sam', assigned_email: 'e2e@local.test' },
    ],
  }
  await page.goto('/#/')

  // Partner's initial avatar (Sam → SA), not the creator's.
  await expect(page.locator('.household-btn-avatar')).toHaveText('SA')
  await page.getByRole('button', { name: 'Hushåll' }).click()

  // In the "Personer i hushållet" list (rows carry a slot badge, unlike the
  // Medlemmar list), Sam is (du) and Alex is not.
  const peopleRows = page.locator('.hh-list-row').filter({ has: page.locator('.hh-person-slot') })
  await expect(peopleRows.filter({ hasText: 'Sam' })).toContainText('(du)')
  await expect(peopleRows.filter({ hasText: 'Alex' })).not.toContainText('(du)')

  expect(errors).toEqual([])
})

test('archived rate periods and transactions stay editable and attached to the archived agreement after reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  await page.goto('/#/bolanekoll')

  await createAgreement(page, { label: 'Bolån hos Första banken', bankLabel: 'Första banken' })
  await addFirstLoanPart(page, 'Ursprunglig del', '300000')

  // Give the original part a rate period and a logged transaction before the
  // bank change, so history has real data to keep, edit and re-verify.
  await editPart(page, 'Ursprunglig del')
  const partDialog = dialogWithHeading(page, 'Redigera lånedel')
  // Plan 127 — the rate section no longer nests a dialog inside PartDialog:
  // choosing a rate action CLOSES PartDialog and opens the one standalone
  // PeriodDialog, so there is never a dialog stacked on another.
  await partDialog.getByRole('button', { name: '+ Lägg till ränteperiod' }).click()
  await expect(partDialog).not.toBeVisible()
  const periodDialog = dialogWithHeading(page, 'Ny räntesats')
  await periodDialog.getByLabel('Räntesats %').fill('3.5')
  await periodDialog.getByRole('button', { name: 'Spara' }).click()
  await expect(periodDialog).not.toBeVisible()

  await choose(page, 'Lägg till', 'Betalning')
  const paymentDialog = page.locator('dialog.bk-dialog[open]')
  await expect(paymentDialog.getByRole('heading', { name: 'Lägg till betalning' })).toBeVisible()
  await paymentDialog.getByLabel('Typ').selectOption('extra_amortization')
  await paymentDialog.getByLabel('Belopp').fill('10000')
  await paymentDialog.getByLabel('Saldo efteråt (valfritt)').fill('290000')
  await paymentDialog.getByRole('button', { name: 'Spara' }).click()
  await expect(paymentDialog).not.toBeVisible()

  await switchBank(page, {
    newAgreementLabel: 'Bolån hos Andra banken', newBankLabel: 'Andra banken', renameDraft: 'Ny del',
  })

  await choose(page, 'Avtal …', 'Tidigare avtal')
  const history = dialogWithHeading(page, 'Tidigare avtal')
  await expect(history.locator('.history-parts')).toContainText('Ursprunglig del')
  await expect(history.locator('.history-periods')).toContainText('3,50 %')
  await expect(history.locator('.history-payments')).toContainText(/10\s*000 kr/)

  // Edit the archived part's label from history — this must not reactivate it
  // or move it to the active agreement.
  await history.getByRole('button', { name: 'Redigera lånedel' }).click()
  const archivedPartDialog = dialogWithHeading(page, 'Redigera lånedel')
  await archivedPartDialog.getByLabel('Namn', { exact: true }).fill('Ursprunglig del (redigerad)')
  await archivedPartDialog.getByRole('button', { name: 'Spara', exact: true }).click()
  await expect(archivedPartDialog).not.toBeVisible()

  await expect(history.locator('.history-parts')).toContainText('Ursprunglig del (redigerad)')
  await expect(page.locator('.agreement-name')).toHaveText('Bolån hos Andra banken')
  // The history edit must not move the archived part into the ACTIVE ledger:
  // the main loan-part list shows only the new agreement's part, never the
  // edited old one — active scoping goes through the mortgage link, not the
  // part's own `archived` flag.
  await expect(page.locator('.lt')).toHaveCount(1)
  await expect(page.locator('.lt .ld-name')).toHaveText(/Ny del/)
  await expect(page.locator('.timeline')).not.toContainText('Ursprunglig del')

  await history.getByRole('button', { name: 'Stäng' }).click()
  await page.reload()

  await choose(page, 'Avtal …', 'Tidigare avtal')
  const historyAfterReload = dialogWithHeading(page, 'Tidigare avtal')
  await expect(historyAfterReload.locator('.history-parts')).toContainText('Ursprunglig del (redigerad)')
  await expect(historyAfterReload.locator('.history-periods')).toContainText('3,50 %')
  await expect(historyAfterReload.locator('.history-payments')).toContainText(/10\s*000 kr/)
  await expect(page.locator('.agreement-name')).toHaveText('Bolån hos Andra banken')

  expect(errors).toEqual([])
})

// ── Plan 129 — .xlsx statement import (Månadsavslut) ─────────────────────────

test('an .xlsx statement import survives reload, and the lazy parser chunk loads under the production CSP', async ({ page }) => {
  const errors = trackPageErrors(page)
  // The preview serves the production bundle with its CSP <meta>; the xlsx
  // reader is a lazy chunk, so a script/connect policy gap would only show up
  // when it loads. Record both the DOM event and any CSP console error.
  const cspViolations: string[] = []
  await page.exposeFunction('__reportCsp', (v: string) => cspViolations.push(v))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      void (window as unknown as { __reportCsp: (v: string) => void })
        .__reportCsp(`${e.violatedDirective} ${e.blockedURI}`)
    })
  })
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content[- ]Security[- ]Policy/i.test(m.text())) cspViolations.push(m.text())
  })
  await mockBackend(page)
  await page.goto('/#/manadsavslut')

  await page.getByRole('button', { name: 'Importera en fil' }).click()
  await page.locator('input[type="file"][accept*=".xlsx"]').setInputFiles(
    fileURLToPath(new URL('../src/lib/__fixtures__/statement-preamble.xlsx', import.meta.url)),
  )
  await expect(page.locator('.file-pill')).toHaveText(
    'statement-preamble.xlsx · 4 rader · Kontoutdrag · rubrik på rad 4',
  )
  await page.getByRole('button', { name: /^Lägg till \d+ post(er)?$/ }).click()

  const imported = ['Nyårsmiddag', 'Taxi Stockholm', 'Apotek Hjärtat', 'Biltvätt']
  // From the balance it lands on, to the list. The oldest of the months is folded.
  const purchase = (description: string) => page.getByRole('button', { name: new RegExp(`^${description}(?!:)`) })
  await page.getByRole('link', { name: 'Köp', exact: true }).click()
  await page.getByRole('button', { name: 'Visa äldre' }).click()
  for (const description of imported) await expect(purchase(description)).toBeVisible()
  await expect(purchase('Nyårsmiddag')).toContainText('31 dec')

  // page.reload(), NOT a same-hash page.goto — see project_web_landmines.md.
  await page.reload()
  await page.getByRole('button', { name: 'Visa äldre' }).click()
  for (const description of imported) await expect(purchase(description)).toBeVisible()
  await expect(purchase('Biltvätt')).toContainText('1 mars')

  expect(cspViolations).toEqual([])
  expect(errors).toEqual([])
})

// ── Plan 139 — Löner: per-person salary halves ───────────────────────────────

const LONER_MONTH = new Date().toISOString().slice(0, 7)
const kr = (n: string) => new RegExp(`${n.replace(' ', '\\s')}\\skr`)

function lonerIdentity(backend: Backend) {
  backend.identity = {
    household_id: HH_UUID,
    my_person_id: '11111111-1111-4111-8111-111111111111',
    my_profile_name: 'Alex',
    people: [
      { id: '11111111-1111-4111-8111-111111111111', slot: 'a', display_name: 'Alex', assigned_email: 'e2e@local.test' },
      { id: '22222222-2222-4222-8222-222222222222', slot: 'b', display_name: 'Sam', assigned_email: 'partner@local.test' },
    ],
  }
}

test('Löner: own half survives reload as waiting, the partner half completes it, and an edit persists', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  lonerIdentity(backend)
  await page.goto('/#/loner')

  // Submit Alex's half: Lön 38 450 + Barnbidrag 1 250.
  const main = page.locator('main')
  await main.getByRole('button', { name: 'Skicka in din lön' }).click()
  const panel = page.locator('dialog[open]')
  // The panel moves focus shortly after it opens and after a row is added. Typing before
  // that can land in the wrong field, so each step waits for it.
  await expect(panel.getByLabel('Belopp, kr').first()).toBeFocused()
  await panel.getByLabel('Belopp, kr').first().fill('38450')
  await panel.getByRole('button', { name: 'Lägg till inkomst' }).click()
  await expect(panel.getByLabel('Inkomstens namn').last()).toBeFocused()
  await panel.getByLabel('Inkomstens namn').last().fill('Barnbidrag')
  await panel.getByLabel('Belopp, kr').last().fill('1250')
  await panel.getByRole('button', { name: 'Skicka in', exact: true }).click()
  await expect(panel).toHaveCount(0)

  // Waiting for Sam: the own half is shown, no transfer figure anywhere.
  const mine = main.getByRole('button', { name: /^Redigera din lön/ })
  const waits = async () => {
    await expect(main).toContainText('Väntar på Sam')
    await expect(mine).toHaveAccessibleName(kr('39 700'))
    await expect(main).not.toContainText('betalar')
  }
  await waits()
  await page.reload()
  await waits()

  // Sam's emailed half arrives: the month is complete with the golden transfer.
  // The rolling figures are not text, so the sums are read from what a screen reader gets.
  const each = main.locator('.lo-share')
  backend.partnerEmailsHalf(LONER_MONTH, 'b', [{ label: 'Lön', amount: 31200 }])
  await page.reload()
  await expect(main).toContainText(/Alex betalar Sam 4\s250\skr/)
  await expect(main.getByRole('button', { name: /^Redigera Sams lön/ })).toHaveAccessibleName(kr('31 200'))
  await expect(each).toHaveText(/^Ni får 35\s450\skr var$/)

  // Edit Sam's half of the complete month: Lön 33 000 + Barnbidrag 1 250.
  await main.getByRole('button', { name: /^Redigera Sams lön/ }).click()
  await expect(panel.getByLabel('Belopp, kr').first()).toBeFocused()
  await panel.getByLabel('Belopp, kr').first().fill('33000')
  await panel.getByRole('button', { name: 'Lägg till inkomst' }).click()
  await expect(panel.getByLabel('Inkomstens namn').last()).toBeFocused()
  await panel.getByLabel('Inkomstens namn').last().fill('Barnbidrag')
  await panel.getByLabel('Belopp, kr').last().fill('1250')
  await expect(panel).toContainText(/Alex betalar Sam 2\s725\skr/)
  await panel.getByRole('button', { name: 'Spara', exact: true }).click()
  await expect(panel).toHaveCount(0)
  await expect(each).toHaveText(/^Ni får 36\s975\skr var$/)

  await page.reload()
  await expect(each).toHaveText(/^Ni får 36\s975\skr var$/)
  await expect(main).toContainText(/Alex betalar Sam 2\s725\skr/)
  await expect(main).not.toContainText(/(?<!\d)4\s250/)

  expect(errors).toEqual([])
})

// ── Plan 172 — Löner: the payer confirms the transfer ───────────────────────

test('Löner: confirming the transfer in-app survives a reload, and an undo puts it back', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  lonerIdentity(backend)
  // Both halves are in: Alex 39 700, Sam 31 200 → Alex (the signed-in payer) owes 4 250.
  backend.partnerEmailsHalf(LONER_MONTH, 'a', [{ label: 'Lön', amount: 39700 }])
  backend.partnerEmailsHalf(LONER_MONTH, 'b', [{ label: 'Lön', amount: 31200 }])
  await page.goto('/#/loner')

  const main = page.locator('main')
  const each = main.locator('.lo-share')
  await expect(main).toContainText('Alex betalar Sam')
  await expect(each).toHaveText(/^Ni får 35\s450\skr var$/)
  await expect(main).toContainText('Väntar på överföring')
  await main.getByRole('button', { name: 'Markera som överförd' }).click()
  await expect(main).toContainText(/Överfört \d+ \w+/)
  await expect(main).not.toContainText('Väntar på överföring')

  // Confirmation is server state: it is still there after a reload, and the figures never moved.
  await page.reload()
  await expect(main).toContainText(/Överfört \d+ \w+/)
  await expect(each).toHaveText(/^Ni får 35\s450\skr var$/)

  // Undo, through the confirm dialog.
  await main.getByRole('button', { name: 'Ångra bekräftelse' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Ångra bekräftelse' }).click()
  await expect(main).toContainText('Väntar på överföring')
  await page.reload()
  await expect(main).toContainText('Väntar på överföring')
  await expect(each).toHaveText(/^Ni får 35\s450\skr var$/)

  expect(errors).toEqual([])
})

// ── Plan 140 — Husplanen ──
// These specs drive the menus and check what is saved, so they run without the
// 3D view (withoutWebGL). Nothing here checks the view itself.

const VP_EXAMPLE_INPUT = JSON.parse(
  readFileSync(fileURLToPath(new URL('../src/lib/husplanen/__fixtures__/example.json', import.meta.url)), 'utf8'),
).input as { items: { type: string }[] }

const atticItemTypes = (backend: Backend) =>
  ((backend.atticPlans[0]?.plan as { items: { type: string }[] } | undefined)?.items ?? []).map((i) => i.type)

const atticDoorNames = (backend: Backend) =>
  ((backend.atticPlans[0]?.plan as { options: { below: { doors: { name?: string }[] } } } | undefined)?.options.below.doors ?? []).map((d) => d.name)

/** Makes the browser say it has no WebGL, so that Husplanen shows its notice in
 *  place of the 3D view. Drawing the view in software, as on CI, took most of the
 *  whole suite's time and made these tests run out of theirs. */
async function withoutWebGL(page: Page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind.startsWith('webgl') ? null : Reflect.apply(getContext, this, [kind, ...rest])
    } as typeof getContext
  })
}

/** Room for a save that waits 1.5 s for more changes before it is sent. */
const VP_POLL = 10_000

const vpDock = (page: Page, name: RegExp) => page.getByRole('navigation', { name: 'Meny' }).getByRole('button', { name })
/** Adds one from the Add tray, which closes behind it. */
async function vpAdd(page: Page, type: string) {
  await vpDock(page, /^Lägg till/).click()
  await page.getByRole('region', { name: 'Lägg till' }).getByRole('button', { name: type, exact: true }).click()
}
/** Opens the list of what is in the plan, from the Add tray. */
async function vpOpenList(page: Page) {
  await vpDock(page, /^Lägg till/).click()
  await page.getByRole('region', { name: 'Lägg till' }).getByRole('button', { name: /föremål i planen$/ }).click()
  const list = page.locator('.vp-list')
  await expect(list).toBeVisible()
  return list
}
/** Opens Measure at its doors, and gives the line of the third. */
async function vpDoor3(page: Page) {
  await vpDock(page, /^Mät/).click()
  await page.getByRole('tab', { name: /^Dörrar/ }).click()
  return page.locator('[data-row="D3"]')
}

test('Husplanen: an example plan edit autosaves and survives reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  await withoutWebGL(page)
  // The pre-rename route (plan 154) must keep working for old bookmarks.
  await page.goto('/#/vindsplanen')
  await expect(page).toHaveURL(/#\/husplanen$/)

  await expect(page.getByRole('heading', { name: 'Ingen plan ännu' })).toBeVisible()
  await page.getByRole('button', { name: 'Börja med exemplet' }).click()
  await expect(await vpOpenList(page)).not.toContainText('Soffa')
  await vpAdd(page, 'Soffa')
  await expect(await vpOpenList(page)).toContainText('Soffa')
  // plan 212: a door's name is part of the plan
  await (await vpDoor3(page)).click()
  const doorName = page.getByLabel('Namn', { exact: true })
  await doorName.fill('Badrum')
  await doorName.press('Enter')
  await expect(page.getByRole('heading', { level: 2, name: 'Badrum' })).toBeVisible()

  // debounced (1.5 s) household save lands in the mocked attic_plans table
  await expect.poll(() => atticItemTypes(backend), { timeout: VP_POLL }).toContain('sofa')
  await expect.poll(() => atticDoorNames(backend), { timeout: VP_POLL }).toContain('Badrum')

  await page.reload()
  await expect(await vpOpenList(page)).toContainText('Soffa')
  await expect(await vpDoor3(page)).toContainText('Badrum')
  expect(errors).toEqual([])
})

test('Husplanen: a v41 export brought in under Copies of the plan is saved and shown after reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  await withoutWebGL(page)
  await page.goto('/#/husplanen')
  await page.getByRole('button', { name: 'Börja med exemplet' }).click()
  await expect(await vpOpenList(page)).toContainText('Takfönster')

  // A small v41-shaped export: the example layout reduced to a bed and a dresser.
  const v41 = { ...VP_EXAMPLE_INPUT, example: false, items: VP_EXAMPLE_INPUT.items.filter((i) => ['bed', 'dresser'].includes(i.type)) }
  await page.getByRole('button', { name: 'Mer', exact: true }).click()
  await page.getByRole('region', { name: 'Mer' }).getByRole('button', { name: /^Kopior av planen/ }).click()
  await page.getByLabel('Klistra in en kopierad plan här').fill(JSON.stringify(v41))
  await page.getByRole('button', { name: 'Läs in plan' }).click()
  await page.getByRole('button', { name: 'Ersätt planen' }).click()

  const list = await vpOpenList(page)
  await expect(list).toContainText(/Säng(?!bord)/)
  await expect(list).not.toContainText('Takfönster')
  await expect.poll(() => atticItemTypes(backend).sort(), { timeout: VP_POLL }).toEqual(['bed', 'dresser'])

  await page.reload()
  await vpOpenList(page)
  await expect(list).toContainText('Byrå')
  await expect(list).not.toContainText('Takfönster')
  expect(errors).toEqual([])
})

test('Husplanen: a revision conflict asks which version to keep, and both choices work', async ({ page }) => {
  // Four debounced saves, two conflicts and two page loads after the first
  // ("Ladda molnversionen" itself calls window.location.reload()).
  test.setTimeout(60_000)
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  await withoutWebGL(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/husplanen')
  await page.getByRole('button', { name: 'Börja med exemplet' }).click()
  await vpAdd(page, 'Soffa')
  await expect.poll(() => atticItemTypes(backend), { timeout: VP_POLL }).toContain('sofa')

  // Partner device removes the sofa (revision 2); this tab still holds revision 1.
  backend.remoteUpdateAtticPlan((p) => { p.items = p.items.filter((i) => i.type !== 'sofa') })
  await vpAdd(page, 'Förråd')
  await expect(page.locator('.persistence-conflict')).toBeVisible({ timeout: VP_POLL })
  // "Ladda molnversionen" reloads the page: assert on the reloaded page, not
  // on the old one racing its unload.
  const reloaded = page.waitForEvent('load')
  await page.getByRole('button', { name: 'Ladda molnversionen' }).click()
  await reloaded
  await expect(page.locator('.persistence-conflict')).not.toBeVisible()
  const list = await vpOpenList(page)
  await expect(list).not.toContainText('Soffa')
  await expect(list).not.toContainText('Förråd')
  // the dropped local edit must not be re-saved over the cloud after the debounce
  await page.waitForTimeout(2500)
  expect(atticItemTypes(backend)).not.toContain('storage')

  // Conflict again from the now-current revision, this time keeping the local plan.
  await vpAdd(page, 'Förråd')
  await expect.poll(() => atticItemTypes(backend), { timeout: VP_POLL }).toContain('storage')
  backend.remoteUpdateAtticPlan((p) => { p.items = p.items.filter((i) => i.type !== 'storage') })
  await vpAdd(page, 'Soffa')
  await expect(page.locator('.persistence-conflict')).toBeVisible({ timeout: VP_POLL })
  await page.getByRole('button', { name: 'Behåll min version' }).click()
  await expect(page.locator('.persistence-conflict')).not.toBeVisible()
  await expect.poll(() => atticItemTypes(backend), { timeout: VP_POLL }).toEqual(expect.arrayContaining(['storage', 'sofa']))

  await page.reload()
  await vpOpenList(page)
  await expect(list).toContainText('Förråd')
  await expect(list).toContainText('Soffa')
  expect(errors).toEqual([])
})

test('Husplanen: a new copy of the plan survives reload, and so does deleting it', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  await withoutWebGL(page)
  await page.goto('/#/husplanen')
  await page.getByRole('button', { name: 'Börja med exemplet' }).click()
  await expect(page.getByRole('button', { name: 'Plan: Husplanen', exact: true })).toBeVisible()

  const menu = page.getByRole('region', { name: 'Planvarianter' })
  const names = menu.getByRole('list', { name: 'Planer' }).getByRole('listitem')
  // The mock receives the write before the editor processes its response.
  // Wait for both stages: until then the menu can still be disabled and show
  // the old plans. `openPlan` is the one
  // on the button; the menu lists the plans when there are several.
  const expectSettledPlans = async (plans: string[], openPlan: string) => {
    await expect.poll(() => backend.atticPlans.map((r) => r.name), { timeout: VP_POLL }).toEqual(plans)
    await expect(page.getByRole('button', { name: `Plan: ${openPlan}`, exact: true })).toBeVisible({ timeout: VP_POLL })
    // making a copy closes the menu again, some time after the copy is there
    await expect(async () => {
      if (!(await menu.isVisible())) await page.getByRole('button', { name: `Plan: ${openPlan}`, exact: true }).click({ timeout: VP_POLL })
      await expect(menu.getByRole('button', { name: 'Ny kopia av planen' })).toBeEnabled({ timeout: 2000 })
    }).toPass({ timeout: VP_POLL })
    await expect(names).toHaveText(plans.length > 1 ? plans : [])
    if (plans.length > 1) await expect(menu.locator('[aria-current="true"]')).toHaveText(openPlan)
  }

  await expectSettledPlans(['Husplanen'], 'Husplanen')
  const originalId = backend.atticPlans[0].id
  await menu.getByRole('button', { name: 'Ny kopia av planen' }).click()
  await expectSettledPlans(['Husplanen', 'Husplanen (kopia)'], 'Husplanen (kopia)')

  await page.reload()
  // the open variant is remembered on this device
  await expectSettledPlans(['Husplanen', 'Husplanen (kopia)'], 'Husplanen (kopia)')

  await menu.getByRole('button', { name: 'Ta bort planen' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Ta bort planen' }).click()
  await expectSettledPlans(['Husplanen'], 'Husplanen')
  expect(backend.atticPlans[0].id).toBe(originalId)

  await page.reload()
  await expectSettledPlans(['Husplanen'], 'Husplanen')
  expect(await page.evaluate(() => localStorage.getItem('vp-active-plan-v1'))).toBe(originalId)
  // one variant left: delete is not offered
  await expect(menu.getByRole('button', { name: 'Ta bort planen' })).toHaveCount(0)
  await expect(await vpOpenList(page)).toContainText('Takfönster')
  expect(errors).toEqual([])
})

test('CV editor tailors a copy, syncs it, and exports the active draft in both formats', async ({ page }, testInfo) => {
  const backend = await mockBackend(page)
  await page.goto('/#/')
  await page.getByRole('link', { name: /CV-redigerare/ }).click()
  await page.getByRole('button', { name: 'Skapa exempel-CV' }).click()

  const preview = page.locator('.cv-preview-pages')
  const sheets = preview.locator('.cv-document-page')
  const bullets = preview.locator('[data-cv-item="bullet"]')
  const firstBullet = preview.locator('[data-cv-item-id="staff-engineer-bullet-1"]')
  const secondRole = preview.locator('[data-cv-item-id="senior-engineer"]')
  await expect(sheets).toHaveCount(2)
  await expect(bullets).toHaveCount(24)
  await expect(secondRole).toHaveText(/Feb 2018 – Dec 2021/)
  const masterUrl = page.url()

  await page.getByRole('button', { name: 'Skapa anpassad kopia' }).click()
  await page.getByLabel('Kopians namn').fill('Lovable')
  await page.getByRole('button', { name: 'Skapa kopia', exact: true }).click()
  await expect.poll(() => backend.cvDocuments.length).toBe(2)
  await expect.poll(() => page.url()).not.toBe(masterUrl)

  await firstBullet.click()
  await page.getByLabel('Dölj punkt').check()
  await expect(bullets).toHaveCount(23)
  await preview.locator('[data-cv-item-id="staff-engineer-bullet-2"]').click()
  await page.getByRole('button', { name: 'Flytta ned', exact: true }).click()
  await expect(bullets.first()).toHaveAttribute('data-cv-item-id', 'staff-engineer-bullet-3')
  await secondRole.locator('h4').click()
  await page.getByLabel('Datum').fill('Mar 2018 – Dec 2021')
  await expect(secondRole).toHaveText(/Mar 2018 – Dec 2021/)

  await page.getByRole('tab', { name: 'Design' }).click()
  await page.getByLabel('Temamall').selectOption({ label: 'Wine & Gold' })
  await expect(sheets.first().locator('.cv-page-banner')).toHaveCSS('background-color', 'rgb(91, 25, 37)')
  await page.getByRole('textbox', { name: 'Punktmarkörer', exact: true }).fill('#365E70')
  await page.keyboard.press('Tab')
  await expect(sheets.first().locator('.cv-page-bullet-mark').first()).toHaveCSS('color', 'rgb(54, 94, 112)')
  await expect(page.getByText('Ändringar sparade', { exact: true })).toBeVisible()
  const copyUrl = page.url()
  await page.reload()

  await expect(bullets).toHaveCount(23)
  await expect(bullets.first()).toHaveAttribute('data-cv-item-id', 'staff-engineer-bullet-3')
  await expect(secondRole).toHaveText(/Mar 2018 – Dec 2021/)
  await expect(sheets.first().locator('.cv-page-banner')).toHaveCSS('background-color', 'rgb(91, 25, 37)')

  await page.goto(masterUrl)
  await expect(bullets).toHaveCount(24)
  await expect(secondRole).toHaveText(/Feb 2018 – Dec 2021/)
  await expect(sheets.first().locator('.cv-page-banner')).toHaveCSS('background-color', 'rgb(25, 52, 92)')
  await page.goto(copyUrl)
  await expect(bullets).toHaveCount(23)

  // Hold back the next save. Both exports must reflect the live edit.
  backend.failCvWrites = true
  await secondRole.locator('h4').click()
  await page.getByLabel('Datum').fill('Apr 2018 – Dec 2021')
  await expect(secondRole).toHaveText(/Apr 2018 – Dec 2021/)

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Ladda ner Word' }).click()
  const word = await download
  expect(word.suggestedFilename()).toBe('Lovable.docx')
  const wordPath = testInfo.outputPath('Lovable.docx')
  await word.saveAs(wordPath)
  expect(readFileSync(wordPath).subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]))

  await page.evaluate(() => {
    window.print = () => { document.body.dataset.printInvoked = 'true' }
  })
  await page.getByRole('button', { name: 'Skriv ut / spara PDF' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-print-invoked', 'true')
  const pdf = await page.pdf({
    path: testInfo.outputPath('Lovable.pdf'),
    preferCSSPageSize: true,
    printBackground: true,
  })
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')

  await expect(page.getByRole('alert')).toContainText('Ändringen kunde inte sparas')
  await expect(secondRole).toHaveText(/Apr 2018 – Dec 2021/)
  backend.failCvWrites = false
  await page.getByRole('button', { name: 'Försök spara igen' }).click()
  await expect(page.getByText('Ändringar sparade', { exact: true })).toBeVisible()
  await page.reload()
  await expect(secondRole).toHaveText(/Apr 2018 – Dec 2021/)
  const activeId = new URL(page.url()).hash.split('/').at(-1)
  const saved = backend.cvDocuments.find((row) => row.id === activeId)
  expect(saved).toBeDefined()
  writeFileSync(testInfo.outputPath('active-cv.json'), JSON.stringify(saved?.payload))
})

test('CV editor deletes a tailored copy from the library and keeps the master after reload', async ({ page }) => {
  const backend = await mockBackend(page)
  await page.goto('/#/')
  await page.getByRole('link', { name: /CV-redigerare/ }).click()
  await page.getByRole('button', { name: 'Skapa exempel-CV' }).click()
  await page.getByRole('button', { name: 'Skapa anpassad kopia' }).click()
  await page.getByLabel('Kopians namn').fill('Lovable')
  await page.getByRole('button', { name: 'Skapa kopia', exact: true }).click()
  await expect.poll(() => backend.cvDocuments.length).toBe(2)
  await expect(page.getByText('Ändringar sparade', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: /Mina CV:n/ }).click()
  await expect(page.getByRole('link', { name: /Lovable/ })).toBeVisible()
  await page.getByRole('button', { name: 'Ta bort Lovable' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Ta bort', exact: true }).click()
  await expect(page.getByRole('link', { name: /Lovable/ })).toHaveCount(0)
  await expect.poll(() => backend.cvDocuments.length).toBe(1)

  await page.reload()
  await expect(page.getByRole('link', { name: /Master-CV/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Lovable/ })).toHaveCount(0)
  expect(backend.cvDocuments).toHaveLength(1)
})

// ── Plan 169 — bank feed → Månadsavslut ───────────────────────────────────────

const BANK_ACCOUNT_ID = 'bbbbbbbb-0000-4000-8000-000000000001'
function seedBank(backend: Backend) {
  backend.bank.accounts.push({
    id: BANK_ACCOUNT_ID, user_id: 'user-e2e', household_id: HH_UUID, display_name: 'Testbanken kort',
    masked_identifier: '•••• 4821', currency: 'SEK', fronted_by: 'a', synced_through: null,
    last_sync_at: null, last_sync_error: null, aspsp_name: 'Testbanken', aspsp_country: 'SE',
    consent_valid_until: new Date(Date.now() + 120 * 86_400_000).toISOString(),
    created_at: '2026-11-01T00:00:00Z',
  })
}

/** The sum of the month. Its digits roll, so the exact value is read from the card. */
const theSum = (page: Page) => page.locator('.ma-sum')
/** An undecided purchase, by its name. In the list one shows its choices at a time. */
const toSort = (page: Page, name: string) => page.locator('.ma-queue .ma-stage:not([inert]) li [data-row]').filter({ hasText: name })
/** Shows the purchases from the bank as a list. */
const sortAs = async (page: Page, name: string, how: string) => {
  const line = toSort(page, name).locator('.ma-row-line')
  if (await line.getAttribute('aria-expanded') === 'false') await line.click()
  await toSort(page, name).getByRole('button', { name: how, exact: true }).click()
}
const openSorting = (page: Page) => page.getByRole('button', { name: 'Visa som lista' }).click()

test('bank feed: opening asks the bank by itself, and what is sorted is there after a reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  seedBank(backend)
  // One bank row duplicates an item that is already saved (e.g. a CSV import).
  backend.monthendItems.push({
    id: 'dddddddd-0000-4000-8000-000000000001', created_at: '2026-11-25T10:00:00Z', revision: 1,
    date_purchased: '2026-11-20', description: 'ICA Testbutik', enter_amount: 249, split: true, amount: 124.5,
    fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null, note: '',
    personal_items: [], personal_a: 0, personal_b: 0,
  })
  backend.bank.feed.push(
    { id: 'cccccccc-0000-4000-8000-000000000001', date_purchased: '2026-11-20', description: 'ICA Testbutik', charge: 249, created_at: '2026-12-01T10:00:00Z' },
    { id: 'cccccccc-0000-4000-8000-000000000002', date_purchased: '2026-11-21', description: 'Testbageriet', charge: 1183.4, created_at: '2026-12-01T10:00:01Z' },
    { id: 'cccccccc-0000-4000-8000-000000000003', date_purchased: '2026-11-22', description: 'Retur Testkläder', charge: -120.5, created_at: '2026-12-01T10:00:02Z' },
  )
  await page.goto('/#/manadsavslut')
  // Not counted before they are sorted: only the saved one is, and the page says so.
  await expect(page.getByRole('heading', { name: 'November', level: 1 })).toBeVisible()
  await expect(theSum(page)).toHaveAttribute('data-sum', '124.5')
  await expect(page.getByText('Hittills')).toBeVisible()
  await expect(page.locator('.ma-left')).toHaveText('3 kvar')

  await openSorting(page)
  await sortAs(page, 'Testbageriet', 'Dela lika')
  await expect(toSort(page, 'Retur Testkläder')).toContainText('återbetalning')
  // Each answer is saved at once: after a reload in the middle only the rest is left.
  await expect.poll(() => backend.bank.inbox.map((r) => r.state)).toEqual(['new', 'imported', 'new'])
  await page.reload()
  await expect(page.locator('.ma-left')).toHaveText('2 kvar')
  // Still shown as a list.
  await expect(page.getByRole('button', { name: 'Ett i taget' })).toBeVisible()
  await toSort(page, 'ICA Testbutik').getByRole('button', { name: /^Samma köp/ }).click()
  await expect.poll(() => backend.bank.inbox.map((r) => r.state)).toEqual(['dismissed', 'imported', 'new'])
  await expect(toSort(page, 'ICA Testbutik')).toHaveCount(0)
  await sortAs(page, 'Retur Testkläder', 'Dela lika')
  // The next step opens, with the sum of what is there now: 124,50 + 591,70 - 60,25.
  await expect(page.locator('.ma-step[data-now]')).toHaveAttribute('data-step', '2')
  await expect(theSum(page)).toHaveAttribute('data-sum', '655.95')
  await expect.poll(() => backend.bank.inbox.map((r) => r.state)).toEqual(['dismissed', 'imported', 'imported'])

  await page.goto('/#/manadsavslut?view=purchases')
  await page.reload()
  const purchase = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}(?!:)`) })
  await expect(purchase('Testbageriet')).toContainText('591,70 kr')
  await expect(purchase('Retur Testkläder')).toContainText('60,25 kr')
  // The duplicate stays a single row: it was left out, never added again.
  await expect(purchase('ICA Testbutik')).toHaveCount(1)
  expect(backend.monthendItems).toHaveLength(3)

  // Another label, pressed here: no longer shared, and still so after a reload.
  await page.getByRole('button', { name: 'Testbageriet: Dela. Ändra' }).click()
  await page.getByRole('group', { name: 'Vem betalar för Testbageriet?' }).getByRole('button', { name: 'Delas inte' }).click()
  await expect.poll(() => [backend.bank.inbox.map((r) => r.state), backend.monthendItems.length]).toEqual([['dismissed', 'dismissed', 'imported'], 2])
  await page.reload()
  await expect(page.getByRole('button', { name: 'Testbageriet: Delas inte. Ändra' })).toBeVisible()

  // The bank has just been asked, so a reload doesn't ask again. The button does.
  expect(backend.bank.syncCalls).toBe(1)
  await page.getByRole('link', { name: /^Månaden/ }).click()
  await page.getByRole('button', { name: 'Kolla banken' }).click()
  await expect(page.getByText('Inga nya transaktioner')).toBeVisible()
  expect(backend.bank.syncCalls).toBe(2)
  expect(errors).toEqual([])
})

test('bank feed: on a phone the bar asks the bank from any view, with "+" in its middle', async ({ page }) => {
  const errors = trackPageErrors(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const backend = await mockBackend(page)
  seedBank(backend)
  await page.goto('/#/manadsavslut?view=spending')
  const bar = page.getByRole('navigation', { name: 'Vyer' })
  const ask = bar.getByRole('button', { name: 'Kolla banken' })
  await expect(ask).toBeEnabled()
  await expect.poll(() => backend.bank.syncCalls).toBe(1)
  const plus = (await bar.getByRole('button', { name: 'Lägg till' }).boundingBox())!
  expect(Math.abs(plus.x + plus.width / 2 - 195)).toBeLessThan(1)

  backend.bank.feed.push({ id: 'cccccccc-0000-4000-8000-000000000002', date_purchased: '2026-11-21', description: 'Testbageriet', charge: 1183.4, created_at: '2026-12-01T10:00:01Z' })
  await ask.click()
  await expect(page.locator('.ma-left')).toHaveText('1 kvar')
  await expect(bar.getByRole('link', { name: /^Månaden.*1 köp att sortera/ })).toHaveAttribute('aria-current', 'page')
  expect(backend.bank.syncCalls).toBe(2)
  expect(errors).toEqual([])
})

test('bank feed: undo makes a sorted purchase undecided again, also after a reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  seedBank(backend)
  backend.bank.feed.push({ id: 'cccccccc-0000-4000-8000-000000000002', date_purchased: '2026-11-21', description: 'Testbageriet', charge: 1183.4, created_at: '2026-12-01T10:00:01Z' })
  await page.goto('/#/manadsavslut')
  await openSorting(page)
  await sortAs(page, 'Testbageriet', 'Dela lika')
  await expect.poll(() => backend.bank.inbox.map((r) => r.state)).toEqual(['imported'])
  await page.getByRole('button', { name: 'Ångra' }).click()
  await expect(toSort(page, 'Testbageriet')).toBeVisible()
  await expect.poll(() => [backend.bank.inbox.map((r) => r.state), backend.monthendItems.length]).toEqual([['new'], 0])

  await page.reload()
  await expect(toSort(page, 'Testbageriet')).toBeVisible()
  expect(errors).toEqual([])
})

test('month page: settled with one press, and still settled after a reload', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  const purchase = (n: number, description: string, enter_amount: number, fronted_by: 'a' | 'b') => ({
    id: `dddddddd-0000-4000-8000-00000000000${n}`, created_at: '2026-11-25T10:00:00Z', revision: 1,
    date_purchased: '2026-11-20', description, enter_amount, split: true, amount: enter_amount / 2,
    fronted_by, owed_by: fronted_by === 'a' ? 'b' as const : 'a' as const, paid: false, pending: false, payment_id: null, note: '',
    personal_items: [], personal_a: 0, personal_b: 0,
  })
  backend.monthendItems.push(purchase(1, 'Testbutik', 812, 'a'), purchase(2, 'Testbuss', 264, 'b'))
  await page.goto('/#/manadsavslut')
  await expect(theSum(page)).toHaveAttribute('data-sum', '274')
  await page.getByRole('button', { name: 'Gör upp', exact: true }).click()
  await page.getByRole('button', { name: 'Gör upp november' }).click()
  await expect(page.getByRole('heading', { name: 'November är uppgjord' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: 'November är uppgjord' })).toBeVisible()
  await page.getByRole('button', { name: 'Visa eller öppna igen' }).click()
  await expect(page.locator('dialog[open]')).toContainText('274')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Markera som överförd' }).click()
  await expect(page.locator('.ma-settled .ma-transfer')).toContainText('Överfört')
  await page.reload()
  await expect(page.locator('.ma-settled .ma-transfer')).toContainText('Överfört')
  await expect(page.getByRole('button', { name: 'Markera som överförd' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('bank feed: an expired consent shows a renewal notice on the account', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  seedBank(backend)
  backend.bank.syncError = 'consent_expired'
  await page.goto('/#/manadsavslut')
  // Above the month: the sum there can lack purchases.
  const notice = page.getByRole('alert').filter({ hasText: 'Kopplingen till Testbanken kort har gått ut' })
  await expect(notice.getByRole('button', { name: 'Förnya kopplingen till Testbanken kort' })).toBeVisible()
  expect(errors).toEqual([])
})

// Plan 170: the app must ask, never answer "nothing new" for purchases it can't see.
test('bank feed: with an authenticator app, the page says that a code is needed, and the code brings the purchases', async ({ page }) => {
  const errors = trackPageErrors(page)
  const backend = await mockBackend(page)
  seedBank(backend)
  backend.bank.secondFactorCode = '246802'
  backend.bank.feed.push({ id: 'cccccccc-0000-4000-8000-000000000002', date_purchased: '2026-11-21', description: 'Testbageriet', charge: 1183.4, created_at: '2026-12-01T10:00:01Z' })
  await page.goto('/#/manadsavslut')
  await page.getByRole('button', { name: 'Skriv koden' }).click()

  const question = page.getByRole('dialog', { name: 'Bekräfta med din autentiseringsapp' })
  await question.getByLabel('Kod (6 siffror)').fill('111111')
  await expect(question.getByRole('alert')).toContainText('Koden stämmer inte.')
  expect(backend.bank.syncCalls).toBe(0)
  await question.getByLabel('Kod (6 siffror)').fill('246802')

  // The check that was waiting for the code is made at once.
  await openSorting(page)
  await sortAs(page, 'Testbageriet', 'Dela lika')
  await expect(question).toBeHidden()
  await expect.poll(() => backend.bank.inbox.map((r) => r.state)).toEqual(['imported'])
  expect(backend.bank.syncCalls).toBe(1)

  // The mocked session starts over without a code on a reload, like a new sign-in.
  await page.reload()
  await expect(page.getByRole('button', { name: 'Skriv koden' })).toBeVisible()
  await expect(page.getByText('Skriv koden för att se dina nya köp.')).toBeVisible()
  await expect(page.getByText('Ni har båda sorterat allt.')).toHaveCount(0)
  await expect(question).toBeHidden()
  expect(errors).toEqual([])
})

// The budget saves a moment after the last change. That moment used to be lost when
// the page was left, or reloaded, within it.
test('Hushållsbudget: a change made right before leaving is still there, and so is an undone removal', async ({ page }) => {
  const errors = trackPageErrors(page)
  await mockBackend(page)
  type Budget = { version: number; people: string[]; categories: object[]; incomes: object[]; costs: { id: string; amount: number }[]; savings: object[] }
  const row = {
    tool: 'hushallsbudget', revision: 3,
    data: {
      version: 1, people: ['Alex', 'Sam'], categories: [{ id: 'c1', name: 'Huset' }], savings: [],
      incomes: [{ id: 'i1', label: 'Lön', amount: 40_000, owner: 'a' }],
      costs: [{ id: 'k1', label: 'El', amount: 1_500, owner: 'joint', category: 'c1' }, { id: 'k2', label: 'Vatten', amount: 600, owner: 'joint', category: 'c1' }],
    } as Budget,
  }
  await page.route(`${SUPABASE}/rest/v1/tool_state?*`, async (route) => {
    await route.fulfill(list(route.request().url().includes('eq.hushallsbudget') ? [row] : []))
  })
  await page.route(`${SUPABASE}/rest/v1/rpc/sync_apply_tool_state`, async (route) => {
    const { p_tool, p_data } = route.request().postDataJSON() as { p_tool: string; p_data: Budget }
    if (p_tool === row.tool) { row.data = p_data; row.revision++ }
    await route.fulfill({ json: { status: 'applied', revisions: { [`tool_state:${p_tool}`]: row.revision } } })
  })
  const electricity = page.getByRole('textbox', { name: 'El, kronor per månad' })

  await page.goto('/#/hushallsbudget?view=costs')
  await electricity.fill('1750')
  await page.getByRole('link', { name: 'Till Hemma' }).click()
  await expect.poll(() => row.data.costs[0].amount).toBe(1_750)

  await page.goto('/#/hushallsbudget?view=costs')
  await expect(electricity).toHaveValue(/^1\s750$/)
  await electricity.fill('1800')
  await page.reload()
  await expect(electricity).toHaveValue(/^1\s800$/)

  await page.getByRole('button', { name: 'Mer för Vatten' }).click()
  await page.getByRole('menuitem', { name: 'Ta bort' }).click()
  await expect.poll(() => row.data.costs.map(({ id }) => id)).toEqual(['k1'])
  await page.getByRole('button', { name: 'Ångra' }).click()
  await expect.poll(() => row.data.costs.map(({ id }) => id)).toEqual(['k1', 'k2'])
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Vatten, kronor per månad' })).toHaveValue('600')
  expect(errors).toEqual([])
})
