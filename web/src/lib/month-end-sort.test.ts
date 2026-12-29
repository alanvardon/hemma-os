import { describe, expect, it } from 'vitest'
import { buildTreatmentHistory, makeItem, netBalance, type Item } from './manadsavslut'
import {
  addOrigins, AUTO_CHECK_EVERY_MS, byMonth, decidedItem, bankRowsOf, groupInbox, inboxIdOf, labelPurchases, likelyMatch, newestFirst, sharedBy, shouldAutoCheck, sortDraft, withOrigins, type SortableRow,
} from './month-end-sort'

const HOUR = 3_600_000
const NOW = Date.parse('2026-12-27T12:00:00Z')
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString()
const account = (last_sync_at: string | null, consent_valid_until: string | null = null, last_sync_error: string | null = null) =>
  ({ last_sync_at, consent_valid_until, last_sync_error })

let n = 0
const item = (over: Partial<Item>): Item => ({ ...makeItem(over), id: 'i' + ++n, created_at: '2026-12-01T00:00:00Z', ...over } as Item)
const row = (id: string, description: string, charge: number, date_purchased = '2026-11-28', frontedBy: 'a' | 'b' = 'a'): SortableRow =>
  ({ id, description, charge, date_purchased, frontedBy })

describe('shouldAutoCheck: the bank is asked by itself at most a few times a day', () => {
  it('asks for a card that has never been checked, or not for six hours', () => {
    expect(AUTO_CHECK_EVERY_MS).toBe(6 * HOUR)
    expect(shouldAutoCheck([account(null)], null, NOW)).toBe(true)
    expect(shouldAutoCheck([account(ago(6))], null, NOW)).toBe(true)
    expect(shouldAutoCheck([account(ago(5.99))], null, NOW)).toBe(false)
    expect(shouldAutoCheck([account('nonsense')], null, NOW)).toBe(true)
  })
  it('asks when one of several cards is old', () => {
    expect(shouldAutoCheck([account(ago(1)), account(ago(9))], null, NOW)).toBe(true)
  })
  it('waits just as long after its own last try, so a bank that does not answer is not asked again and again', () => {
    expect(shouldAutoCheck([account(null)], NOW - HOUR, NOW)).toBe(false)
    expect(shouldAutoCheck([account(null)], NOW - 6 * HOUR, NOW)).toBe(true)
    // A clock that has been moved back does not turn it off.
    expect(shouldAutoCheck([account(null)], NOW + 48 * HOUR, NOW)).toBe(true)
  })
  it('never asks for a link that has run out, or without a card', () => {
    expect(shouldAutoCheck([], null, NOW)).toBe(false)
    expect(shouldAutoCheck([account(null, ago(1))], null, NOW)).toBe(false)
    expect(shouldAutoCheck([account(ago(24), null, 'consent_expired')], null, NOW)).toBe(false)
    expect(shouldAutoCheck([account(ago(24), ago(1)), account(ago(24), ago(-240))], null, NOW)).toBe(true)
  })
})

