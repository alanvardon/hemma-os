import { useCallback, useEffect, useRef, useState } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { InboxRow } from '../../../lib/bank-feed-store'
import { inScope, type Person, type Treatment } from '../../../lib/manadsavslut'
import { likelyMatch, type DuplicateRow } from '../../../lib/month-end-sort'
import { isQueued } from '../../../lib/persistence-error'
import type { BankFeed } from '../useBankFeed'
import type { MonthEnd } from '../useMonthEnd'
import type { NewRow, Sorting } from '../useSorting'
import { vm } from './messages'
import { usePurchaseWords } from './usePurchaseWords'

/** One purchase from the bank to decide about. */
export interface SortCard {
  id: string
  row: NewRow
  name: string
  when: string
  cardName: string
  payer: Person
  amount: number
  /** What was chosen for the same shop last time. Suggested, never chosen. */
  last: Treatment | null
}
/** One that may be there already, and the saved one it is like. */
export interface PairCard extends SortCard { pair: DuplicateRow<InboxRow>; likely: 'second' | 'same' | null }
export const isPair = (card: SortCard): card is PairCard => 'pair' in card
export type SortMode = 'one' | 'list'

interface Decision { card: SortCard; how: Treatment; there: boolean }
/** One press that can be taken back. */
interface Step { ids: readonly string[]; message: string; back: () => Promise<unknown> }

const MODE_KEY = 'hemma-month-end-sorting'
const readMode = (): SortMode => { try { return localStorage.getItem(MODE_KEY) === 'list' ? 'list' : 'one' } catch { return 'one' } }

/**
 * Going through the purchases from the bank, all of them in one queue with the newest
 * first. A shop that is known has last time's choice as a suggestion. Every answer is
 * saved at once and takes the purchase away, so that what is left is what is left to
 * do. The answers can be taken back one by one, the latest first.
 */
export function useTriage({ sorting, feed, monthEnd, nameOf, self, month, onDecide }: {
  sorting: Sorting; feed: BankFeed; monthEnd: MonthEnd; nameOf: (p: Person) => string
  /** Who is signed in, when that is known: on their own purchases it isn't said whose card it was. */
  self: Person | null
  /** The month of the page, or 'all'. */
  month: string
  /** Something was decided: the page stays on this month, also when nothing is left in it. */
  onDecide: () => void
}) {
  const s = useMessages(vm).sort
  const words = usePurchaseWords(nameOf, self)
  const { fresh, duplicates, second } = sorting
  const [mode, setMode] = useState<SortMode>(readMode)
  const [steps, setSteps] = useState<readonly Step[]>([])
  const [sorted, setSorted] = useState<ReadonlySet<string>>(new Set())

  // ── What is left ──
  const cardOf = (row: NewRow): SortCard => ({
    id: row.id, row, name: words.name(row.description), when: words.day(row.date_purchased), cardName: row.frontedBy === self ? '' : words.cardOf(row.frontedBy),
    payer: row.frontedBy, amount: row.charge,
    // One more of the same: that is a question of its own.
    last: second.has(row.id) ? null : row.suggested,
  })
  const queue: (SortCard | PairCard)[] = [
    ...inScope(fresh, month).map(cardOf),
    ...inScope(duplicates, month).map((row): PairCard => ({ ...cardOf(row), last: null, pair: row, likely: likelyMatch(row, feed.decidedRead === 'yes', Date.now()) })),
  ].sort((a, b) => b.row.date_purchased.localeCompare(a.row.date_purchased))
    // One that was just said to be another purchase comes next.
    .sort((a, b) => Number(second.has(b.id)) - Number(second.has(a.id)))
  const known = queue.filter((card) => card.last)
  const left = queue.length
  const undecided = new Set([...fresh, ...duplicates].map((row) => row.id))
  /** Since this month was opened. */
  const done = [...sorted].filter((id) => !undecided.has(id)).length

  // ── Taking back ──
  const drop = useCallback((step: Step) => setSteps((now) => now.filter((one) => one !== step)), [])
  /** What is changed in another way can't be taken back as it was. */
  const settled = useCallback((id: string) => setSteps((now) => now.filter((one) => !one.ids.includes(id))), [])
  const forget = useCallback(() => setSteps([]), [])
  // Of another month there is nothing to see when it is taken back.
  const [of, setOf] = useState(month)
  if (of !== month) { setOf(month); setSteps([]); setSorted(new Set()) }

  // The latest answer is what the page's "Undo" takes back, then the one before it. It
  // is told when the last purchase is gone: until then the button is beside the cards.
  const { offer, canUndo } = monthEnd.undo
  const top = steps.at(-1)
  const offered = useRef<Step | undefined>(undefined)
  useEffect(() => {
    const again = offered.current === top
    if (!top || (again && canUndo)) return
    offered.current = top
    offer(top.message, async () => {
      try { await top.back() } catch (error) {
        // Queued on this device: it is done, and doing it again would do it twice.
        if (isQueued(error)) drop(top)
        throw error
      }
      drop(top)
    }, again || left > 0)
  }, [top, canUndo, offer, drop, left])

  // ── Deciding ──
  function decide(decisions: readonly Decision[], message: string) {
    if (!decisions.length) return
    onDecide()
    monthEnd.undo.clear()
    setSorted((now) => new Set([...now, ...decisions.map(({ card }) => card.id)]))
    const saving = sorting.add(decisions.map(({ card, how, there }) => ({ row: card.row, how, there })))
    const step: Step = { ids: decisions.map(({ card }) => card.id), message, back: async () => { await (await saving)?.restore() } }
    setSteps((now) => [...now, step])
    // Not saved: it is back among those that are left, with the error in a message.
    void saving.then((saved) => { if (!saved) { monthEnd.undo.clear(); drop(step) } })
    return saving
  }
  const pick = (card: SortCard, how: Treatment) => decide([{ card, how, there: false }], s.sortedOne(card.name, words.labelOf(how, card.payer, card.amount)))
  /** The same as last time, for every shop that is known. */
  const pickKnown = () => decide(known.map((card) => ({ card, how: card.last!, there: false })), s.sortedMany(known.length))
  const isThere = (which: readonly PairCard[]) => decide(
    which.map((card) => ({ card, how: 'exclude', there: true })), which.length === 1 ? s.sortedOne(which[0].name, s.isSame) : s.sameMany(which.length),
  )
  function isTwo(card: PairCard) {
    onDecide()
    sorting.isNew(card.id)
    setSteps((now) => [...now, { ids: [card.id], message: s.sortedOne(card.name, s.isTwo), back: async () => sorting.askAgain(card.id) }])
  }

  return {
    mode, changeMode: (next: SortMode) => { setMode(next); try { localStorage.setItem(MODE_KEY, next) } catch { /* for this visit only */ } },
    queue, known, left, done, words, pick, pickKnown, isThere, isTwo, settled, forget,
  }
}
export type Triage = ReturnType<typeof useTriage>
