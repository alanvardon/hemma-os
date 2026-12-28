import { describe, it, expect } from 'vitest'
import { classifyToItemFields, makeItem, buildSettlement, computeOwed, netBalance, personalSums, triageMonthKeys, defaultTriageMonth, merchantKey, buildTreatmentHistory, suggestTreatment, inferSpendSign, flagDuplicates, itemsInPeriod, inScope, monthsLeft, monthToClose } from './manadsavslut'
import { normalizeItem } from './manadsavslut-store'
import type { Item } from './manadsavslut'

// A full Item with overridable fields, so settlement tests stay type-safe.
const item = (over: Partial<Item>): Item => ({
  id: 'x', created_at: '', date_purchased: '', description: '', enter_amount: 0,
  split: true, amount: 0, fronted_by: 'a', owed_by: 'b', paid: false, pending: false,
  payment_id: null, note: '', personal_items: [], personal_a: 0, personal_b: 0, source: 'manual', ...over,
})

// ── "ask later" (pending) triage — mirrors the vanilla manadsavslut.test.js ──
describe('pending ("ask later") triage', () => {
  it('classifyToItemFields flags a pending row with a provisional split', () => {
    expect(classifyToItemFields('pending', 'a')).toEqual({ split: true, owed_by: 'b', pending: true })
    expect(classifyToItemFields('pending', 'b')).toEqual({ split: true, owed_by: 'a', pending: true })
  })

  it('makeItem defaults pending to false and carries an explicit flag', () => {
    expect(makeItem({ enter_amount: 400, fronted_by: 'a' }).pending).toBe(false)
    const p = makeItem({ enter_amount: 400, split: true, fronted_by: 'a', pending: true })
    expect(p.pending).toBe(true)
    expect(p.amount).toBe(200) // provisional half retained while pending
  })

  it('buildSettlement ignores pending items so an undecided charge never settles', () => {
    const s = buildSettlement([
      item({ id: 'i1', amount: 150 }),
      item({ id: 'i2', amount: 100, pending: true }),
    ], {})
    expect(s.item_ids).toEqual(['i1'])
    expect(s.amount).toBe(150)

    const empty = buildSettlement([item({ id: 'p1', amount: 100, pending: true })], {})
    expect(empty.item_ids).toEqual([])
    expect({ from: empty.from_person, to: empty.to_person, amount: empty.amount })
      .toEqual({ from: null, to: null, amount: 0 })
  })

  it('a pending refund keeps a negative provisional amount but stays out of the math', () => {
    const refund = makeItem({ enter_amount: -200, split: true, fronted_by: 'a', pending: true })
    expect(refund.amount).toBe(-100)
    expect(refund.pending).toBe(true)
    const s = buildSettlement([item({ id: 'r1', amount: -100, pending: true })], {})
    expect(s.item_ids).toEqual([])
    expect(s.amount).toBe(0)
  })
})

// ── personal offsets: carve out personal spend before the 50/50 split ────────
// The line stays whole (enter_amount = one bank transaction); the carve-out
// lives in personal_a / personal_b and only adjusts the OWED share.
describe('computeOwed — personal offsets (Split only)', () => {
  it('no offset matches a plain half-split', () => {
    expect(computeOwed(800, true, 'a', 0, 0)).toBe(400)
  })

  it('payer-only personal: shrinks the shared base, non-payer owes half of the rest', () => {
    // Alex (payer) has 100 personal → shared 700 → Sam owes 350.
    expect(computeOwed(800, true, 'a', 100, 0)).toBe(350)
  })

  it("other-only personal: non-payer owes half the shared base PLUS their own personal", () => {
    // Sam (non-payer) has 150 personal → shared 650 → Sam owes 325 + 150 = 475.
    expect(computeOwed(800, true, 'a', 0, 150)).toBe(475)
  })

  it('both personal in one transaction (worked example)', () => {
    // Alex pays 800, personal_a 100, personal_b 150 → shared 550 → Sam owes 275 + 150 = 425.
    expect(computeOwed(800, true, 'a', 100, 150)).toBe(425)
  })

  it('direction flips with the payer: when B pays, A owes their own personal', () => {
    // Bob (b) pays 800, personal_a 100, personal_b 150 → shared 550 → Alex owes 275 + 100 = 375.
    expect(computeOwed(800, true, 'b', 100, 150)).toBe(375)
  })

  it('personal_a + personal_b === enter_amount → shared 0 → owed = the non-payer’s personal', () => {
    // Alex pays 500, personal_a 200, personal_b 300 → shared 0 → Sam owes 0 + 300 = 300.
    expect(computeOwed(500, true, 'a', 200, 300)).toBe(300)
  })

  it('owes-all (split=false) ignores personal entirely', () => {
    expect(computeOwed(800, false, 'a', 100, 150)).toBe(800)
  })

  it('rounds each component to 2dp', () => {
    // shared 101 → 50.5 half + 0 personal.
    expect(computeOwed(101, true, 'a', 0, 0)).toBe(50.5)
  })
})

