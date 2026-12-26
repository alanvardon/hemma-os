import { describe, expect, it, vi } from 'vitest'
import { CONSENT_WARNING_DAYS, consentStatus } from './bank-consent'
import type { BankAccount } from './bank-feed-store'
import { stockholmTodayISO } from './date'
import { bankAccessEnds, bankItems, type BankAccessEnd } from './bank-deadlines'
import { rateEnds, rateItems, RATE_END_NOTICE_DAYS, type RateEnd, type RateEndData } from './deadlines'
import { needsAttention, status, timelineEntries } from './huskalendern'
import { groupLoanParts } from './mortgage'
import type { LoanPart, Mortgage, RatePeriod } from './mortgage'

// Both modules are pure. This only runs, and fails the whole file, if something
// either of them imports starts to load the Supabase client.
vi.mock('./supabase', () => { throw new Error('the deadline modules must not load the Supabase client') })

// ── Fixtures: a fictional household ───────────────────────────────────────────
const TODAY = '2026-12-01'
const END = '2027-01-14'

function mortgage(over: Partial<Mortgage> = {}): Mortgage {
  return {
    id: 'agreement', created_at: '2024-01-15T09:00:00Z', bank_id: 'bank', label: 'Bolån',
    start_date: '2024-01-15', archived: false, end_date: null, ...over,
  }
}
function part(id: string, over: Partial<LoanPart> = {}): LoanPart {
  return {
    id, created_at: '2024-01-15T09:00:00Z', label: id, loan_number: '', start_balance: 1_250_000,
    start_date: '2024-01-15', archived: false, mortgage_id: 'agreement', ...over,
  }
}
/** By default a three-year bunden rate that ends on END. */
function period(partId: string, over: Partial<RatePeriod> = {}): RatePeriod {
  return {
    id: `${partId}-${over.start_date ?? 'now'}`, created_at: '2024-01-15T09:00:00Z', loan_part_id: partId,
    start_date: '2024-01-15', end_date: END, rate: 3.85, rate_type: 'bunden', ...over,
  }
}
/** What comes after END: a three-month rörlig rate, starting the day after unless told otherwise. */
const next = (partId: string, over: Partial<RatePeriod> = {}) =>
  period(partId, { start_date: '2027-01-15', end_date: '2027-04-14', rate: 2.95, rate_type: 'rörlig', ...over })

const loan = (over: Partial<RateEndData> = {}): RateEndData =>
  ({ mortgages: [mortgage()], parts: [part('Del 1')], periods: [period('Del 1')], payments: [], ...over })

