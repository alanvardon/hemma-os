import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import * as Bank from '../../lib/bank-feed-store'
import { buildTreatmentHistory, type Item, type Treatment } from '../../lib/manadsavslut'
import * as Store from '../../lib/manadsavslut-store'
import { addOrigins, groupInbox, inboxIdOf, sortDraft, withOrigins, type Origins, type SuggestedRow } from '../../lib/month-end-sort'
import { isQueued } from '../../lib/persistence-error'
import { m, NO_DESCRIPTION } from './messages'
import type { BankFeed } from './useBankFeed'
import type { MonthEnd } from './useMonthEnd'
import { vm } from './views/messages'

export type NewRow = SuggestedRow<Bank.InboxRow>
export interface Choice { row: Bank.InboxRow; how: Treatment }

// Purchases that are saved while their bank rows are not marked yet, for the next
// visit. Only ids, and only until the rows are marked.
const UNMARKED_KEY = 'hemma-bank-unmarked'
function readUnmarked(userId: string): Origins {
  try {
    const kept = JSON.parse(localStorage.getItem(UNMARKED_KEY) ?? 'null') as { user?: unknown; rows?: unknown } | null
    if (kept?.user !== userId || !kept.rows || typeof kept.rows !== 'object') return {}
    return Object.fromEntries(Object.entries(kept.rows).filter(([, row]) => typeof row === 'string'))
  } catch { return {} }
}
function keepUnmarked(userId: string, rows: Origins): void {
  try {
    if (Object.keys(rows).length) localStorage.setItem(UNMARKED_KEY, JSON.stringify({ user: userId, rows }))
    else localStorage.removeItem(UNMARKED_KEY)
  } catch { /* a full device: the rows come back as "already added?" */ }
}

/**
 * Sorting purchases from the bank, one or several at a time.
 *
 * A choice shows at once and is then saved: the item FIRST, and the bank row is
 * marked as decided only when that has worked. An error puts the purchase back.
 * If only the marking fails, the item is saved, so the row stays hidden (this
 * device knows which item it became) and is marked at a later visit. Nothing is saved twice.
 */