describe('personalSums — per-person totals from the entry list', () => {
  it('sums an empty list to 0 / 0', () => {
    expect(personalSums([])).toEqual({ a: 0, b: 0 })
  })

  it('sums multiple entries per person', () => {
    const sums = personalSums([
      { person: 'a', amount: 100, note: 'powder' },
      { person: 'a', amount: 40, note: 'book' },
      { person: 'b', amount: 150, note: 'magazine' },
    ])
    expect(sums).toEqual({ a: 140, b: 150 })
  })
})

describe('makeItem — personal_items as the source of truth', () => {
  it('defaults to an empty list and untouched split when no entries', () => {
    const it = makeItem({ enter_amount: 400, fronted_by: 'a' })
    expect(it.personal_items).toEqual([])
    expect(it.personal_a).toBe(0)
    expect(it.personal_b).toBe(0)
    expect(it.amount).toBe(200)
  })

  it('derives the per-person sums and amount from the entry list', () => {
    const it = makeItem({
      enter_amount: 800, split: true, fronted_by: 'a',
      personal_items: [
        { person: 'a', amount: 100, note: 'powder' },
        { person: 'b', amount: 150, note: 'magazine' },
      ],
    })
    expect(it.personal_a).toBe(100)
    expect(it.personal_b).toBe(150)
    expect(it.amount).toBe(425) // shared 550 → Sam owes 275 + 150
    expect(it.personal_items).toHaveLength(2)
  })

  it('collapses several same-person entries into the derived sum', () => {
    const it = makeItem({
      enter_amount: 800, split: true, fronted_by: 'a',
      personal_items: [
        { person: 'a', amount: 100, note: 'powder' },
        { person: 'a', amount: 40, note: 'book' },
        { person: 'b', amount: 150, note: 'magazine' },
      ],
    })
    expect(it.personal_a).toBe(140)
    expect(it.personal_b).toBe(150)
    // shared 510 → Sam owes 255 + 150 = 405
    expect(it.amount).toBe(405)
  })

  it('drops zero/negative entries when deriving', () => {
    const it = makeItem({
      enter_amount: 800, split: true, fronted_by: 'a',
      personal_items: [
        { person: 'a', amount: 100, note: 'powder' },
        { person: 'a', amount: 0, note: 'free sample' },
      ],
    })
    expect(it.personal_a).toBe(100)
    expect(it.personal_items).toHaveLength(1)
  })
})

describe('normalizeItem — migration & defaults on read', () => {
  it('gives a pre-personal item an empty list', () => {
    const raw = { id: 'i1', enter_amount: 400 } as unknown as Item
    const n = normalizeItem(raw)
    expect(n.personal_items).toEqual([])
    expect(n.personal_a).toBe(0)
    expect(n.personal_b).toBe(0)
  })

  it('synthesises entries from a v1 item (personal_a/b + single note)', () => {
    const raw = { id: 'i1', enter_amount: 800, personal_a: 100, personal_b: 150, personal_note: 'Alex powder' } as unknown as Item
    const n = normalizeItem(raw)
    expect(n.personal_items).toEqual([
      { person: 'a', amount: 100, note: 'Alex powder' },
      { person: 'b', amount: 150, note: '' },
    ])
    expect(n.personal_a).toBe(100)
    expect(n.personal_b).toBe(150)
  })

  it('re-derives the cached sums from an existing list (idempotent)', () => {
    const raw = { id: 'i1', personal_items: [{ person: 'a', amount: 100, note: '' }, { person: 'a', amount: 40, note: '' }], personal_a: 0, personal_b: 0 } as unknown as Item
    const n = normalizeItem(raw)
    expect(n.personal_a).toBe(140)
    expect(n.personal_items).toHaveLength(2)
  })
})

