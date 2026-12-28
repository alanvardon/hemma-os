import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import * as Bank from '../../lib/bank-feed-store'
import { buildTreatmentHistory, type Item, type Treatment } from '../../lib/manadsavslut'
import * as Store from '../../lib/manadsavslut-store'
import { withoutId } from '../../lib/mortgage-undo'
import { addOrigins, bankRowsOf, decidedItem, groupInbox, inboxIdOf, labelPurchases, sortDraft, withOrigins, type LabelledPurchase, type Origins, type SuggestedRow } from '../../lib/month-end-sort'
import { isQueued } from '../../lib/persistence-error'
import { m, NO_DESCRIPTION } from './messages'
import type { BankFeed } from './useBankFeed'
import type { ItemDraft, MonthEnd } from './useMonthEnd'
import { vm } from './views/messages'

export type NewRow = SuggestedRow<Bank.InboxRow>
export type Purchase = LabelledPurchase<Bank.InboxRow>
/** A purchase from the bank, or one saved as "ask later", and what was chosen for it. */
/** `there`: left out since it is saved already, and not because it isn't shared. */
export type Choice = { how: Treatment; there?: boolean } & ({ row: Bank.InboxRow; item?: undefined } | { item: Item; row?: undefined })
export type Choices = Readonly<Record<string, Treatment>>
const idOf = (choice: Choice) => (choice.row ?? choice.item).id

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


// Choices that are not added yet, so that they are still there after a reload.
const CHOICES_KEY = 'hemma-month-end-choices'
const isTreatment = (how: unknown): how is Treatment => how === 'split' || how === 'full' || how === 'pending' || how === 'exclude'
/** `second`: the rows that look like a saved purchase and were said to be another one. */
interface Kept { choices: Choices; second: readonly string[] }
function readChoices(userId: string): Kept {
  const nothing: Kept = { choices: {}, second: [] }
  try {
    const kept = JSON.parse(localStorage.getItem(CHOICES_KEY) ?? 'null') as { user?: unknown; choices?: unknown; second?: unknown } | null
    if (kept?.user !== userId) return nothing
    return {
      choices: kept.choices && typeof kept.choices === 'object' ? Object.fromEntries(Object.entries(kept.choices).filter(([, how]) => isTreatment(how))) : {},
      second: Array.isArray(kept.second) ? kept.second.filter((id) => typeof id === 'string') : [],
    }
  } catch { return nothing }
}
function keepChoices(userId: string, { choices, second }: Kept): void {
  try {
    if (Object.keys(choices).length || second.length) localStorage.setItem(CHOICES_KEY, JSON.stringify({ user: userId, choices, second }))
    else localStorage.removeItem(CHOICES_KEY)
  } catch { /* a full device: they are here until the page is left */ }
}

/**
 * Sorting purchases. A choice is only noted (`choices`) until `add` saves them all.
 * That a purchase is there already is added at once: nothing new will count.
 *
 * What is added leaves the list at once and is then saved: the items FIRST, and the
 * bank rows are marked as decided only when that has worked. An error puts the
 * purchases back, with what was chosen. If only the marking fails, the items are
 * saved, so the rows stay hidden (this device knows which items they became) and are
 * marked at a later visit. Nothing is saved twice.
 */