describe('groupInbox', () => {
  const none = new Set<string>()
  it('puts what looks like a saved purchase by itself, and the rest with what was chosen last time', () => {
    const items = [
      item({ description: 'ICA Maxi', date_purchased: '2026-11-28', enter_amount: 249 }),
      item({ description: 'Spotify', date_purchased: '2026-10-28', enter_amount: 119, split: false, owed_by: 'b' }),
    ]
    const g = groupInbox([row('r1', 'ICA Maxi', 249), row('r2', 'Spotify P1', 119), row('r3', 'Coop', 80)], items, buildTreatmentHistory(items), none, none)
    expect(g.duplicates.map((r) => r.id)).toEqual(['r1'])
    expect(g.fresh.map((r) => [r.id, r.suggested])).toEqual([['r2', 'full'], ['r3', null]])
    expect(g.saved).toEqual([])
  })
  it('moves a duplicate to the new ones when the user says that it is one', () => {
    const items = [item({ description: 'ICA Maxi', date_purchased: '2026-11-28', enter_amount: 249 })]
    const g = groupInbox([row('r1', 'ICA Maxi', 249)], items, new Map(), new Set(['r1']), none)
    expect(g.duplicates).toEqual([])
    expect(g.fresh.map((r) => r.id)).toEqual(['r1'])
  })
  it('hides a row whose purchase is already saved from it, and names it so that it can be marked', () => {
    const items = [item({ description: 'Coop', date_purchased: '2026-11-28', enter_amount: 80, source: 'bank:r3' })]
    const g = groupInbox([row('r3', 'Coop', 80)], items, new Map(), none, none)
    expect(g).toEqual({ fresh: [], duplicates: [], saved: ['r3'] })
  })
  it('two equal purchases on one day: sorting the first does not make the second a duplicate', () => {
    const items = [item({ description: 'Kaffebaren', date_purchased: '2026-11-28', enter_amount: 45, source: 'bank:r1' })]
    const second = row('r2', 'Kaffebaren', 45)
    expect(groupInbox([second], items, new Map(), none, new Set(['r1'])).fresh.map((r) => r.id)).toEqual(['r2'])
    // Not sorted here: it can be the same purchase, fetched again after the card was linked anew.
    expect(groupInbox([second], items, new Map(), none, none).duplicates.map((r) => r.id)).toEqual(['r2'])
  })
  it('names the saved purchase it is like, one for each row, those without a bank row of their own first', () => {
    const typed = item({ description: 'Kaffebaren', date_purchased: '2026-11-28', enter_amount: 45 })
    const fetched = item({ description: 'Kaffebaren', date_purchased: '2026-11-28', enter_amount: 45 })
    const linked = new Map([[fetched.id, row('old', 'Kaffebaren', 45)]])
    const rows = ['r1', 'r2', 'r3'].map((id) => row(id, ' KAFFEBAREN', 45))
    const g = groupInbox(rows, [fetched, typed], new Map(), none, none, linked)
    expect(g.duplicates.map((r) => [r.id, r.match.id, r.linked])).toEqual([['r1', typed.id, false], ['r2', fetched.id, true]])
    // Three at the bank and two saved: the third is new.
    expect(g.fresh.map((r) => r.id)).toEqual(['r3'])
    expect(groupInbox([row('r1', 'Kaffebaren', 45.5)], [typed], new Map(), none, none).duplicates).toEqual([])
  })
  it('finds the bank row an item came from: the one it names, otherwise one just like it, each once', () => {
    const like = { description: 'Coop', date_purchased: '2026-11-28', enter_amount: 80 }
    const [first, second, third] = [item(like), item({ ...like, source: 'bank:r1' }), item(like)]
    const made = bankRowsOf([first, second, third], [row('r1', 'Coop', 80), row('r2', 'Coop', 80)])
    expect([...made].map(([id, r]) => [id, r.id]).sort()).toEqual([[first.id, 'r2'], [second.id, 'r1']].sort())
  })
  it('says what is likely only when it can be known', () => {
    const match = (days: number) => item({ created_at: ago(days * 24) })
    expect(likelyMatch({ match: match(200), linked: true }, false, NOW)).toBe('second')
    expect(likelyMatch({ match: match(3), linked: false }, true, NOW)).toBe('same')
    // The bank rows could not be read, or are deleted after 90 days.
    expect(likelyMatch({ match: match(3), linked: false }, false, NOW)).toBeNull()
    expect(likelyMatch({ match: match(90), linked: false }, true, NOW)).toBeNull()
    expect(likelyMatch({ match: { ...match(1), created_at: '' }, linked: false }, true, NOW)).toBeNull()
  })
  it('never treats an "ask later" item as a decision', () => {
    const items = [item({ description: 'Bio Rio', date_purchased: '2026-10-01', enter_amount: 300, pending: true })]
    expect(groupInbox([row('r1', 'Bio Rio', 300)], items, buildTreatmentHistory(items), none, none).fresh[0].suggested).toBeNull()
  })
})