describe('settlement integration with a personal offset', () => {
  it('nets the offset-adjusted owed share correctly', () => {
    // Alex pays 800 with 425 owed (offset), plus a plain 200 split where Sam owes 100.
    const items = [
      item({ id: 'i1', amount: 425, personal_a: 100, personal_b: 150 }),
      item({ id: 'i2', amount: 100 }),
    ]
    const t = netBalance(items)
    expect(t).toEqual({ from: 'b', to: 'a', amount: 525 })
    const s = buildSettlement(items, {})
    expect(s.from_person).toBe('b')
    expect(s.to_person).toBe('a')
    expect(s.amount).toBe(525)
    expect(s.item_ids).toEqual(['i1', 'i2'])
  })
})

describe('import triage month filter helpers', () => {
  it('lists distinct valid months newest first and drops unreadable dates', () => {
    expect(triageMonthKeys(['2026-10-03', '2026-11-28', '2026-11-02', '', 'nonsense', null, '2025-12-31']))
      .toEqual(['2026-11', '2026-10', '2025-12'])
    expect(triageMonthKeys([])).toEqual([])
  })
  it('defaults to the previous month when a row falls in it', () => {
    expect(defaultTriageMonth(['2026-11', '2026-10'], '2026-12-03')).toBe('2026-11')
    expect(defaultTriageMonth(['2026-11', '2026-10'], '2026-11-30')).toBe('2026-10')
  })
  it('rolls January back to the previous December', () => {
    expect(defaultTriageMonth(['2026-12', '2026-11'], '2027-01-15')).toBe('2026-12')
  })
  it("falls back to 'all' when no row is in the previous month or the list is empty", () => {
    expect(defaultTriageMonth(['2026-10', '2026-09'], '2026-12-03')).toBe('all')
    expect(defaultTriageMonth(['2026-12'], '2026-12-03')).toBe('all')
    expect(defaultTriageMonth([], '2026-12-03')).toBe('all')
    expect(defaultTriageMonth(['2026-11'], 'garbage')).toBe('all')
  })
})

describe('inferSpendSign', () => {
  it('takes the sign that most rows have as a purchase', () => {
    expect(inferSpendSign([-120, -80, 300])).toBe(-1)
    expect(inferSpendSign([120, 80, -300])).toBe(1)
  })

  it('takes plus as a purchase when there are as many of each, or none', () => {
    expect(inferSpendSign([120, -80])).toBe(1)
    expect(inferSpendSign([-80, 120, 0, NaN])).toBe(1)
    expect(inferSpendSign([])).toBe(1)
  })
})

describe('flagDuplicates', () => {
  const coffee = { date_purchased: '2026-11-03', description: 'Kaffebaren', enter_amount: 45, fronted_by: 'a' as const }

  it('flags as many identical purchases as are saved, and offers the rest', () => {
    // Two coffees the same day are two purchases. One saved -> one is new.
    expect(flagDuplicates([coffee], [coffee, coffee])).toEqual([true, false])
    expect(flagDuplicates([coffee, coffee], [coffee, coffee, coffee])).toEqual([true, true, false])
    expect(flagDuplicates([], [coffee, coffee])).toEqual([false, false])
  })

  it('compares date, text, amount and card, but not capitals or spacing', () => {
    expect(flagDuplicates([coffee], [{ ...coffee, description: ' KAFFEBAREN ' }])).toEqual([true])
    for (const other of [{ date_purchased: '2026-11-04' }, { description: 'Bageriet' }, { enter_amount: 46 }, { fronted_by: 'b' as const }]) {
      expect(flagDuplicates([coffee], [{ ...coffee, ...other }])).toEqual([false])
    }
  })
})

