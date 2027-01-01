/* rpc.ts — what the database functions do, on the demo's tables. The rules are
   those of supabase/migrations: a write must name the revision it was made from,
   and one that spans several rows changes all of them or none. */
import { buildSubmission, type IncomeItem, type SalarySubmission } from '../hushallsbudget'
import { DEMO_HOUSEHOLD, DEMO_USER } from './people'
import { DemoError, type Row, type Tables } from './rows'

type Revisions = Record<string, number | null>
type Args = Record<string, unknown>

export function createDemoRpc(tables: Tables, now: () => string): Record<string, (args: never) => unknown> {
  const rowsOf = (table: string): Row[] => (tables[table] ??= [])
  const find = (table: string, id: unknown) => rowsOf(table).find((row) => row.id === id)
  const remove = (table: string, gone: (row: Row) => boolean) => { tables[table] = rowsOf(table).filter((row) => !gone(row)) }
  const revisionOf = (row: Row | undefined) => row ? Number(row.revision ?? 1) : null
  const keyed = (table: string, rows: Row[]): Revisions =>
    Object.fromEntries(rows.map((row) => [`${table}:${String(row.id)}`, revisionOf(row)]))
  const deleted = (revisions: Revisions): Revisions => Object.fromEntries(Object.keys(revisions).map((key) => [key, null]))

  /** The answer when the caller has an old version, or null when it is current. */
  function conflict(current: Revisions, expected: Revisions = {}, exact = false) {
    const stale = Object.entries(current).some(([key, revision]) => (expected[key] ?? null) !== revision)
    return stale || (exact && Object.keys(current).length !== Object.keys(expected).length)
      ? { status: 'conflict', revisions: current } : null
  }
  const applied = (revisions: Revisions, more: Row = {}) => ({ status: 'applied', revisions, ...more })
  const invalid = (message: string) => new DemoError('22023', message)

  function change(row: Row, patch: Row): void {
    Object.assign(row, patch, { updated_at: now(), revision: Number(row.revision ?? 1) + 1 })
  }
  function add(table: string, row: Row): Row {
    const added = { created_at: now(), updated_at: now(), ...row, revision: 1 }
    rowsOf(table).push(added)
    return added
  }

  /** The agreement a payment belongs to follows from its loan part. */
  function checkPayment(row: Row, existing: Row | undefined): Row {
    if (row.loan_part_id) return { ...row, mortgage_id: find('mortgage_loan_parts', row.loan_part_id)?.mortgage_id ?? null }
    if (row.kind === 'down_payment' && row.mortgage_id == null && (existing?.mortgage_id != null || !existing)) {
      throw invalid('down payment requires a mortgage agreement')
    }
    return row
  }

  function identity() {
    const people = rowsOf('household_people').map((person) => {
      const member = rowsOf('household_members').find((m) => m.email === person.assigned_email)
      return { ...person, display_name: member?.display_name ?? person.assigned_email ?? `Person ${String(person.slot).toUpperCase()}` }
    })
    return {
      household_id: DEMO_HOUSEHOLD,
      my_person_id: rowsOf('household_people').find((p) => p.assigned_email === DEMO_USER.email)?.id ?? null,
      my_profile_name: rowsOf('household_members').find((m) => m.user_id === DEMO_USER.id)?.profile_name ?? null,
      people,
    }
  }
  const nameOf = (slot: 'a' | 'b') => String((identity().people as Row[]).find((p) => p.slot === slot)?.display_name ?? '')
  const isMine = (slot: unknown) => {
    const person = rowsOf('household_people').find((p) => p.slot === slot)
    return !person?.assigned_email || person.assigned_email === DEMO_USER.email
  }

  function month(id: unknown): Row {
    const row = find('salary_submissions', id)
    if (!row) throw new DemoError('42501', 'not your salary month')
    return row
  }
  function payerMonth(id: unknown): Row {
    const row = month(id)
    if (!isMine(row.transfer_from)) throw new DemoError('42501', 'not the payer')
    return row
  }
  const confirmation = (id: unknown) => rowsOf('salary_transfer_confirmations').find((row) => row.submission_id === id)
  function settlement(id: unknown, asPayer = false): Row {
    const row = find('monthend_payments', id)
    if (!row) throw new DemoError('P0002', 'no settlement')
    if (!row.from_person || !(Number(row.amount) > 0)) throw invalid('no transfer to confirm')
    if (asPayer && !isMine(row.from_person)) throw new DemoError('42501', 'not the payer')
    return row
  }
  const settlementConfirmation = (id: unknown) => rowsOf('monthend_transfer_confirmations').find((row) => row.payment_id === id)
  const EMPTY = { confirmed_at: null, confirmed_from: null, confirmed_amount: null, confirmed_via: null }

  function saveCv(table: string, args: { p_id: string; p_expected_revision: number; p_payload: Row }): number {
    const row = find(table, args.p_id)
    if ((revisionOf(row) ?? 0) !== args.p_expected_revision) throw new DemoError('CV409', 'revision conflict')
    if (row) change(row, { payload: args.p_payload })
    else add(table, { id: args.p_id, owner_id: DEMO_USER.id, payload: args.p_payload })
    return args.p_expected_revision + 1
  }
  function deleteCv(table: string, args: { p_id: string; p_expected_revision: number }): null {
    if (revisionOf(find(table, args.p_id)) !== args.p_expected_revision) throw new DemoError('CV409', 'revision conflict')
    remove(table, (row) => row.id === args.p_id)
    return null
  }

  return {
    // ── the household ──
    claim_household: () => DEMO_HOUSEHOLD,
    household_identity: identity,
    household_roster: () => rowsOf('household_members').map((member) => ({
      ...member, slot: rowsOf('household_people').find((p) => p.assigned_email === member.email)?.slot ?? null,
    })),
    set_my_profile_name: ({ p_name }: { p_name: string | null }) => {
      const me = rowsOf('household_members').find((m) => m.user_id === DEMO_USER.id)
      if (me) Object.assign(me, { profile_name: p_name, display_name: p_name ?? me.email })
      return null
    },
    assign_household_people: ({ p_slot_a_email: a, p_slot_b_email: b }: { p_slot_a_email: string | null; p_slot_b_email: string | null }) => {
      if (a && a === b) throw new DemoError('P0001', 'duplicate person email')
      for (const email of [a, b]) {
        if (email && !rowsOf('household_members').some((m) => m.email === email)) throw new DemoError('P0001', 'unknown person email')
      }
      for (const person of rowsOf('household_people')) person.assigned_email = (person.slot === 'a' ? a : b) || null
      return identity()
    },

    // ── rows and settings ──
    sync_apply_rows: (args: { p_resource: string; p_rows: Row[]; p_expected_revisions: Revisions; p_seed?: boolean }) => {
      const { p_resource: table, p_seed: seed } = args
      const current: Revisions = Object.fromEntries(args.p_rows.map((row) => [`${table}:${String(row.id)}`, revisionOf(find(table, row.id))]))
      const stale = seed ? null : conflict(current, args.p_expected_revisions)
      if (stale) return stale
      const checked = args.p_rows.map((row) => table === 'mortgage_payments' ? checkPayment(row, find(table, row.id)) : row)
      for (const row of checked) {
        const existing = find(table, row.id)
        if (!existing) add(table, table === 'mortgages' ? { income_surcharge: null, ...row } : row)
        else if (!seed) change(existing, row)
      }
      return applied(keyed(table, checked.map((row) => find(table, row.id) as Row)))
    },
    sync_delete_rows: (args: { p_resource: string; p_ids: string[]; p_expected_revisions: Revisions }) => {
      const table = args.p_resource
      const current: Revisions = Object.fromEntries(args.p_ids.map((id) => [`${table}:${id}`, revisionOf(find(table, id))]))
      const stale = conflict(current, args.p_expected_revisions)
      if (stale) return stale
      remove(table, (row) => args.p_ids.includes(String(row.id)))
      if (table === 'salary_submissions') {
        tables.salary_transfer_confirmations = rowsOf('salary_transfer_confirmations').filter((row) => !args.p_ids.includes(String(row.submission_id)))
      }
      return applied(deleted(current))
    },
    sync_apply_tool_state: (args: { p_tool: string; p_data: unknown; p_expected_revision: number | null; p_seed?: boolean }) => {
      const key = `tool_state:${args.p_tool}`
      const row = rowsOf('tool_state').find((r) => r.tool === args.p_tool)
      const revision = revisionOf(row)
      if (args.p_seed && row) return applied({ [key]: revision })
      const stale = conflict({ [key]: revision }, { [key]: args.p_expected_revision })
      if (stale) return stale
      if (row) change(row, { data: args.p_data })
      else add('tool_state', { tool: args.p_tool, data: args.p_data })
      return applied({ [key]: (revision ?? 0) + 1 })
    },

    // ── Månadsavslut ──
    sync_settle_items: (args: { p_payment: Row; p_expected_revisions: Revisions }) => {
      const payment = args.p_payment
      const ids = Array.isArray(payment.item_ids) ? payment.item_ids.map(String) : []
      const stale = conflict({
        [`monthend_payments:${String(payment.id)}`]: revisionOf(find('monthend_payments', payment.id)),
        ...Object.fromEntries(ids.map((id) => [`monthend_items:${id}`, revisionOf(find('monthend_items', id))])),
      }, args.p_expected_revisions)
      if (stale) return stale
      const items = ids.map((id) => find('monthend_items', id)).filter((row) => row !== undefined)
      for (const item of items) change(item, { paid: true, payment_id: payment.id })
      if (payment.from_person && Number(payment.amount) > 0) rowsOf('monthend_transfer_confirmations').push({ payment_id: payment.id, requested_at: now(), ...EMPTY })
      return applied({ ...keyed('monthend_payments', [add('monthend_payments', payment)]), ...keyed('monthend_items', items) })
    },
    sync_unsettle_payment: (args: { p_id: string; p_expected_revisions: Revisions }) => {
      const payment = `monthend_payments:${args.p_id}`
      const items = rowsOf('monthend_items').filter((row) => row.payment_id === args.p_id)
      const stale = conflict({ [payment]: revisionOf(find('monthend_payments', args.p_id)), ...keyed('monthend_items', items) }, args.p_expected_revisions, true)
      if (stale) return stale
      remove('monthend_payments', (row) => row.id === args.p_id)
      remove('monthend_transfer_confirmations', (row) => row.payment_id === args.p_id)
      for (const item of items) change(item, { paid: false, payment_id: null })
      return applied({ [payment]: null, ...keyed('monthend_items', items) })
    },
    bank_left_to_sort: () => ({}),
    confirm_monthend_transfer: (args: { p_payment_id: string; p_expected_from: string; p_expected_amount: number }) => {
      const row = settlement(args.p_payment_id, true)
      if (row.from_person !== args.p_expected_from || row.amount !== args.p_expected_amount) throw new DemoError('40001', 'settlement transfer changed')
      const known = settlementConfirmation(row.id)
      if (known?.confirmed_at && known.confirmed_from === row.from_person && known.confirmed_amount === row.amount) {
        return { status: 'already_confirmed', confirmed_at: known.confirmed_at }
      }
      const confirmed = { confirmed_at: now(), confirmed_from: row.from_person, confirmed_amount: row.amount, confirmed_via: 'app' }
      if (known) Object.assign(known, confirmed)
      else rowsOf('monthend_transfer_confirmations').push({ payment_id: row.id, requested_at: null, ...confirmed })
      return { status: 'confirmed', confirmed_at: confirmed.confirmed_at }
    },
    undo_monthend_transfer_confirmation: ({ p_payment_id: id }: { p_payment_id: string }) => {
      settlement(id, true)
      const known = settlementConfirmation(id)
      if (!known?.confirmed_at) return 'not_confirmed'
      if (known.requested_at) Object.assign(known, EMPTY)
      else remove('monthend_transfer_confirmations', (row) => row === known)
      return 'undone'
    },
    request_monthend_transfer_email: ({ p_payment_id }: { p_payment_id: string }) => { settlement(p_payment_id); return 'queued' },

    // ── Bolånekoll ──
    sync_delete_mortgage_loan_part: (args: { p_loan_part_id: string; p_expected_revisions: Revisions }) => {
      const own = (table: string) => rowsOf(table).filter((row) => row.loan_part_id === args.p_loan_part_id)
      const current: Revisions = {
        [`mortgage_loan_parts:${args.p_loan_part_id}`]: revisionOf(find('mortgage_loan_parts', args.p_loan_part_id)),
        ...keyed('mortgage_payments', own('mortgage_payments')), ...keyed('mortgage_rate_periods', own('mortgage_rate_periods')),
      }
      const stale = conflict(current, args.p_expected_revisions, true)
      if (stale) return stale
      for (const table of ['mortgage_payments', 'mortgage_rate_periods']) remove(table, (row) => row.loan_part_id === args.p_loan_part_id)
      remove('mortgage_loan_parts', (row) => row.id === args.p_loan_part_id)
      return applied(deleted(current))
    },
    sync_change_mortgage_bank: (args: {
      p_old_mortgage_id: string; p_expected_old_revision: number; p_new_mortgage: Row; p_new_parts: Row[]; p_effective_date: string
    }) => {
      const old = find('mortgages', args.p_old_mortgage_id)
      if (!old || old.archived || revisionOf(old) !== args.p_expected_old_revision) {
        return { status: 'conflict', revisions: { [`mortgages:${args.p_old_mortgage_id}`]: revisionOf(old) } }
      }
      if (!find('mortgage_banks', args.p_new_mortgage.bank_id)) throw invalid('bank is not in caller household')
      const from = args.p_effective_date
      if (old.start_date && from < String(old.start_date)) throw invalid('effective date precedes agreement start')
      change(old, { archived: true, end_date: from })
      const mortgage = add('mortgages', { ...args.p_new_mortgage, start_date: from, archived: false, end_date: null, income_surcharge: null })
      const parts = args.p_new_parts.map((part) => add('mortgage_loan_parts', {
        id: part.id, mortgage_id: mortgage.id, label: part.label, loan_number: '', archived: false,
        start_balance: part.balance, start_date: from, original_balance: part.balance, original_date: from,
        planned_amortization: part.planned_amortization ?? null,
        planned_amortization_start: part.planned_amortization != null ? from : null, planned_amortization_end: null,
      }))
      return applied({ ...keyed('mortgages', [old, mortgage]), ...keyed('mortgage_loan_parts', parts) }, { mortgage, old_mortgage: old, parts })
    },
    sync_revert_mortgage_bank_change: (args: { p_mortgage_id: string; p_expected_revisions: Revisions }) => {
      const id = args.p_mortgage_id
      const mortgage = find('mortgages', id)
      if (!mortgage) return { status: 'conflict', revisions: { [`mortgages:${id}`]: null } }
      if (mortgage.archived) throw invalid('mortgage agreement is not active')
      const previous = rowsOf('mortgages').filter((row) => row.archived && row.end_date === mortgage.start_date)
      if (previous.length !== 1) throw invalid('no unambiguous previous agreement')
      const parts = rowsOf('mortgage_loan_parts').filter((row) => row.mortgage_id === id)
      const uses = (row: Row) => row.mortgage_id === id || parts.some((part) => part.id === row.loan_part_id)
      if (rowsOf('mortgage_payments').some(uses) || rowsOf('mortgage_rate_periods').some(uses)) {
        throw invalid('mortgage agreement has recorded transactions')
      }
      const gone = { ...keyed('mortgages', [mortgage]), ...keyed('mortgage_loan_parts', parts) }
      const stale = conflict({ ...gone, ...keyed('mortgages', previous) }, args.p_expected_revisions, true)
      if (stale) return stale
      remove('mortgage_loan_parts', (row) => row.mortgage_id === id)
      remove('mortgages', (row) => row.id === id)
      change(previous[0], { archived: false, end_date: null })
      return applied({ ...deleted(gone), ...keyed('mortgages', previous) }, { mortgage: previous[0] })
    },

    // ── Löner ──
    save_salary_half: (args: { p_month: string; p_slot: 'a' | 'b'; p_items: IncomeItem[]; p_note: string | null; p_expected_updated_at: string | null }) => {
      const drafts = () => rowsOf('salary_submission_drafts').filter((row) => row.month === args.p_month)
      if (rowsOf('salary_submissions').some((row) => row.month === args.p_month)) return { status: 'already_logged' }
      const existing = drafts().find((row) => row.slot === args.p_slot)
      if ((existing?.updated_at ?? null) !== args.p_expected_updated_at) throw new DemoError('40001', 'salary half conflict')
      if (!existing && !isMine(args.p_slot)) throw new DemoError('42501', 'not your salary')
      const half = { income_items: args.p_items, note: args.p_note, submitted_via: 'app', updated_at: now() }
      if (existing) Object.assign(existing, half)
      else rowsOf('salary_submission_drafts').push({ month: args.p_month, slot: args.p_slot, ...half })
      const a = drafts().find((row) => row.slot === 'a'), b = drafts().find((row) => row.slot === 'b')
      if (!a || !b) return { status: 'pending', updated_at: half.updated_at }
      const submission = buildSubmission({
        month: args.p_month, incomesA: a.income_items as IncomeItem[], incomesB: b.income_items as IncomeItem[],
        personAName: nameOf('a'), personBName: nameOf('b'), note: [a.note, b.note].filter(Boolean).join(' · '),
      })
      if (submission.income_a + submission.income_b <= 0) return { status: 'zero_total', updated_at: half.updated_at }
      const id = crypto.randomUUID()
      add('salary_submissions', { id, ...submission })
      if (submission.transfer_amount >= 0.5) rowsOf('salary_transfer_confirmations').push({ submission_id: id, requested_at: now(), ...EMPTY })
      remove('salary_submission_drafts', (row) => row.month === args.p_month)
      return { status: 'finalized', updated_at: null }
    },
    confirm_salary_transfer: (args: { p_submission_id: string; p_expected_from: string; p_expected_amount: number }) => {
      const row = payerMonth(args.p_submission_id) as Row & SalarySubmission
      if (row.transfer_from !== args.p_expected_from || row.transfer_amount !== args.p_expected_amount) throw new DemoError('40001', 'salary transfer changed')
      if (row.transfer_amount < 0.5) throw invalid('no transfer to confirm')
      const known = confirmation(row.id)
      if (known?.confirmed_at && known.confirmed_from === row.transfer_from && known.confirmed_amount === row.transfer_amount) {
        return { status: 'already_confirmed', confirmed_at: known.confirmed_at }
      }
      const confirmed = { confirmed_at: now(), confirmed_from: row.transfer_from, confirmed_amount: row.transfer_amount, confirmed_via: 'app' }
      if (known) Object.assign(known, confirmed)
      else rowsOf('salary_transfer_confirmations').push({ submission_id: row.id, requested_at: null, ...confirmed })
      return { status: 'confirmed', confirmed_at: confirmed.confirmed_at }
    },
    undo_salary_transfer_confirmation: ({ p_submission_id: id }: { p_submission_id: string }) => {
      payerMonth(id)
      const known = confirmation(id)
      if (!known?.confirmed_at) return 'not_confirmed'
      if (known.requested_at) Object.assign(known, EMPTY)
      else tables.salary_transfer_confirmations = rowsOf('salary_transfer_confirmations').filter((row) => row !== known)
      return 'undone'
    },
    // Nothing is sent: there is nobody to send it to.
    request_salary_transfer_email: ({ p_submission_id }: { p_submission_id: string }) => { month(p_submission_id); return 'queued' },
    request_salary_results_email: ({ p_submission_id }: { p_submission_id: string }) => { month(p_submission_id); return 'queued' },
    salary_results_email_status: () => [],

    // ── CV ──
    save_cv_document: (args: never) => saveCv('cv_documents', args),
    save_cv_theme: (args: never) => saveCv('cv_themes', args),
    delete_cv_document: (args: never) => deleteCv('cv_documents', args),
    delete_cv_theme: (args: never) => deleteCv('cv_themes', args),
  } satisfies Record<string, (args: never) => unknown> as Record<string, (args: Args & never) => unknown>
}