export function useSorting(monthEnd: MonthEnd, feed: BankFeed) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const { inbox, inboxRead, userId, dismissed, setInbox, setDismissed, withSecondFactor } = feed

  const [origins, setOrigins] = useState<Origins>({})
  useEffect(() => {
    if (!userId) return
    // Read here and not in the update, which runs after the effect below has written.
    const kept = readUnmarked(userId)
    setOrigins((now) => ({ ...kept, ...now }))
  }, [userId])
  useEffect(() => setOrigins((now) => addOrigins(now, monthEnd.items)), [monthEnd.items])
  useEffect(() => {
    if (!userId || !inboxRead) return
    const waiting = new Set(inbox.map((row) => row.id))
    keepUnmarked(userId, Object.fromEntries(Object.entries(origins).filter(([, row]) => waiting.has(row))))
  }, [userId, inboxRead, inbox, origins])
  const items = useMemo(() => withOrigins(monthEnd.items, origins), [monthEnd.items, origins])

  /** Chosen, and not saved yet. */
  const [underway, setUnderway] = useState<{ row: Bank.InboxRow; item: Item | null }[]>([])
  const [notDuplicates, setNotDuplicates] = useState<ReadonlySet<string>>(new Set())
  const [sortedHere, setSortedHere] = useState<ReadonlySet<string>>(new Set())

  const history = useMemo(() => buildTreatmentHistory(items, dismissed), [items, dismissed])
  const groups = useMemo(() => {
    const waiting = new Set(underway.map((u) => u.row.id))
    return groupInbox(inbox.filter((row) => !waiting.has(row.id)), items, history, notDuplicates, sortedHere)
  }, [inbox, underway, items, history, notDuplicates, sortedHere])

  /** The items with those that are being saved, for the balance only. */
  const itemsNow = useMemo(() => {
    const made = new Set(items.map((item) => inboxIdOf(item.source)))
    const coming = underway.flatMap(({ row, item }) => (item && !made.has(row.id) ? [item] : []))
    return coming.length ? [...coming, ...items] : items
  }, [items, underway])

  // Rows that could not be marked last time. Quietly: the purchases are saved, and
  // in the cloud, or the read would not say so.
  const marking = useRef(new Set<string>())
  const inCloud = monthEnd.read?.source === 'cloud' && !monthEnd.read.degraded
  useEffect(() => {
    const ids = groups.saved.filter((id) => !marking.current.has(id) && !underway.length)
    if (!ids.length || !inCloud) return
    ids.forEach((id) => marking.current.add(id))
    Bank.markInbox(ids, 'imported').then(() => setInbox((now) => now.filter((row) => !ids.includes(row.id))), () => {})
  }, [groups.saved, underway.length, inCloud, setInbox])

  async function save(choices: Choice[], message: string): Promise<void> {
    // A code that is needed is asked for before anything is saved (plan 170):
    // afterwards the rows could not be marked. A check that fails stops nobody:
    // without a connection the items wait on this device.
    const allowed = await withSecondFactor(Bank.requireBankAccess).then((access) => access.done, () => true)
    if (!allowed) return

    const drafts = choices.map(({ row, how }) => sortDraft(row, how, NO_DESCRIPTION))
    const kept = choices.filter((_, i) => drafts[i]).map(({ row }) => row)
    const leftOut = choices.filter((_, i) => !drafts[i]).map(({ row }) => row)
    let saved: Item[] = []
    try {
      if (kept.length) saved = await Store.addItems(drafts.filter((draft) => draft !== null))
    } catch (error) {
      monthEnd.saveError(error)
      // Queued: they are on this device, and hidden here by their source.
      if (isQueued(error)) { monthEnd.undo.clear(); await monthEnd.refresh() }
      return
    }
    monthEnd.addSaved(saved)
    setSortedHere((now) => new Set([...now, ...kept.map((row) => row.id)]))

    let marked = true
    try {
      await Bank.markInbox(kept.map((row) => row.id), 'imported')
      await Bank.markInbox(leftOut.map((row) => row.id), 'dismissed')
    } catch { marked = false }
    if (!marked && !kept.length) { monthEnd.showToast(v.sort.notLeftOut); return }

    const ids = new Set((marked ? choices.map(({ row }) => row) : []).map((row) => row.id))
    setInbox((now) => now.filter((row) => !ids.has(row.id)))
    if (marked && leftOut.length) {
      const decided_at = new Date().toISOString()
      setDismissed((now) => [...now, ...leftOut.map((row) => ({ date_purchased: row.date_purchased, description: row.description, charge: row.charge, frontedBy: row.frontedBy, decided_at }))])
    }
    monthEnd.flashSaved()
    monthEnd.undo.offer(marked ? message : t.imp.bankNotMarked, () => takeBack(choices.map(({ row }) => row), saved.map((item) => item.id)))
  }

  /** The bank rows first: if that fails nothing has changed, and if the items then
   *  can't be removed, the rows stay hidden by them. */
  async function takeBack(rows: Bank.InboxRow[], itemIds: string[]): Promise<void> {
    await Bank.restoreInbox(rows.map((row) => row.id))
    let queued: unknown = null
    try {
      await Store.removeItems(itemIds)
    } catch (error) {
      if (!isQueued(error)) throw error
      queued = error
    }
    monthEnd.dropSaved(itemIds)
    const back = new Set(rows.map((row) => row.id))
    setInbox((now) => [...now.filter((row) => !back.has(row.id)), ...rows].sort((x, y) => x.date_purchased.localeCompare(y.date_purchased)))
    setDismissed((now) => now.filter((row) => !rows.some((r) => r.description === row.description && r.date_purchased === row.date_purchased && r.charge === row.charge)))
    if (queued) throw queued
  }

  // One after the other, in the order they were pressed.
  const queue = useRef<Promise<void>>(Promise.resolve())
  const latestSave = useRef(save)
  useEffect(() => { latestSave.current = save })
  const chosen = useRef(new Set<string>())
  const sort = useCallback((asked: Choice[], message: string): Promise<void> => {
    // A second press can come before the row is gone.
    const choices = asked.filter(({ row }) => !chosen.current.has(row.id))
    if (!choices.length) return queue.current
    const ids = new Set(choices.map(({ row }) => row.id))
    ids.forEach((id) => chosen.current.add(id))
    setUnderway((now) => [...now, ...choices.map(({ row, how }) => {
      const draft = sortDraft(row, how, NO_DESCRIPTION)
      return { row, item: draft && ({ ...draft, id: 'underway-' + row.id, created_at: '' } as Item) }
    })])
    const run = queue.current
      .then(() => latestSave.current(choices, message))
      .finally(() => {
        ids.forEach((id) => chosen.current.delete(id))
        setUnderway((now) => now.filter(({ row }) => !ids.has(row.id)))
      })
    queue.current = run.catch(() => {})
    return queue.current
  }, [])

  const isNew = useCallback((id: string) => setNotDuplicates((now) => new Set([...now, id])), [])
  return { history, fresh: groups.fresh, duplicates: groups.duplicates, itemsNow, saving: underway.length > 0, sort, isNew }
}
export type Sorting = ReturnType<typeof useSorting>