describe('merchantKey', () => {
  it('keeps the merchant words and drops tokens carrying digits or punctuation', () => {
    expect(merchantKey('SPOTIFY P1A2B3C4')).toBe('spotify')
    expect(merchantKey('Spotify')).toBe('spotify')
    expect(merchantKey('K*BOOKBEAT.SE')).toBe('k bookbeat se')
    expect(merchantKey('  ICA Kvantum   Solna 4421 ')).toBe('ica kvantum solna')
    expect(merchantKey('Åhléns City')).toBe('åhléns city')
  })
  it('keeps different branches apart rather than guessing they are one merchant', () => {
    expect(merchantKey('ICA KVANTUM SOLNA')).not.toBe(merchantKey('ICA KVANTUM SUNDBYBERG'))
  })
  it('returns empty for no usable words, including the importer placeholder', () => {
    expect(merchantKey('')).toBe('')
    expect(merchantKey(null)).toBe('')
    expect(merchantKey('123456 0701234567')).toBe('')
    expect(merchantKey('(no description)')).toBe('')
  })
})

describe('buildTreatmentHistory + suggestTreatment', () => {
  const dismissed = (over: Partial<{ date_purchased: string; description: string; charge: number; frontedBy: 'a' | 'b'; decided_at: string }>) =>
    ({ date_purchased: '2026-10-01', description: '', charge: 100, frontedBy: 'a' as const, decided_at: '2026-10-02T08:00:00Z', ...over })

  it('learns split and owes-all from saved items, per merchant', () => {
    const h = buildTreatmentHistory([
      item({ description: 'ICA Maxi 1234', split: true, date_purchased: '2026-10-03' }),
      item({ description: 'SPOTIFY P1A2', split: false, date_purchased: '2026-10-05' }),
    ])
    expect(suggestTreatment(h, 'a', 'ICA MAXI 9999')).toBe('split')
    expect(suggestTreatment(h, 'a', 'Spotify Q9Z8')).toBe('full')
    expect(suggestTreatment(h, 'a', 'Coop')).toBeNull()
  })

  it('keys on the card owner: a decision on one card says nothing about the other', () => {
    const h = buildTreatmentHistory([item({ description: 'Spotify', split: false, fronted_by: 'a', owed_by: 'b', date_purchased: '2026-10-05' })])
    expect(suggestTreatment(h, 'a', 'Spotify')).toBe('full')
    expect(suggestTreatment(h, 'b', 'Spotify')).toBeNull()
  })

  it('takes the latest purchase, and on the same date the later decision', () => {
    const later = buildTreatmentHistory([
      item({ description: 'Coop', split: false, date_purchased: '2026-11-20', created_at: '2026-11-21T00:00:00Z' }),
      item({ description: 'Coop', split: true, date_purchased: '2026-09-01', created_at: '2026-12-01T00:00:00Z' }),
    ])
    expect(suggestTreatment(later, 'a', 'Coop')).toBe('full')
    const sameDay = buildTreatmentHistory([
      item({ description: 'Coop', split: true, date_purchased: '2026-11-20', created_at: '2026-11-21T10:00:00Z' }),
      item({ description: 'Coop', split: false, date_purchased: '2026-11-20', created_at: '2026-11-21T09:00:00Z' }),
    ])
    expect(suggestTreatment(sameDay, 'a', 'Coop')).toBe('split')
  })

  it('ignores undecided "ask later" items and self-owed lines', () => {
    const h = buildTreatmentHistory([
      item({ description: 'Coop', split: true, pending: true, date_purchased: '2026-11-20' }),
      item({ description: 'Apotek', split: false, fronted_by: 'a', owed_by: 'a', date_purchased: '2026-11-20' }),
    ])
    expect(suggestTreatment(h, 'a', 'Coop')).toBeNull()
    expect(suggestTreatment(h, 'a', 'Apotek')).toBeNull()
  })

  it('learns "skip" from dismissed bank rows, and a newer purchase decision overrides it', () => {
    const h = buildTreatmentHistory(
      [item({ description: 'Systembolaget', split: true, date_purchased: '2026-11-10' })],
      [
        dismissed({ description: 'Systembolaget 0123', date_purchased: '2026-10-01' }),
        dismissed({ description: 'Steam Purchase', date_purchased: '2026-11-15' }),
      ],
    )
    expect(suggestTreatment(h, 'a', 'Systembolaget')).toBe('split')
    expect(suggestTreatment(h, 'a', 'STEAM PURCHASE 77')).toBe('exclude')
    expect(suggestTreatment(h, 'b', 'Steam Purchase')).toBeNull()
  })

  it('does not learn "skip" from a dismissal that duplicated a saved item', () => {
    // Same date, text, amount and card as a saved item: it was skipped as a duplicate.
    const h = buildTreatmentHistory(
      [item({ description: 'ICA Maxi', split: true, enter_amount: 249, date_purchased: '2026-11-28' })],
      [dismissed({ description: 'ICA Maxi', charge: 249, date_purchased: '2026-11-28', decided_at: '2026-12-01T00:00:00Z' })],
    )
    expect(suggestTreatment(h, 'a', 'ICA Maxi')).toBe('split')
  })

  it('learns nothing from lines without merchant words', () => {
    const h = buildTreatmentHistory([item({ description: '(no description)', split: false, date_purchased: '2026-11-01' })])
    expect(h.size).toBe(0)
    expect(suggestTreatment(h, 'a', '(no description)')).toBeNull()
  })
})

