// month-end-sort.ts — sorting purchases from the bank in Månadsavslut: when the
// bank is asked, which rows are new, and what a choice saves. Pure.
import { consentStatus } from './bank-consent'
import {
  categorize, classifyToItemFields, computeOwed, flagDuplicates, itemFingerprint, makeItem, monthKey, suggestTreatment,
  type Item, type Person, type Treatment, type TreatmentHistory,
} from './manadsavslut'

/** The bank is asked by itself at most this often: four times a day (owner, 2026-12-27). */
export const AUTO_CHECK_EVERY_MS = 6 * 3_600_000

interface CheckedAccount { last_sync_at: string | null; last_sync_error: string | null; consent_valid_until: string | null }

/** Whether the link has run out, by its date or by what the bank last answered. */
export function linkEnded(account: Pick<CheckedAccount, 'last_sync_error' | 'consent_valid_until'>, nowMs: number): boolean {
  return account.last_sync_error === 'consent_expired' || consentStatus(account.consent_valid_until, nowMs).state === 'expired'
}

/** Whether to ask the bank without being told to. `lastTryMs` is this device's last
 *  such try: a bank that doesn't answer leaves `last_sync_at` as it was. */
export function shouldAutoCheck(accounts: readonly CheckedAccount[], lastTryMs: number | null, nowMs: number): boolean {
  if (lastTryMs !== null && lastTryMs <= nowMs && nowMs - lastTryMs < AUTO_CHECK_EVERY_MS) return false
  return accounts.some((account) => {
    if (linkEnded(account, nowMs)) return false
    const last = Date.parse(account.last_sync_at ?? '')
    return !Number.isFinite(last) || nowMs - last >= AUTO_CHECK_EVERY_MS
  })
}

/** A purchase from the bank that nobody has decided about. A refund is below zero. */
export interface SortableRow { id: string; date_purchased: string; description: string; charge: number; frontedBy: Person }
export type SuggestedRow<T> = T & { suggested: 'split' | 'full' | 'exclude' | null }

const SOURCE = 'bank:'
/** The bank row an item was made from. */
export function inboxIdOf(source: string | null | undefined): string | null {
  return source?.startsWith(SOURCE) ? source.slice(SOURCE.length) : null
}

/** Item id → the bank row it was made from. The cloud doesn't keep an item's
 *  `source`, so what this device knows is put back after a read. */
export type Origins = Readonly<Record<string, string>>
export function withOrigins(items: readonly Item[], origins: Origins): Item[] {
  return items.map((item) => (Object.hasOwn(origins, item.id) ? { ...item, source: SOURCE + origins[item.id] } : item))
}
/** The origins together with those that the items themselves tell. The same object when nothing is new. */
export function addOrigins(origins: Origins, items: readonly Item[]): Origins {
  const found = items.flatMap((item) => {
    const row = inboxIdOf(item.source)
    return row !== null && origins[item.id] !== row ? [[item.id, row]] : []
  })
  return found.length ? { ...origins, ...Object.fromEntries(found) } : origins
}

const asItem = (row: SortableRow) => ({ date_purchased: row.date_purchased, description: row.description, enter_amount: row.charge, fronted_by: row.frontedBy })

function byFingerprint<T>(rows: Iterable<T>, of: (row: T) => Partial<Item>): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const key = itemFingerprint(of(row))
    const group = groups.get(key)
    if (group) group.push(row); else groups.set(key, [row])
  }
  return groups
}

/** Item id → the user's own bank row that it was made from: known on this device,
 *  otherwise one that is just like it. */
export function bankRowsOf<T extends SortableRow>(items: readonly Item[], imported: readonly T[]): Map<string, T> {
  const free = new Map(imported.map((row) => [row.id, row]))
  const made = new Map<string, T>()
  for (const item of items) {
    const row = free.get(inboxIdOf(item.source) ?? '')
    if (row) { made.set(item.id, row); free.delete(row.id) }
  }
  const alike = byFingerprint(free.values(), asItem)
  for (const item of items) {
    if (made.has(item.id)) continue
    const row = alike.get(itemFingerprint(item))?.shift()
    if (row) made.set(item.id, row)
  }
  return made
}

/** A row that may be there already: `match` is the saved item just like it, and
 *  `linked` that this item came from another bank row. */
export type DuplicateRow<T> = SuggestedRow<T> & { match: Item; linked: boolean }

/** Decided bank rows are deleted after this long, so older items can't be told apart. */
const ROWS_KEPT_MS = 90 * 86_400_000
/**
 * What is most likely for a row that may be there already. An item that came from
 * another bank row leaves this one over: a second purchase. An item without a bank
 * row is most likely this one, added in another way. Null when it can't be known.
 */
export function likelyMatch({ match, linked }: { match: Item; linked: boolean }, importedRead: boolean, nowMs: number): 'second' | 'same' | null {
  if (linked) return 'second'
  const age = nowMs - Date.parse(match.created_at)
  return importedRead && age < ROWS_KEPT_MS ? 'same' : null
}

/**
 * The undecided rows in the groups they are shown in.
 * - `saved`: the item is there, but the row could not be marked. Not shown.
 * - `duplicates`: the same shop, day, amount and card as a saved item. An item
 *   made from another row here (`sortedHere`) is a purchase of its own. Items
 *   without a bank row (`linked`: those with one) are matched first.
 */