describe('sortDraft', () => {
  it('saves the purchase with the card’s person, the bank row it came from, and the chosen share', () => {
    expect(sortDraft(row('r1', 'ICA Maxi', 249), 'split', 'saknas')).toMatchObject({
      source: 'bank:r1', fronted_by: 'a', owed_by: 'b', enter_amount: 249, amount: 124.5, split: true, pending: false,
    })
    expect(sortDraft(row('r2', 'Bensin', 600, '2026-11-02', 'b'), 'full', 'saknas')).toMatchObject({ fronted_by: 'b', owed_by: 'a', amount: 600, split: false })
    expect(sortDraft(row('r3', '  ', 100), 'pending', 'saknas')).toMatchObject({ description: 'saknas', pending: true, split: true, amount: 50 })
    expect(sortDraft(row('r4', 'Retur', -50.5), 'split', 'saknas')).toMatchObject({ enter_amount: -50.5, amount: -25.25 })
    expect(sortDraft(row('r5', 'Eget', 100), 'exclude', 'saknas')).toBeNull()
  })
  it('reads the bank row back from the source', () => {
    expect(inboxIdOf('bank:r1')).toBe('r1')
    expect(inboxIdOf('kort.csv')).toBeNull()
    expect(inboxIdOf(undefined)).toBeNull()
  })
})

describe('origins: the cloud does not keep which bank row an item was made from', () => {
  const made = item({ id: 'x1', description: 'Coop', date_purchased: '2026-11-28', enter_amount: 80, source: 'bank:r3' })
  const typed = item({ id: 'x2', source: 'manual' })
  it('are learnt from the items, and put back on them after a read', () => {
    const origins = addOrigins({}, [made, typed])
    expect(origins).toEqual({ x1: 'r3' })
    expect(addOrigins(origins, [made, typed])).toBe(origins)
    const read = [made, typed].map(({ source: _source, ...rest }) => rest as Item)
    const known = withOrigins(read, origins)
    expect(known.map((i) => inboxIdOf(i.source))).toEqual(['r3', null])
    expect(groupInbox([row('r3', 'Coop', 80)], known, new Map(), new Set(), new Set()).saved).toEqual(['r3'])
  })
  it('a row whose item has been deleted is undecided again', () => {
    expect(groupInbox([row('r3', 'Coop', 80)], withOrigins([typed], { x1: 'r3' }), new Map(), new Set(), new Set()).fresh).toHaveLength(1)
  })
})

describe('sharedBy: what one has paid, and what the other one owes for it', () => {
  const items = [
    item({ description: 'ICA', enter_amount: 1284, fronted_by: 'a', date_purchased: '2026-11-10' }),
    item({ description: 'Vattenfall', enter_amount: 1490, fronted_by: 'a', date_purchased: '2026-11-25' }),
    item({ description: 'Retur', enter_amount: -100, fronted_by: 'a', date_purchased: '2026-11-12' }),
    item({ description: 'SL', enter_amount: 1020, fronted_by: 'b', split: false }),
  ]
  it('the two totals make the balance, with refunds taken off', () => {
    const a = sharedBy(items, 'a'), b = sharedBy(items, 'b')
    expect([a.total, b.total]).toEqual([1337, 1020])
    expect(netBalance(items)).toEqual({ from: 'b', to: 'a', amount: a.total - b.total })
  })
  it('newest first, each with its share', () => {
    expect(sharedBy(items, 'a').rows.map((row) => [row.item.description, row.owed])).toEqual([['Vattenfall', 745], ['Retur', -50], ['ICA', 642]])
  })
  it('follows what is personal: only the rest is halved, and one’s own part is added', () => {
    // (300 − 100 − 20) / 2 + 20 = 110.
    const lamp = item({ enter_amount: 300, fronted_by: 'a', personal_items: [{ person: 'a', amount: 100, note: '' }, { person: 'b', amount: 20, note: '' }] })
    expect(sharedBy([lamp], 'a').total).toBe(110)
  })
  it('can be negative, and counts nothing for a purchase nobody owes for or without a sum', () => {
    expect(sharedBy([item({ enter_amount: 10 }), item({ enter_amount: -100 })], 'a').total).toBe(-45)
    const own = item({ enter_amount: 10, fronted_by: 'a', owed_by: 'a' })
    expect(sharedBy([own, item({ enter_amount: 10, amount: NaN })], 'a')).toMatchObject({ total: 0, rows: [{ owed: 0 }, { owed: 0 }] })
    expect(sharedBy([], 'a')).toEqual({ total: 0, rows: [] })
  })
  it('rounds to öre', () => {
    expect(sharedBy([item({ enter_amount: 0.1, split: false }), item({ enter_amount: 0.2, split: false })], 'a').total).toBe(0.3)
  })
})