describe('itemsInPeriod', () => {
  const at = (...dates: string[]) => dates.map((date_purchased) => ({ date_purchased }))
  const dates = (items: { date_purchased: string }[]) => items.map((one) => one.date_purchased)
  const items = at('2025-10-31', '2025-11-01', '2025-12-31', '2026-01-01', '2026-01-31', '2026-12-31', '2027-01-01', '')

  it('this year is the calendar year, from its first day to its last', () => {
    expect(dates(itemsInPeriod(items, 'year', '2026-12-28'))).toEqual(['2026-01-01', '2026-01-31', '2026-12-31'])
    expect(dates(itemsInPeriod(items, 'year', '2026-01-01'))).toEqual(['2026-01-01', '2026-01-31', '2026-12-31'])
    // On New Year's Eve it is still the old one.
    expect(dates(itemsInPeriod(items, 'year', '2025-12-31'))).toEqual(['2025-10-31', '2025-11-01', '2025-12-31'])
  })
  it('three months go back over the new year', () => {
    expect(dates(itemsInPeriod(items, '3m', '2026-01-15'))).toEqual(['2025-11-01', '2025-12-31', '2026-01-01', '2026-01-31'])
  })
  it('one month', () => {
    expect(dates(itemsInPeriod(items, 'month', '2026-01-15'))).toEqual(['2026-01-01', '2026-01-31'])
    expect(dates(itemsInPeriod(items, 'month', '2025-12-01'))).toEqual(['2025-12-31'])
  })
  it('one without a date is only among all', () => {
    expect(itemsInPeriod(items, 'all', '2026-12-28')).toHaveLength(items.length)
    expect(itemsInPeriod(at('', 'nonsense'), 'year', '2026-12-28')).toEqual([])
  })
})

describe('the one month that is sorted and settled', () => {
  const rows = ['2026-11-30', '2026-12-01', '', '2026-11-02', 'nonsense'].map((date_purchased) => ({ date_purchased }))
  const left = ['2026-12', '2026-11', '2026-10']
  it('the months with something left: newest first, without a date last', () => {
    expect(monthsLeft(rows.map((row) => row.date_purchased))).toEqual(['2026-12', '2026-11', ''])
    expect(monthsLeft([])).toEqual([])
  })
  it('begins with the month before today, also over New Year, otherwise with all', () => {
    expect(monthToClose(left, null, '2026-12-28')).toBe('2026-11')
    expect(monthToClose(left, null, '2027-01-02')).toBe('2026-12')
    expect(monthToClose(left, null, '2027-03-10')).toBe('all')
  })
  it('keeps what was chosen for as long as something is left in it', () => {
    expect(monthToClose(left, '2026-10', '2026-12-28')).toBe('2026-10')
    expect(monthToClose(left, 'all', '2026-12-28')).toBe('all')
    expect(monthToClose(['2026-12', '2026-11'], '2026-10', '2026-12-28')).toBe('2026-11')
    expect(monthToClose(['2026-12', ''], '', '2026-12-28')).toBe('')
  })
  it('a single month needs no choice', () => {
    expect(monthToClose(['2026-10'], '2026-10', '2026-12-28')).toBe('all')
    expect(monthToClose([], null, '2026-12-28')).toBe('all')
  })
  it('the purchases of a month, of those without a date, or all', () => {
    expect(inScope(rows, '2026-11')).toEqual([rows[0], rows[3]])
    expect(inScope(rows, '')).toEqual([rows[2], rows[4]])
    expect(inScope(rows, 'all')).toEqual(rows)
    expect(inScope(rows, '2026-10')).toEqual([])
  })
})
