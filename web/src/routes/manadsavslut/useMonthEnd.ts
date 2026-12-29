import { useCallback, useEffect, useRef, useState } from 'react'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { useSaveFlash } from '../../components/useSaveFlash'
import { useToast } from '../../components/useToast'
import { useUndo } from '../../components/useUndo'
import { defaultSettings, type Item, type MonthEndSettings, type Payment, type Treatment } from '../../lib/manadsavslut'
import * as Store from '../../lib/manadsavslut-store'
import { decidedItem } from '../../lib/month-end-sort'
import { withoutId } from '../../lib/mortgage-undo'
import { isQueued, toPersistenceError } from '../../lib/persistence-error'
import { saveErrorText } from '../bolanekoll/messages'
import { fmtMoney } from './shared'
import { m } from './messages'
import { vm } from './views/messages'

export type ItemDraft = Omit<Item, 'id' | 'created_at'>
export type SettlementDraft = Omit<Payment, 'id' | 'created_at'>

/** Queued, but the server said no: it is sent again only if the user asks for it. */
const isRefused = (error: unknown) => ['conflict', 'validation'].includes(toPersistenceError(error).category)

/** Items, settlements and settings of Månadsavslut, every write to them, and undo. */
export function useMonthEnd() {
  const { lang } = useLang()
  const t = useMessages(m)
  const v = useMessages(vm)
  const [items, setItems] = useState<Item[]>(() => Store.cachedSnapshot().items)
  const [payments, setPayments] = useState<Payment[]>([])
  const [settings, setSettings] = useState<MonthEndSettings>(defaultSettings())
  const [read, setRead] = useState<Store.MonthEndItemReadResult | null>(null)
  const [loading, setLoading] = useState(true)
  const { toast, showToast } = useToast()
  const { saveVisible: saved, flashSaved } = useSaveFlash()

  const changes = useRef(0)
  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      for (;;) {
        const before = changes.current
        const [detailed, pays, sett] = await Promise.all([Store.listItemsDetailed(), Store.listPayments(), Store.getSettings()])
        // Something was saved here meanwhile, and may not be in what was read.
        if (before !== changes.current) continue
        setRead(detailed); setItems(detailed.rows); setPayments(pays); setSettings(sett)
        return
      }
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void refresh() }, [refresh])

  const saveError = useCallback((error: unknown) => showToast(saveErrorText(error, lang)), [showToast, lang])

  const undo = useUndo({
    failedMessage: v.sort.undoFailed,
    onLost: () => showToast(v.sort.undoLost),
    onUndone: async (queued) => {
      showToast(queued ? v.sort.notInCloud(v.sort.undone) : v.sort.undone)
      await refresh()
    },
  })

  /**
   * One write, then the rows as they are now. False when nothing was kept, so that
   * a form stays open. A new row that is queued is on this device, also when the
   * server refuses it: saving it again would save it twice.
   */
  async function write(run: () => Promise<unknown>, { message, isNew = false }: { message?: string; isNew?: boolean } = {}): Promise<boolean> {
    try {
      await run()
    } catch (error) {
      saveError(error)
      if (!isQueued(error)) return false
      undo.clear()
      await refresh()
      return isNew || !isRefused(error)
    }
    undo.clear()
    await refresh()
    flashSaved()
    if (message) showToast(message)
    return true
  }

  /** The same, with a message that can take it back. */
  async function undoable(run: () => Promise<unknown>, message: string, restore: () => Promise<unknown>): Promise<boolean> {
    let done = message
    try {
      await run()
    } catch (error) {
      if (!isQueued(error) || isRefused(error)) {
        saveError(error)
        if (isQueued(error)) { undo.clear(); await refresh() }
        return false
      }
      done = v.sort.notInCloud(message)
    }
    undo.offer(done, restore)
    await refresh()
    if (done === message) flashSaved()
    return true
  }

  async function saveItem(id: string | null, draft: ItemDraft): Promise<boolean> {
    if (!id) return write(() => Store.addItem(draft), { message: t.items.addedOne, isNew: true })
    const { source: _source, paid: _paid, payment_id: _payment, ...patch } = draft
    return write(() => Store.updateItem(id, patch), { message: t.items.updated })
  }

  // A deleted id never comes back, so it stays here: a second press must do nothing.
  const removed = useRef(new Set<string>())
  async function removeItem(item: Item, message: string = t.items.deleted, alsoRestore?: () => Promise<unknown>): Promise<boolean> {
    if (removed.current.has(item.id)) return false
    removed.current.add(item.id)
    const gone = await undoable(() => Store.removeItem(item.id), message, async () => {
      await Store.addItem(withoutId(item) as ItemDraft)
      await alsoRestore?.()
    })
    if (!gone) removed.current.delete(item.id)
    return gone
  }

  /** Changes who pays for a saved item. */
  function decide(item: Item, how: Exclude<Treatment, 'exclude'>, message: string): Promise<boolean> {
    return undoable(
      () => Store.updateItem(item.id, decidedItem(item, how)),
      message,
      () => Store.updateItem(item.id, { split: item.split, amount: item.amount, pending: item.pending }),
    )
  }

  async function removeAllOpen(): Promise<void> {
    const ids = items.filter((item) => !item.paid).map((item) => item.id)
    await write(() => Store.removeItems(ids), { message: t.items.clearedOpen(ids.length) })
  }

  async function settle(draft: SettlementDraft): Promise<boolean> {
    let payment: Payment | null = null
    const kept = await write(async () => { payment = await Store.settle(draft) }, { isNew: true })
    // Queued, it has no id here to open again; it can be opened from the settled months.
    const id = (payment as Payment | null)?.id
    if (id) undo.offer(draft.amount > 0 ? t.history.settled(fmtMoney(draft.amount)) : t.history.itemsClosed, () => Store.removePayment(id))
    return kept
  }
  const reopen = (id: string) => write(() => Store.removePayment(id), { message: t.history.reopened })
  const saveSettings = (patch: Partial<MonthEndSettings>) => write(() => Store.saveSettings(patch), { message: t.toast.settingsSaved })

  /** Items that were saved a moment ago, before the next read. */
  const addSaved = useCallback((rows: Item[]) => {
    changes.current++
    const ids = new Set(rows.map((row) => row.id))
    setItems((now) => [...rows, ...now.filter((item) => !ids.has(item.id))])
  }, [])
  const dropSaved = useCallback((ids: readonly string[]) => {
    changes.current++
    setItems((now) => now.filter((item) => !ids.includes(item.id)))
  }, [])

  return {
    items, payments, settings, read, loading,
    toast, showToast, saved, flashSaved, saveError, undo,
    refresh, write, saveItem, removeItem, decide, removeAllOpen, settle, reopen, saveSettings, addSaved, dropSaved,
  }
}
export type MonthEnd = ReturnType<typeof useMonthEnd>