export function useSorting(monthEnd: MonthEnd, feed: BankFeed) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const { inbox, inboxRead, userId, dismissed, imported, setInbox, setDismissed, setImported, withSecondFactor } = feed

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

  /** Added, and not saved yet. */
  const [underway, setUnderway] = useState<Choice[]>([])
  const [notDuplicates, setNotDuplicates] = useState<ReadonlySet<string>>(new Set())
  const [sortedHere, setSortedHere] = useState<ReadonlySet<string>>(new Set())

  const history = useMemo(() => buildTreatmentHistory(items, dismissed), [items, dismissed])
  const groups = useMemo(() => {
    const waiting = new Set(underway.map(idOf))
    return groupInbox(inbox.filter((row) => !waiting.has(row.id)), items, history, notDuplicates, sortedHere, bankRowsOf(items, imported))
  }, [inbox, underway, items, history, notDuplicates, sortedHere, imported])

  /** How the items will be with these choices. */
  const withChoices = useCallback((chosen: readonly Choice[]): Item[] => {
    const made = new Set(items.map((item) => inboxIdOf(item.source)))
    const changed = new Map(chosen.flatMap((choice) => (choice.item ? [[choice.item.id, choice.how] as const] : [])))
    const coming = chosen.flatMap(({ row, how }) => {
      const draft = row && !made.has(row.id) && sortDraft(row, how, NO_DESCRIPTION)
      return draft ? [{ ...draft, id: 'underway-' + row.id, created_at: '' } as Item] : []
    })
    const now = !changed.size ? items : items.flatMap((item) => {
      const how = changed.get(item.id)
      return how === undefined ? [item] : how === 'exclude' ? [] : [{ ...item, ...decidedItem(item, how) }]
    })
    return coming.length ? [...coming, ...now] : now
  }, [items])
  /** The items with those that are being saved. */
  const itemsNow = useMemo(() => withChoices(underway), [withChoices, underway])
  const talk = useMemo(() => {
    const waiting = new Set(underway.map(idOf))
    return items.filter((item) => !item.paid && item.pending && !waiting.has(item.id))
  }, [items, underway])

  // ── What is chosen, before it is added ──
  const [choices, setChoices] = useState<Choices>({})
  useEffect(() => {
    if (!userId) return
    const kept = readChoices(userId)
    setChoices((now) => ({ ...kept.choices, ...now }))
    setNotDuplicates((now) => new Set([...kept.second, ...now]))
  }, [userId])
  const listRead = inboxRead && !!monthEnd.read
  useEffect(() => {
    if (!userId || !listRead) return
    const there = new Set([...inbox.map((row) => row.id), ...items.filter((item) => item.pending).map((item) => item.id)])
    keepChoices(userId, { choices: Object.fromEntries(Object.entries(choices).filter(([id]) => there.has(id))), second: [...notDuplicates].filter((id) => there.has(id)) })
  }, [userId, listRead, inbox, items, choices, notDuplicates])
  const choose = useCallback((id: string, how: Treatment) => setChoices((now) => ({ ...now, [id]: how })), [])
  const forget = useCallback((ids: ReadonlySet<string>) => setChoices((now) => Object.fromEntries(Object.entries(now).filter(([id]) => !ids.has(id)))), [])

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

  // A code that is needed is asked for before anything is saved (plan 170):
  // afterwards the rows could not be marked. A check that fails stops nobody:
  // without a connection the items wait on this device.
  const allowed = () => withSecondFactor(Bank.requireBankAccess).then((access) => access.done, () => true)
  const decided = (row: Bank.InboxRow): Bank.DecidedRow => ({ ...row, decided_at: new Date().toISOString() })
  const without = (ids: ReadonlySet<string>) => (now: Bank.DecidedRow[]) => now.filter((row) => !ids.has(row.id))

  /** The purchases from the bank. Null when nothing was saved. */
  async function saveRows(chosen: { row: Bank.InboxRow; how: Treatment }[]): Promise<{ marked: boolean; done: string[]; restore: () => Promise<void> } | null> {
    if (!(await allowed())) return null
    const drafts = chosen.map(({ row, how }) => sortDraft(row, how, NO_DESCRIPTION))
    const kept = chosen.filter((_, i) => drafts[i]).map(({ row }) => row)
    const leftOut = chosen.filter((_, i) => !drafts[i]).map(({ row }) => row)
    let saved: Item[] = []
    try {
      if (kept.length) saved = await Store.addItems(drafts.filter((draft) => draft !== null))
    } catch (error) {
      monthEnd.saveError(error)
      // Queued: they are on this device, and hidden here by their source.
      if (isQueued(error)) { monthEnd.undo.clear(); await monthEnd.refresh() }
      return null
    }
    monthEnd.addSaved(saved)
    setSortedHere((now) => new Set([...now, ...kept.map((row) => row.id)]))

    let marked = true
    try {
      await Bank.markInbox(kept.map((row) => row.id), 'imported')
      await Bank.markInbox(leftOut.map((row) => row.id), 'dismissed')
    } catch { marked = false }
    if (!marked && !kept.length) { monthEnd.showToast(v.sort.notLeftOut); return null }

    if (marked) {
      const ids = new Set(chosen.map(({ row }) => row.id))
      setInbox((now) => now.filter((row) => !ids.has(row.id)))
      setImported((now) => [...now, ...kept.map(decided)])
      setDismissed((now) => [...now, ...leftOut.map(decided)])
    }
    // One that was to be left out is still undecided when it could not be marked.
    const done = (marked ? [...kept, ...leftOut] : kept).map((row) => row.id)
    return { marked, done, restore: () => takeBack(chosen.map(({ row }) => row), saved.map((item) => item.id)) }
  }

  /** What was saved as "ask later". False when one of them could not be saved. */
  async function saveItems(chosen: { item: Item; how: Treatment }[], restores: (() => Promise<unknown>)[]): Promise<boolean> {
    for (const { item, how } of chosen) {
      try {
        if (how === 'exclude') await Store.removeItem(item.id)
        else await Store.updateItem(item.id, decidedItem(item, how))
      } catch (error) {
        monthEnd.saveError(error)
        return false
      }
      restores.push(how === 'exclude'
        ? () => Store.addItem(withoutId(item) as ItemDraft)
        : () => Store.updateItem(item.id, { split: item.split, amount: item.amount, pending: item.pending }))
    }
    return true
  }

  /** The ids of what was saved. */
  async function save(chosen: Choice[], message: string): Promise<string[]> {
    const ofRows = chosen.flatMap(({ row, how }) => (row ? [{ row, how }] : []))
    const ofItems = chosen.flatMap(({ item, how }) => (item ? [{ item, how }] : []))
    const restores: (() => Promise<unknown>)[] = []
    let marked = true
    const done: string[] = []
    if (ofRows.length) {
      const rows = await saveRows(ofRows)
      if (!rows) return []
      marked = rows.marked
      done.push(...rows.done)
      restores.push(rows.restore)
    }
    const all = await saveItems(ofItems, restores)
    done.push(...ofItems.slice(0, restores.length - (ofRows.length ? 1 : 0)).map(({ item }) => item.id))
    if (ofItems.length) await monthEnd.refresh()
    forget(new Set(done))
    if (!all) { monthEnd.undo.clear(); return done }
    monthEnd.flashSaved()
    monthEnd.undo.offer(marked ? message : t.imp.bankNotMarked, async () => {
      for (const restore of restores) await restore()
      setChoices((now) => ({ ...now, ...Object.fromEntries(chosen.filter((choice) => !choice.there).map((choice) => [idOf(choice), choice.how])) }))
    })
    return done
  }

  /** The bank rows first: if that fails nothing has changed, and if the items then
   *  can't be removed, the rows stay hidden by them. */
  async function takeBack(rows: Bank.InboxRow[], itemIds: string[]): Promise<void> {
    await Bank.restoreInbox(rows.map((row) => row.id))
    let queued: unknown = null
    try {
      if (itemIds.length) await Store.removeItems(itemIds)
    } catch (error) {
      if (!isQueued(error)) throw error
      queued = error
    }
    monthEnd.dropSaved(itemIds)
    const back = new Set(rows.map((row) => row.id))
    setInbox((now) => [...now.filter((row) => !back.has(row.id)), ...rows].sort((x, y) => x.date_purchased.localeCompare(y.date_purchased)))
    setDismissed(without(back)); setImported(without(back))
    if (queued) throw queued
  }

  // One after the other, in the order they were pressed.
  const queue = useRef<Promise<void>>(Promise.resolve())
  const latestSave = useRef(save)
  useEffect(() => { latestSave.current = save })
  const adding = useRef(new Set<string>())
  /** Saves the choices. Gives the ids of what was saved. */
  const add = useCallback((asked: Choice[], message: string): Promise<string[]> => {
    // A second press can come before the row is gone.
    const fresh = asked.filter((choice) => !adding.current.has(idOf(choice)))
    if (!fresh.length) return Promise.resolve([])
    const ids = new Set(fresh.map(idOf))
    ids.forEach((id) => adding.current.add(id))
    setUnderway((now) => [...now, ...fresh])
    const run = queue.current
      .then(() => latestSave.current(fresh, message))
      .finally(() => {
        ids.forEach((id) => adding.current.delete(id))
        setUnderway((now) => now.filter((choice) => !ids.has(idOf(choice))))
      })
    queue.current = run.then(() => {}, () => {})
    return run
  }, [])

  // ── Changing it afterwards ──
  const purchases = useMemo(
    () => labelPurchases<Bank.InboxRow>(items, { undecided: [...groups.fresh, ...groups.duplicates], imported, dismissed }),
    [items, groups, imported, dismissed],
  )
  const move = async (row: Bank.InboxRow, state: 'imported' | 'dismissed') => {
    await Bank.redecideInbox(row.id, state)
    const id = new Set([row.id])
    setImported((now) => [...without(id)(now), ...(state === 'imported' ? [decided(row)] : [])])
    setDismissed((now) => [...without(id)(now), ...(state === 'dismissed' ? [decided(row)] : [])])
  }
  /** Another label for a purchase that is already sorted. Saved at once, with undo. */
  async function relabel({ item, row }: Purchase, how: Treatment, message: string): Promise<void> {
    if (item && how !== 'exclude') { await monthEnd.decide(item, how, message); return }
    if (item && !row) { await monthEnd.removeItem(item, message); return }
    if (!row || !(await allowed())) return
    if (item) {
      // The row first. If the item then can't be removed it still counts, and the
      // row is only one that was "already added".
      try { await move(row, 'dismissed') } catch { monthEnd.showToast(v.sort.notLeftOut); return }
      if (!(await monthEnd.removeItem(item, message, () => move(row, 'imported')))) await move(row, 'imported').catch(() => {})
      return
    }
    const draft = sortDraft(row, how, NO_DESCRIPTION)
    if (!draft) return
    let saved: Item[]
    try {
      saved = await Store.addItems([draft])
    } catch (error) {
      monthEnd.saveError(error)
      if (isQueued(error)) { monthEnd.undo.clear(); await monthEnd.refresh() }
      return
    }
    monthEnd.addSaved(saved)
    // Saved, and that is what counts: a row that is still "not shared" is hidden by it.
    await move(row, 'imported').catch(() => {})
    monthEnd.flashSaved()
    monthEnd.undo.offer(message, async () => {
      const ids = saved.map((one) => one.id)
      await move(row, 'dismissed')
      await Store.removeItems(ids)
      monthEnd.dropSaved(ids)
    })
  }

  /** Not the same as the saved one: from now on a new purchase, without a choice. */
  const isNew = useCallback((id: string) => {
    forget(new Set([id]))
    setNotDuplicates((now) => new Set([...now, id]))
  }, [forget])
  return {
    history, fresh: groups.fresh, duplicates: groups.duplicates, talk, choices, choose, withChoices, itemsNow, purchases,
    saving: underway.length > 0, add, relabel, isNew,
  }
}
export type Sorting = ReturnType<typeof useSorting>
