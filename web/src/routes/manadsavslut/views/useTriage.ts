import { useEffect, useMemo, useRef, useState } from 'react'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import type { InboxRow } from '../../../lib/bank-feed-store'
import { stockholmTodayISO } from '../../../lib/date'
import { defaultTriageMonth, monthKey, monthLabel, triageMonthKeys, type Person, type Treatment } from '../../../lib/manadsavslut'
import { likelyMatch, type DuplicateRow, type PurchaseLabel } from '../../../lib/month-end-sort'
import { isQueued } from '../../../lib/persistence-error'
import type { BankFeed } from '../useBankFeed'
import type { MonthEnd } from '../useMonthEnd'
import type { NewRow, Purchase, Sorting } from '../useSorting'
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
  /** What was chosen for the same shop last time. */
  last: Treatment | null
  /** What is filled in, and not saved yet. */
  how: Treatment | null
}
/** One that may be there already, and the saved one it is like. */
export interface PairCard extends SortCard { pair: DuplicateRow<InboxRow>; likely: 'second' | 'same' | null }

export const BINS = ['shared', 'own', 'later', 'there'] as const
export type Bin = (typeof BINS)[number]
/** `purchase` is missing while it is being saved, and for one that was there already. */
export interface Sorted { id: string; card: SortCard; purchase?: Purchase }
export type SortMode = 'one' | 'list'

interface Decision { card: SortCard; how: Treatment; there: boolean }
/** One press that can be taken back. */
interface Step { ids: readonly string[]; message: string; back: () => Promise<unknown> }

const MODE_KEY = 'hemma-month-end-sorting'
const readMode = (): SortMode => { try { return localStorage.getItem(MODE_KEY) === 'list' ? 'list' : 'one' } catch { return 'one' } }
export const binOf = (how: PurchaseLabel, there = false): Bin => (there ? 'there' : how === 'exclude' ? 'own' : how === 'pending' ? 'later' : 'shared')

/**
 * Going through the purchases from the bank: first those that may be there already,
 * then those the app can't guess, then those that are filled in like last time.
 * Every answer is saved at once and takes the purchase away, so that what is left is
 * what is left to do. While the screen is open each answer can be taken back, the
 * latest first.
 */
