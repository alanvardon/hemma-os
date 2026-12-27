// month-end-sort.ts — sorting purchases from the bank in Månadsavslut: when the
// bank is asked, which rows are new, and what a choice saves. Pure.
import { consentStatus } from './bank-consent'
import {
  classifyToItemFields, flagDuplicates, makeItem, monthKey, suggestTreatment,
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

/**
 * The undecided rows in the groups they are shown in.
 * - `saved`: the item is there, but the row could not be marked. Not shown.
 * - `duplicates`: the same shop, day, amount and card as a saved item. An item
 *   made from another row here (`sortedHere`) is a purchase of its own.
 */
export function groupInbox<T extends SortableRow>(
  rows: readonly T[], items: readonly Item[], history: TreatmentHistory, notDuplicates: ReadonlySet<string>, sortedHere: ReadonlySet<string>,
): { fresh: SuggestedRow<T>[]; duplicates: SuggestedRow<T>[]; saved: string[] } {
  const made = new Set(items.map((item) => inboxIdOf(item.source)).filter((id) => id !== null))
  const left = rows.filter((row) => !made.has(row.id))
  const same = flagDuplicates(
    items.filter((item) => !sortedHere.has(inboxIdOf(item.source) ?? '')),
    left.map((row) => ({ date_purchased: row.date_purchased, description: row.description, enter_amount: row.charge, fronted_by: row.frontedBy })),
  )
  const groups = { fresh: [] as SuggestedRow<T>[], duplicates: [] as SuggestedRow<T>[], saved: rows.filter((row) => made.has(row.id)).map((row) => row.id) }
  left.forEach((row, i) => {
    const group = same[i] && !notDuplicates.has(row.id) ? groups.duplicates : groups.fresh
    group.push({ ...row, suggested: suggestTreatment(history, row.frontedBy, row.description) })
  })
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

export interface OwedPart { item: Item; size: number }
/** What the other person owes for what `payer` has paid, and one part per purchase.
 *  Refunds are taken off the total; the parts shrink so that they still add up to it. */
export function owedFor(items: readonly Item[], payer: Person): { total: number; parts: OwedPart[] } {
  const own = items.filter((item) => item.fronted_by === payer && item.owed_by !== payer && Number.isFinite(item.amount) && item.amount !== 0)
  const total = Math.round(own.reduce((sum, item) => sum + item.amount, 0) * 100) / 100
  const charges = own.filter((item) => item.amount > 0)
  const gross = charges.reduce((sum, item) => sum + item.amount, 0)
  if (total <= 0 || gross <= 0) return { total: total || 0, parts: [] }
  return { total, parts: charges.map((item) => ({ item, size: item.amount * total / gross })) }
}

/** The newest month and day first; items without a date last, under ''. */
export function itemsByMonth(items: readonly Item[]): [string, Item[]][] {
  const months = new Map<string, Item[]>()
  for (const item of items) {
    const key = monthKey(item.date_purchased)
    months.set(key, [...(months.get(key) ?? []), item])
  }
  return [...months]
    .sort(([x], [y]) => (x === '' ? 1 : y === '' ? -1 : y.localeCompare(x)))
    .map(([key, rows]) => [key, rows.sort((x, y) => y.date_purchased.localeCompare(x.date_purchased))])
}