describe('newestFirst', () => {
  it('by day, then what was saved last, what is being saved now before that, and no date last', () => {
    const rows = [
      { id: 'none', date_purchased: '', created_at: '2026-12-09' }, { id: 'old', date_purchased: '2026-11-02', created_at: '2026-12-01' },
      { id: 'early', date_purchased: '2026-11-20', created_at: '2026-11-21' }, { id: 'late', date_purchased: '2026-11-20', created_at: '2026-11-28' },
      { id: 'now', date_purchased: '2026-11-20', created_at: '' },
    ]
    expect(newestFirst(rows).map((row) => row.id)).toEqual(['now', 'late', 'early', 'old', 'none'])
    expect(rows[0].id).toBe('none')
  })
})

describe('byMonth', () => {
  it('newest month and day first, those without a date last', () => {
    const list = [
      item({ description: '1', date_purchased: '2026-10-05' }), item({ description: '2', date_purchased: '' }),
      item({ description: '3', date_purchased: '2026-11-02' }), item({ description: '4', date_purchased: '2026-11-20' }),
    ]
    expect(byMonth(list).map(([k, rows]) => [k, rows.map((r) => r.description)])).toEqual([['2026-11', ['4', '3']], ['2026-10', ['1']], ['', ['2']]])
  })
})

describe('labelPurchases: what every purchase is', () => {
  const labels = (list: ReturnType<typeof labelPurchases>) => list.map((p) => [p.id, p.label])
  const rows = { undecided: [], imported: [], dismissed: [] }
  it('names the undecided, the saved, the settled and those that are not shared', () => {
    const items = [
      item({ id: 'i1', description: 'Coop', enter_amount: 80 }), item({ id: 'i2', description: 'SL', split: false }),
      item({ id: 'i3', description: 'Bio', pending: true }), item({ id: 'i4', description: 'Hyra', paid: true, pending: true }),
    ]
    expect(labels(labelPurchases(items, { undecided: [row('r1', 'ICA', 10)], imported: [], dismissed: [row('r2', 'Gym', 449)] }))).toEqual([
      ['r1', 'choose'], ['i1', 'split'], ['i2', 'full'], ['i3', 'pending'], ['i4', 'settled'], ['r2', 'exclude'],
    ])
  })
  it('finds the bank row of an item: the known one first, then one just like it, each only once', () => {
    const coffee = { description: 'Kaffebaren', date_purchased: '2026-11-28', enter_amount: 45 }
    const items = [item({ ...coffee, id: 'i1' }), item({ ...coffee, id: 'i2', source: 'bank:r1' }), item({ ...coffee, id: 'i3' })]
    const imported = [row('r1', 'Kaffebaren', 45), row('r2', 'Kaffebaren', 45)]
    expect(labelPurchases(items, { ...rows, imported }).map((p) => [p.id, p.item?.id, p.row?.id])).toEqual([['r2', 'i1', 'r2'], ['r1', 'i2', 'r1'], ['i3', 'i3', undefined]])
  })
  it('does not call a purchase "not shared" when its row was left out as already added', () => {
    const items = [item({ id: 'i1', description: 'Coop', date_purchased: '2026-11-28', enter_amount: 80 })]
    expect(labels(labelPurchases(items, { ...rows, dismissed: [row('r3', 'Coop', 80), row('r4', 'Coop', 80)] }))).toEqual([['i1', 'split'], ['r4', 'exclude']])
  })
})

describe('decidedItem', () => {
  it('works out the share again, with personal parts, and only stops counting when it is undecided', () => {
    const shared = item({ enter_amount: 1000, personal_items: [{ person: 'b', amount: 200, note: '' }] })
    expect(shared.amount).toBe(600)
    expect(decidedItem(shared, 'full')).toEqual({ split: false, amount: 1000, pending: false })
    expect(decidedItem(shared, 'split')).toEqual({ split: true, amount: 600, pending: false })
    expect(decidedItem(shared, 'pending')).toEqual({ split: true, amount: 600, pending: true })
  })
})