export function useTriage({ sorting, feed, monthEnd, nameOf }: { sorting: Sorting; feed: BankFeed; monthEnd: MonthEnd; nameOf: (p: Person) => string }) {
  const s = useMessages(vm).sort
  const { lang } = useLang()
  const words = usePurchaseWords(nameOf)
  const { fresh, duplicates, choices, second } = sorting
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<SortMode>(readMode)
  const [monthChoice, setMonth] = useState<string | null>(null)
  const [decided, setDecided] = useState<ReadonlyMap<string, Decision>>(new Map())
  const [steps, setSteps] = useState<readonly Step[]>([])
  const [undoing, setUndoing] = useState(false)
  /** Those that were asked about, and still are when their shop gets a last time. If they
   *  moved to the filled in ones, another purchase would be under a finger on its way down. */
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set())

  // ── Which months ──
  const rows = useMemo(() => [...fresh, ...duplicates], [fresh, duplicates])
  const months = useMemo(() => triageMonthKeys(rows.map((row) => row.date_purchased)), [rows])
  const month = months.length < 2 ? 'all' : monthChoice !== null && (monthChoice === 'all' || months.includes(monthChoice))
    ? monthChoice : defaultTriageMonth(months, stockholmTodayISO())
  // While it is gone through, the month stays the one it was begun with: when its last
  // purchase is gone, the others are offered and don't just turn up.
  const [begun, setBegun] = useState('all')
  const scope = open ? begun : month
  const shown = (row: NewRow) => scope === 'all' || monthKey(row.date_purchased) === scope
  const elsewhere = rows.filter((row) => !shown(row)).length

  // ── What is left ──
  const cardOf = (row: NewRow): SortCard => ({
    id: row.id, row, name: words.name(row.description), when: words.day(row.date_purchased), cardName: s.card(nameOf(row.frontedBy)),
    payer: row.frontedBy, amount: row.charge, last: row.suggested, how: choices[row.id] ?? (second.has(row.id) || asked.has(row.id) ? null : row.suggested),
  })
  // Newest first, as in the bank.
  const newest = (a: NewRow, b: NewRow) => b.date_purchased.localeCompare(a.date_purchased)
  const cards = fresh.filter(shown).sort(newest).map(cardOf)
  // One that was just said to be another purchase comes next.
  const ask = cards.filter((card) => !card.how).sort((a, b) => Number(second.has(b.id)) - Number(second.has(a.id)))
  const filled = cards.filter((card) => card.how)
  const news = open ? ask.map((card) => card.id).filter((id) => !asked.has(id)).join(' ') : ''
  useEffect(() => { if (news) setAsked((now) => new Set([...now, ...news.split(' ')])) }, [news])
  // What was chosen before it was known to be there already doesn't count.
  const pairs = duplicates.filter(shown).sort(newest).map((row): PairCard => ({
    ...cardOf(row), how: null, pair: row, likely: likelyMatch(row, feed.decidedRead === 'yes', Date.now()),
  }))
  const left = pairs.length + cards.length

  // ── What was decided since the screen opened ──
  const undecided = new Set(rows.map((row) => row.id))
  const purchases = new Map(sorting.purchases.map((one) => [one.id, one]))
  const bins: Record<Bin, Sorted[]> = { shared: [], own: [], later: [], there: [] }
  for (const [id, { card, how, there }] of decided) {
    if (undecided.has(id)) continue
    const purchase = purchases.get(id)
    // The label may have been changed since.
    bins[binOf(purchase?.label ?? how, there)].push({ id, card, purchase })
  }
  const sorted = BINS.reduce((n, bin) => n + bins[bin].length, 0)

  // ── Deciding ──
  const drop = (step: Step) => setSteps((now) => now.filter((one) => one !== step))
  /** What is changed in another way can't be taken back as it was. */
  const settled = (id: string) => setSteps((now) => now.filter((one) => !one.ids.includes(id)))
  function decide(decisions: readonly Decision[], message: string) {
    if (!decisions.length) return
    monthEnd.undo.clear()
    setDecided((now) => new Map([...now, ...decisions.map((one) => [one.card.id, one] as const)]))
    const saving = sorting.add(decisions.map(({ card, how, there }) => ({ row: card.row, how, there })))
    const step: Step = { ids: decisions.map(({ card }) => card.id), message, back: async () => { await (await saving)?.restore() } }
    setSteps((now) => [...now, step])
    // Not saved: it is back among those that are left, with the error in a message.
    void saving.then((saved) => { if (!saved) { drop(step); monthEnd.undo.clear() } })
    return saving
  }
  const pick = (card: SortCard, how: Treatment) => decide([{ card, how, there: false }], s.sortedOne(card.name, words.labelOf(how, card.payer, card.amount)))
  const approve = () => decide(filled.map((card) => ({ card, how: card.how!, there: false })), s.sortedMany(filled.length))
  const isThere = (which: readonly PairCard[]) => decide(
    which.map((card) => ({ card, how: 'exclude', there: true })), which.length === 1 ? s.sortedOne(which[0].name, s.isSame) : s.sameMany(which.length),
  )
  function isTwo(card: PairCard) {
    sorting.isNew(card.id)
    setSteps((now) => [...now, { ids: [card.id], message: s.sortedOne(card.name, s.isTwo), back: async () => sorting.askAgain(card.id) }])
  }

  const running = useRef(false)
  async function back() {
    const step = steps.at(-1)
    if (!step || running.current) return
    running.current = true
    setUndoing(true)
    try {
      await step.back()
      drop(step)
    } catch (error) {
      // Queued on this device: it is done, and doing it again would do it twice.
      if (isQueued(error)) { drop(step); monthEnd.showToast(s.notInCloud(s.undone)) } else monthEnd.showToast(s.undoFailed)
    } finally { running.current = false; setUndoing(false) }
  }
  /** One that was said to be there already is asked about again. */
  async function reopen(card: SortCard) {
    if (await sorting.reopen(card.row)) settled(card.id)
  }

  // ── The screen ──
  function start() {
    monthEnd.undo.dismiss()
    setBegun(month); setDecided(new Map()); setSteps([]); setAsked(new Set()); setOpen(true)
  }
  function close() {
    if (!open) return
    setOpen(false)
    // The latest one can still be undone where the screen was opened.
    const step = steps.at(-1)
    if (step) monthEnd.undo.offer(step.message, step.back)
    setSteps([])
  }
  return {
    open, start, close, mode,
    changeMode: (next: SortMode) => { setMode(next); try { localStorage.setItem(MODE_KEY, next) } catch { /* for this visit only */ } },
    months, month, setMonth, scope, elsewhere, showAll: () => { setMonth('all'); setBegun('all') },
    monthText: (key: string) => { const text = monthLabel(key, lang); return text.charAt(0).toUpperCase() + text.slice(1) },
    countIn: (key: string) => rows.filter((row) => monthKey(row.date_purchased) === key).length,
    pairs, ask, filled, left, bins, sorted, words,
    pick, fill: (card: SortCard, how: Treatment) => sorting.choose(card.id, how), approve, isThere, isTwo, reopen, settled,
    canUndo: steps.length > 0, undoing, back,
  }
}
export type Triage = ReturnType<typeof useTriage>