export function groupInbox<T extends SortableRow>(
  rows: readonly T[], items: readonly Item[], history: TreatmentHistory, notDuplicates: ReadonlySet<string>, sortedHere: ReadonlySet<string>,
  linked: ReadonlyMap<string, unknown> = new Map(),
): { fresh: SuggestedRow<T>[]; duplicates: DuplicateRow<T>[]; saved: string[] } {
  const made = new Set(items.map((item) => inboxIdOf(item.source)).filter((id) => id !== null))
  const left = rows.filter((row) => !made.has(row.id))
  const fromBank = (item: Item) => linked.has(item.id) || inboxIdOf(item.source) !== null
  const alike = byFingerprint(
    items.filter((item) => !sortedHere.has(inboxIdOf(item.source) ?? '')).sort((x, y) => Number(fromBank(x)) - Number(fromBank(y))), (item) => item,
  )
  const groups = { fresh: [] as SuggestedRow<T>[], duplicates: [] as DuplicateRow<T>[], saved: rows.filter((row) => made.has(row.id)).map((row) => row.id) }
  for (const row of left) {
    // Taken by this row also when it was called new: two alike need two saved ones.
    const match = alike.get(itemFingerprint(asItem(row)))?.shift()
    const shown = { ...row, suggested: suggestTreatment(history, row.frontedBy, row.description) }
    if (match && !notDuplicates.has(row.id)) groups.duplicates.push({ ...shown, match, linked: fromBank(match) })
    else groups.fresh.push(shown)
  }
  return groups
}

/** What a choice saves; null when the purchase is left out. */
export function sortDraft(row: SortableRow, choice: Treatment, noDescription: string): Omit<Item, 'id' | 'created_at'> | null {
  const fields = classifyToItemFields(choice, row.frontedBy)
  return fields && makeItem({
    date_purchased: row.date_purchased, description: row.description.trim() || noDescription, enter_amount: row.charge,
    split: fields.split, pending: fields.pending, fronted_by: row.frontedBy, owed_by: fields.owed_by, source: SOURCE + row.id,
  })
}

/** What a choice changes on a purchase that is already saved. */
export function decidedItem(item: Item, how: Exclude<Treatment, 'exclude'>): Pick<Item, 'split' | 'amount' | 'pending'> {
  // Undecided again: the share stays as it was, and only stops counting.
  if (how === 'pending') return { split: item.split, amount: item.amount, pending: true }
  const split = how === 'split'
  return { split, amount: computeOwed(item.enter_amount, split, item.fronted_by, item.personal_a, item.personal_b), pending: false }
}

/** What a purchase is: still to choose, one of the choices, or settled. */
export type PurchaseLabel = 'choose' | Treatment | 'settled'
export interface LabelledPurchase<T> {
  /** The bank row's id when it is known, so that it is the same purchase before and after a choice. */
  id: string
  label: PurchaseLabel
  date_purchased: string
  description: string
  /** What was charged. */
  amount: number
  payer: Person
  item?: Item
  row?: T
}
/**
 * Every purchase with its label: the saved ones, and the user's own bank rows that
 * are undecided or not shared. A row left out because the purchase was already
 * there is not a purchase of its own.
 */
export function labelPurchases<T extends SortableRow>(
  items: readonly Item[], { undecided, imported, dismissed }: { undecided: readonly T[]; imported: readonly T[]; dismissed: readonly T[] },
): LabelledPurchase<T>[] {
  const made = bankRowsOf(items, imported)
  const ofRow = (row: T, label: PurchaseLabel): LabelledPurchase<T> =>
    ({ id: row.id, label, date_purchased: row.date_purchased, description: row.description, amount: row.charge, payer: row.frontedBy, row })
  const already = flagDuplicates([...items], dismissed.map(asItem))
  return [
    ...undecided.map((row) => ofRow(row, 'choose')),
    ...items.map((item): LabelledPurchase<T> => {
      const row = made.get(item.id)
      return {
        id: row?.id ?? inboxIdOf(item.source) ?? item.id, label: item.paid ? 'settled' : item.pending ? 'pending' : item.split ? 'split' : 'full',
        date_purchased: item.date_purchased, description: item.description, amount: item.enter_amount, payer: item.fronted_by, item, row,
      }
    }),
    ...dismissed.filter((_, i) => !already[i]).map((row) => ofRow(row, 'exclude')),
  ]
}

export interface OwedGroup { key: string; total: number; items: Item[] }
/** What the other person owes for what `payer` has paid, by what it was for. The
 *  groups add up to the total; more refunds than purchases makes one negative. */
export function owedFor(items: readonly Item[], payer: Person): { total: number; groups: OwedGroup[] } {
  const öre = (sum: number) => Math.round(sum * 100) / 100 || 0
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    if (item.fronted_by !== payer || item.owed_by === payer || !Number.isFinite(item.amount) || item.amount === 0) continue
    const key = categorize(item.description)
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  const sum = (rows: readonly Item[]) => öre(rows.reduce((all, item) => all + item.amount, 0))
  return {
    total: sum([...groups.values()].flat()),
    groups: [...groups].map(([key, rows]) => ({ key, total: sum(rows), items: rows.sort((x, y) => y.amount - x.amount) })).sort((x, y) => y.total - x.total),
  }
}

/** The newest month and day first; items without a date last, under ''. */
export function byMonth<T extends { date_purchased: string }>(items: readonly T[]): [string, T[]][] {
  const months = new Map<string, T[]>()
  for (const item of items) {
    const key = monthKey(item.date_purchased)
    months.set(key, [...(months.get(key) ?? []), item])
  }
  return [...months]
    .sort(([x], [y]) => (x === '' ? 1 : y === '' ? -1 : y.localeCompare(x)))
    .map(([key, rows]) => [key, rows.sort((x, y) => y.date_purchased.localeCompare(x.date_purchased))])
}