const NOW = Date.parse('2026-12-03T12:00:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const at = (ms: number) => new Date(ms).toISOString()

function card(id: string, over: Partial<BankAccount> = {}): BankAccount {
  return {
    id, user_id: 'user-a', household_id: 'house', display_name: 'Kreditkort', masked_identifier: null,
    currency: 'SEK', fronted_by: 'a', synced_through: null, last_sync_at: null, last_sync_error: null,
    aspsp_name: 'SEB Kort', aspsp_country: 'SE', consent_valid_until: '2027-05-20T10:00:00+00:00', ...over,
  }
}

const titles = {
  rateEnd: (rate: RateEnd) => `Villkorsändringsdag: ${rate.partLabels.join(', ')}`,
  bankAccess: (access: BankAccessEnd) => `${access.expired ? 'Bankåtkomsten har gått ut' : 'Bankåtkomst går ut'}: ${access.bank} (${access.userId})`,
}
/** Both kinds together, as Huskalendern shows them. */
const autoItems = (rates: RateEnd[], access: BankAccessEnd[], words: typeof titles) =>
  [...rateItems(rates, words.rateEnd), ...bankItems(access, words.bankAccess)]

// ── Rate dates ────────────────────────────────────────────────────────────────
describe('rateEnds', () => {
  it("makes one row of a bunden and a rörlig part that end the same day (the plan's example)", () => {
    const data = loan({
      parts: [part('Del 1'), part('Del 2')],
      periods: [period('Del 1'), period('Del 2', { start_date: '2026-10-15', rate: 2.95, rate_type: 'rörlig' })],
    })
    // 1 December to 14 January: 30 days left of December, then 14.
    expect(rateEnds(data, TODAY)).toEqual([{ endDate: END, daysLeft: 44, partLabels: ['Del 1', 'Del 2'] }])
  })

  it('finds no date for an open-ended period, a part without rates or a lapsed period', () => {
    const data = loan({
      parts: [part('Öppen'), part('Utan ränta'), part('Utgången')],
      periods: [period('Öppen', { end_date: null, rate_type: 'rörlig' }), period('Utgången', { end_date: '2026-11-30' })],
    })
    expect(rateEnds(data, TODAY)).toEqual([])
  })

  it('keeps the row on the day itself and drops it the day after, like Bolånekoll', () => {
    expect(rateEnds(loan(), END)).toEqual([{ endDate: END, daysLeft: 0, partLabels: ['Del 1'] }])
    expect(rateEnds(loan(), '2027-01-15')).toEqual([])
  })

  it('gives different dates separate rows, in date order', () => {
    const data = loan({
      parts: [part('Sen'), part('Tidig'), part('Mellan')],
      periods: [
        period('Sen', { end_date: '2029-01-14' }), period('Tidig', { end_date: '2026-12-30' }), period('Mellan'),
      ],
    })
    expect(rateEnds(data, TODAY).map((rate) => [rate.endDate, rate.partLabels])).toEqual([
      ['2026-12-30', ['Tidig']], [END, ['Mellan']], ['2029-01-14', ['Sen']],
    ])
  })

  it('returns part names as they are stored, an empty one too', () => {
    const data = loan({
      parts: [part('p1', { label: '' }), part('p2', { label: 'Del 2 ' })], periods: [period('p1'), period('p2')],
    })
    expect(rateEnds(data, TODAY)[0].partLabels).toEqual(['', 'Del 2 '])
  })

  it('counts across a leap day', () => {
    // 2028 is a leap year: 1 February to 1 March is 29 days.
    const data = loan({ periods: [period('Del 1', { end_date: '2028-03-01' })] })
    expect(rateEnds(data, '2028-02-01')).toMatchObject([{ endDate: '2028-03-01', daysLeft: 29 }])
    // The day after 28 February is the 29th that year, so only that start is the next rate.
    const february = (start_date: string) => loan({
      periods: [period('Del 1', { end_date: '2028-02-28' }), next('Del 1', { start_date, end_date: null })],
    })
    expect(rateEnds(february('2028-02-29'), '2028-02-01')).toEqual([])
    expect(rateEnds(february('2028-03-01'), '2028-02-01')).toHaveLength(1)
  })

  it('has nothing to show for empty data, and never guesses from an unreadable date', () => {
    expect(rateEnds({ mortgages: [], parts: [], periods: [], payments: [] }, TODAY)).toEqual([])
    expect(rateEnds(loan({ periods: [period('Del 1', { end_date: 'okänt' })] }), TODAY)).toEqual([])
    expect(rateEnds(loan({ periods: [period('Del 1', { end_date: '' })] }), TODAY)).toEqual([])
  })

  describe('when the next rate is entered', () => {
    const both = { parts: [part('Del 1'), part('Del 2')] }
    const now = [period('Del 1'), period('Del 2')]

    it('drops the row once every part has one', () => {
      expect(rateEnds(loan({ ...both, periods: [...now, next('Del 1'), next('Del 2')] }), TODAY)).toEqual([])
      // Still so on the last day of the old rate.
      expect(rateEnds(loan({ ...both, periods: [...now, next('Del 1'), next('Del 2')] }), END)).toEqual([])
    })

    it('keeps the row for the part that lacks one, and names only that part', () => {
      expect(rateEnds(loan({ ...both, periods: [...now, next('Del 1')] }), TODAY))
        .toEqual([{ endDate: END, daysLeft: 44, partLabels: ['Del 2'] }])
    })

    it.each([
      ['starts one day late, which leaves a day without a rate', [next('Del 1', { start_date: '2027-01-16' })]],
      ['starts one day early, on the old rate’s last day', [next('Del 1', { start_date: '2027-01-14' })]],
      ['has no rate yet', [next('Del 1', { rate: null })]],
      ['belongs to another part', [next('Del 2')]],
      ['is entered twice, so the two disagree', [next('Del 1'), next('Del 1', { id: 'twice', rate: 3.1 })]],
    ])('keeps the row when the next period %s', (_name, following) => {
      expect(rateEnds(loan({ periods: [period('Del 1'), ...following] }), TODAY))
        .toEqual([{ endDate: END, daysLeft: 44, partLabels: ['Del 1'] }])
    })

    it('counts a next rate of 0 %, which is a rate', () => {
      expect(rateEnds(loan({ periods: [period('Del 1'), next('Del 1', { rate: 0 })] }), TODAY)).toEqual([])
    })
  })

  it('shows no date for an archived part or where two periods both claim today', () => {
    const data = loan({
      parts: [part('Arkiverad', { archived: true }), part('Dubbel')],
      periods: [
        period('Arkiverad'),
        period('Dubbel'), period('Dubbel', { id: 'conflict', start_date: '2025-01-15', end_date: '2027-06-14' }),
      ],
    })
    expect(rateEnds(data, TODAY)).toEqual([])
  })

  it('counts only the active agreement, plus older parts that belong to none', () => {
    const data = loan({
      mortgages: [
        mortgage({ id: 'old', label: 'Gamla banken', archived: true, end_date: '2026-06-01' }),
        mortgage({ id: 'new', label: 'Nya banken', start_date: '2026-06-01' }),
      ],
      parts: [
        part('Gammal del', { mortgage_id: 'old' }), part('Ny del', { mortgage_id: 'new' }),
        part('Del utan avtal', { mortgage_id: null }),
      ],
      // The old agreement's part would come first if it counted.
      periods: [
        period('Gammal del', { end_date: '2026-12-20' }), period('Ny del'),
        period('Del utan avtal', { end_date: '2027-03-31' }),
      ],
    })
    expect(rateEnds(data, TODAY).map((rate) => [rate.endDate, rate.partLabels]))
      .toEqual([[END, ['Ny del']], ['2027-03-31', ['Del utan avtal']]])
  })

  it("has exactly Bolånekoll's dates, days and parts while no next rate is entered", () => {
    const parts = [
      part('Del 1'), part('Del 2'), part('Del 3'), part('Öppen'), part('Utgången'), part('Dubbel'),
      part('Arkiverad', { archived: true }),
    ]
    const periods = [
      period('Del 1', { end_date: '2028-06-30' }), period('Del 2', { rate_type: 'rörlig' }), period('Del 3'),
      period('Öppen', { end_date: null }), period('Utgången', { end_date: '2026-08-31' }),
      period('Dubbel'), period('Dubbel', { id: 'conflict', start_date: '2026-01-15' }),
      period('Arkiverad', { end_date: '2026-12-24' }),
    ]
    const bolanekoll = groupLoanParts(parts, periods, [], TODAY).filter((group) => !group.is_catchall)
    const rates = rateEnds(loan({ parts, periods }), TODAY)
    expect(rates).toEqual(bolanekoll.map((group) => ({
      endDate: group.end_date, daysLeft: group.days_left, partLabels: group.parts.map((p) => p.label),
    })))
    // Not equal because both are empty.
    expect(rates.map((rate) => rate.endDate)).toEqual([END, '2028-06-30'])
  })
})

// ── Bank access ───────────────────────────────────────────────────────────────
describe('bankAccessEnds', () => {
  it('makes one row of two cards from the same bank and person', () => {
    const ends = bankAccessEnds([card('c1'), card('c2', { display_name: 'Extrakort' })], NOW)
    expect(ends).toEqual([{
      key: 'bank:user-a:SE:SEB Kort', userId: 'user-a', bank: 'SEB Kort',
      validUntil: '2027-05-20T10:00:00+00:00', date: '2027-05-20',
      // 3 December 12:00 to 20 May 10:00 is 167 days and 22 hours, rounded up.
      daysLeft: 168, expired: false,
    }])
  })

  it('uses the earliest known date when the cards differ, whatever their order', () => {
    const cards = [
      card('late', { consent_valid_until: '2027-05-20T10:00:00+00:00' }),
      card('unknown', { consent_valid_until: null }),
      card('early', { consent_valid_until: '2026-12-10T08:00:00+00:00' }),
    ]
    for (const order of [cards, cards.toReversed()]) {
      expect(bankAccessEnds(order, NOW)).toMatchObject([{ validUntil: '2026-12-10T08:00:00+00:00', date: '2026-12-10', daysLeft: 7 }])
    }
  })

  it('compares moments, not text, when the offsets differ', () => {
    // 00:30+02:00 is 22:30 UTC the day before, so it is the earlier one though its text sorts last.
    const ends = bankAccessEnds([
      card('c1', { consent_valid_until: '2027-05-19T23:00:00+00:00' }),
      card('c2', { consent_valid_until: '2027-05-20T00:30:00+02:00' }),
    ], NOW)
    expect(ends).toMatchObject([{ validUntil: '2027-05-20T00:30:00+02:00' }])
  })

  it('keeps people, banks and countries apart, earliest first', () => {
    const ends = bankAccessEnds([
      card('c1', { consent_valid_until: '2027-05-20T10:00:00+00:00' }),
      card('c2', { user_id: 'user-b', consent_valid_until: '2027-02-01T10:00:00+00:00' }),
      card('c3', { aspsp_name: 'DNB', aspsp_country: 'NO', consent_valid_until: '2027-04-01T10:00:00+00:00' }),
      card('c4', { aspsp_name: 'DNB', aspsp_country: 'SE', consent_valid_until: '2027-03-01T10:00:00+00:00' }),
    ], NOW)
    expect(ends.map((end) => [end.userId, end.bank, end.date])).toEqual([
      ['user-b', 'SEB Kort', '2027-02-01'], ['user-a', 'DNB', '2027-03-01'],
      ['user-a', 'DNB', '2027-04-01'], ['user-a', 'SEB Kort', '2027-05-20'],
    ])
    expect(new Set(ends.map((end) => end.key)).size).toBe(4)
  })

  it('goes by whose login it is, not by whose card it is', () => {
    expect(bankAccessEnds([card('c1'), card('c2', { fronted_by: 'b' })], NOW)).toMatchObject([{ userId: 'user-a' }])
  })

  it('gives each card without a bank name its own row, under its own name', () => {
    const ends = bankAccessEnds([
      card('c1', { aspsp_name: null, aspsp_country: null, display_name: 'Matkortet' }),
      card('c2', { aspsp_name: ' ', aspsp_country: null, display_name: 'Matkortet' }),
      // Named like a bank, but not known to be from it.
      card('c3', { aspsp_name: null, display_name: 'SEB Kort' }),
      card('c4'),
    ], NOW)
    expect(ends.map((end) => end.bank).sort()).toEqual(['Matkortet', 'Matkortet', 'SEB Kort', 'SEB Kort'])
    expect(new Set(ends.map((end) => end.key)).size).toBe(4)
  })

  it('shows no row without a readable date', () => {
    const unknown = [null, '', ' ', 'infinity', 'okänt'].map((value, n) => card(`c${n}`, { consent_valid_until: value, aspsp_name: `Bank ${n}` }))
    expect(bankAccessEnds(unknown, NOW)).toEqual([])
    expect(bankAccessEnds([], NOW)).toEqual([])
  })

  it('says that an access has expired, from the very moment it does', () => {
    const access = (ms: number) => bankAccessEnds([card('c1', { consent_valid_until: at(ms) })], NOW)[0]
    expect(access(NOW + 1)).toMatchObject({ expired: false, daysLeft: 1 })
    expect(access(NOW)).toMatchObject({ expired: true, daysLeft: 0, date: '2026-12-03' })
    expect(access(NOW - 5 * DAY)).toMatchObject({ expired: true, daysLeft: 0, date: '2026-11-28' })
  })

  describe('when the bank has ended the access before its date', () => {
    const ended = { last_sync_error: 'consent_expired' }

    it('shows it as expired today, not on the date that no longer holds', () => {
      // NOW is 3 December in Stockholm; the stored date is 20 May.
      expect(bankAccessEnds([card('c1', ended)], NOW)).toMatchObject([{ expired: true, daysLeft: 0, date: '2026-12-03' }])
      // 23:30 UTC is already the next day in Stockholm.
      expect(bankAccessEnds([card('c1', ended)], Date.parse('2026-12-03T23:30:00Z'))).toMatchObject([{ date: '2026-12-04' }])
    })

    it('shows it also when no date is known: that it has ended is', () => {
      expect(bankAccessEnds([card('c1', { ...ended, consent_valid_until: null })], NOW))
        .toMatchObject([{ expired: true, daysLeft: 0, date: '2026-12-03', validUntil: null }])
    })

    it('keeps the real date once that has passed', () => {
      expect(bankAccessEnds([card('c1', { ...ended, consent_valid_until: at(NOW - 5 * DAY) })], NOW))
        .toMatchObject([{ expired: true, date: '2026-11-28' }])
    })

    it('counts before a card at the same bank that still works', () => {
      const cards = [card('works', { consent_valid_until: at(NOW + 3 * DAY) }), card('ended', ended)]
      for (const order of [cards, cards.toReversed()]) {
        expect(bankAccessEnds(order, NOW)).toMatchObject([{ expired: true, date: '2026-12-03' }])
      }
    })

    it.each(['bank_unavailable', 'server_error'])('is not the case for %s, which passes', (last_sync_error) => {
      expect(bankAccessEnds([card('c1', { last_sync_error })], NOW)).toMatchObject([{ expired: false, date: '2027-05-20' }])
    })
  })

  it.each([
    // Winter is UTC+1: 23:30 is 00:30 the next day, and 22:59 is 23:59 the same day.
    ['2027-01-14T23:30:00+00:00', '2027-01-15'], ['2027-01-14T22:59:00+00:00', '2027-01-14'],
    // Summer is UTC+2, so 22:30 is already 00:30 the next day.
    ['2027-06-14T22:30:00+00:00', '2027-06-15'], ['2027-06-14T21:59:00+00:00', '2027-06-14'],
    // New Year in Stockholm comes an hour before it does in UTC.
    ['2026-12-31T23:30:00+00:00', '2027-01-01'],
  ])('puts an expiry at %s on %s, the day in Stockholm', (consent_valid_until, date) => {
    expect(bankAccessEnds([card('c1', { consent_valid_until })], NOW)).toMatchObject([{ date }])
  })
})

// ── Calendar rows ─────────────────────────────────────────────────────────────
describe('the automatic rows', () => {
  const access = (over: Partial<BankAccessEnd> = {}): BankAccessEnd => ({ ...bankAccessEnds([card('c1')], NOW)[0], ...over })

  it('shapes a rate date as a contract from Bolånekoll', () => {
    expect(autoItems(rateEnds(loan(), TODAY), [], titles)).toEqual([{
      id: 'auto:rate-end:2027-01-14', created_at: '', type: 'contract', title: 'Villkorsändringsdag: Del 1',
      category: 'avtal', date: END, cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null,
      auto: { source: 'rate-end', path: '/bolanekoll' },
    }])
    expect(RATE_END_NOTICE_DAYS).toBe(60)
  })

  it('shapes a bank access as a contract from Månadsavslut', () => {
    expect(autoItems([], [access()], titles)).toEqual([{
      id: 'auto:bank-access:bank:user-a:SE:SEB Kort', created_at: '', type: 'contract',
      title: 'Bankåtkomst går ut: SEB Kort (user-a)', category: 'avtal', date: '2027-05-20', cost: null,
      vendor: null, interval_years: null, remind_days: CONSENT_WARNING_DAYS, notes: null,
      auto: { source: 'bank-access', path: '/manadsavslut' },
    }])
    const [expired] = autoItems([], [access({ expired: true })], titles)
    expect(expired.title).toBe('Bankåtkomsten har gått ut: SEB Kort (user-a)')
    expect(expired.auto).toEqual({ source: 'bank-access', path: '/manadsavslut', expired: true })
    // Ended early by the bank: it stands on today, and is overdue there.
    const ended = bankAccessEnds([card('c1', { last_sync_error: 'consent_expired' })], NOW)
    expect(status(autoItems([], ended, titles)[0], '2026-12-03')).toBe('overdue')
  })

  it('gives every row its own id, the same one each time', () => {
    const rates = rateEnds(loan({
      parts: [part('Del 1'), part('Del 2')], periods: [period('Del 1'), period('Del 2', { end_date: '2028-01-14' })],
    }), TODAY)
    const ends = bankAccessEnds([
      card('c1'), card('c2', { user_id: 'user-b' }), card('c3', { aspsp_name: null }), card('c4', { aspsp_name: null }),
    ], NOW)
    const ids = () => autoItems(rates, ends, titles).map((item) => item.id)
    expect(new Set(ids()).size).toBe(6)
    expect(ids()).toEqual(ids())
    // Saved rows have a uuid, or `house-…` where the browser can't make one.
    expect(ids().every((id) => id.startsWith('auto:'))).toBe(true)
    // Neither renaming a part nor renewing the access makes it another row.
    const renewed = access({ validUntil: '2027-11-16T10:00:00+00:00', date: '2027-11-16' })
    expect(autoItems([], [renewed], titles)[0].id).toBe(autoItems([], [access()], titles)[0].id)
  })

  it('has nothing to show for no dates', () => {
    expect(autoItems([], [], titles)).toEqual([])
  })

  it('flags a rate date from 60 days before until the day itself', () => {
    // END is 14 January: 14 days in January, 31 in December and 15 in November make 60.
    const on = (today: string) => status(autoItems(rateEnds(loan(), today), [], titles)[0], today)
    expect(on('2026-11-14')).toBe('ok') // 61 days
    expect(on('2026-11-15')).toBe('soon') // 60 days
    expect(on(END)).toBe('soon') // 0 days
  })

  it('flags a bank access from 14 days before, and as overdue from the moment it expires', () => {
    const on = (validMs: number) => {
      const ends = bankAccessEnds([card('c1', { consent_valid_until: at(validMs) })], NOW)
      return status(autoItems([], ends, titles)[0], stockholmTodayISO(new Date(NOW)))
    }
    // Exactly 14 days is the first moment Månadsavslut warns.
    expect(consentStatus(at(NOW + 14 * DAY), NOW).warn).toBe(true)
    expect(on(NOW + 14 * DAY)).toBe('soon')
    // Four hours more is still 17 December, so the calendar is a little early (decision 4).
    expect(consentStatus(at(NOW + 14 * DAY + 4 * HOUR), NOW).warn).toBe(false)
    expect(on(NOW + 14 * DAY + 4 * HOUR)).toBe('soon')
    expect(on(NOW + 15 * DAY)).toBe('ok')
    expect(on(NOW + HOUR)).toBe('soon') // later today
    expect(on(NOW - HOUR)).toBe('overdue') // earlier today: it has expired, so "soon" would be wrong
    expect(on(NOW - DAY)).toBe('overdue')
  })

  it('lands in the timeline and the attention strip in date order', () => {
    const rates: RateEnd[] = rateEnds(loan(), TODAY)
    const items = autoItems(rates, [access(), access({ key: 'bank:user-b:SE:SEB Kort', date: '2026-12-10' })], titles)
    const nodes = timelineEntries(items, TODAY).flatMap((year) => year.nodes)
    expect(nodes.map((node) => node.date)).toEqual([TODAY, '2026-12-10', END, '2027-05-20'])
    expect(needsAttention(items, TODAY).map((item) => item.auto?.source)).toEqual(['bank-access', 'rate-end'])
  })
})
