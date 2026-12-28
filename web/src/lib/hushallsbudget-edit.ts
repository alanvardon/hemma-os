/* hushallsbudget-edit.ts — changes to a budget, and how each is taken back.
   Pure: every function returns a new state, or the same one when there is nothing
   to do. An undo is made on the budget as it is then, not by putting an old copy
   back, so what was changed in between stays. */

import type { BudgetState, Category, Owner, Row } from './hushallsbudget'

export type BudgetList = 'incomes' | 'costs' | 'savings'
/** Whose a line is, and for shared costs in which group. */
export interface Place { owner: Owner; category?: string }

const withList = (state: BudgetState, list: BudgetList, rows: Row[]): BudgetState => ({ ...state, [list]: rows })
const inPlace = (row: Row, { owner, category }: Place): Row => {
  const { category: _old, ...rest } = row
  return category ? { ...rest, owner, category } : { ...rest, owner }
}

export function addRow(state: BudgetState, list: BudgetList, place: Place, label = '', amount = 0): { state: BudgetState; id: string } {
  const taken = new Set([...state.incomes, ...state.costs, ...state.savings].map((row) => row.id))
  let seq = (state.seq || 1000) + 1
  while (taken.has('r' + seq)) seq++
  const id = 'r' + seq
  return { state: { ...withList(state, list, [...state[list], inPlace({ id, label, amount, owner: place.owner }, place)]), seq }, id }
}

export function changeRow(state: BudgetState, list: BudgetList, id: string, change: Partial<Pick<Row, 'label' | 'amount'>>): BudgetState {
  const old = state[list].find((row) => row.id === id)
  if (!old || Object.entries(change).every(([key, value]) => old[key as 'label' | 'amount'] === value)) return state
  return withList(state, list, state[list].map((row) => (row.id === id ? { ...row, ...change } : row)))
}

/** `undo` puts the line back where it was. */
export function removeRow(state: BudgetState, list: BudgetList, id: string): { state: BudgetState; undo: (now: BudgetState) => BudgetState } {
  const at = state[list].findIndex((row) => row.id === id)
  if (at < 0) return { state, undo: (now) => now }
  const row = state[list][at]
  return {
    state: withList(state, list, state[list].filter((one) => one.id !== id)),
    undo: (now) => {
      if (now[list].some((one) => one.id === id)) return now
      // Its group can have been removed since.
      const known = !row.category || now.categories.some((one) => one.id === row.category)
      const back = known ? row : inPlace(row, { owner: row.owner, category: now.categories[0]?.id })
      return withList(now, list, now[list].toSpliced(at, 0, back))
    },
  }
}

/** Moves a line to another person or group, last in it. */
export function moveRow(state: BudgetState, list: BudgetList, id: string, place: Place): { state: BudgetState; undo: (now: BudgetState) => BudgetState } {
  const at = state[list].findIndex((row) => row.id === id)
  const row = state[list][at]
  if (!row || row.source || (row.owner === place.owner && row.category === place.category)) return { state, undo: (now) => now }
  return {
    state: withList(state, list, [...state[list].filter((one) => one.id !== id), inPlace(row, place)]),
    undo: (now) => {
      const moved = now[list].find((one) => one.id === id)
      if (!moved || (row.category && !now.categories.some((one) => one.id === row.category))) return now
      return withList(now, list, now[list].filter((one) => one.id !== id).toSpliced(at, 0, inPlace(moved, row)))
    },
  }
}

export function addCategory(state: BudgetState, name = ''): { state: BudgetState; id: string } {
  const taken = new Set(state.categories.map((one) => one.id))
  let catSeq = (state.catSeq || 0) + 1
  while (taken.has('c-' + catSeq)) catSeq++
  const id = 'c-' + catSeq
  return { state: { ...state, catSeq, categories: [...state.categories, { id, name }] }, id }
}

export function renameCategory(state: BudgetState, id: string, name: string): BudgetState {
  if (!state.categories.some((one) => one.id === id && one.name !== name)) return state
  return { ...state, categories: state.categories.map((one) => (one.id === id ? { ...one, name } : one)) }
}

/** Removes a group. Its lines move to the first group, or for the first one to
 *  the next. The last group can't be removed: null. */
export function removeCategory(state: BudgetState, id: string): { state: BudgetState; to: Category; moved: number; undo: (now: BudgetState) => BudgetState } | null {
  const at = state.categories.findIndex((one) => one.id === id)
  if (at < 0 || state.categories.length < 2) return null
  const category = state.categories[at]
  const to = state.categories[at === 0 ? 1 : 0]
  const isIn = (row: Row) => row.owner === 'joint' && !row.source && row.category === id
  const moved = new Set(state.costs.filter(isIn).map((row) => row.id))
  return {
    to,
    moved: moved.size,
    state: {
      ...state,
      categories: state.categories.filter((one) => one.id !== id),
      costs: state.costs.map((row) => (isIn(row) ? { ...row, category: to.id } : row)),
    },
    undo: (now) => {
      if (now.categories.some((one) => one.id === id)) return now
      return {
        ...now,
        categories: now.categories.toSpliced(at, 0, category),
        // Only those that are still where they were put.
        costs: now.costs.map((row) => (moved.has(row.id) && row.owner === 'joint' && row.category === to.id ? { ...row, category: id } : row)),
      }
    },
  }
}

// ── Amounts as they are written ──────────────────────────────────
/** What an amount field says: "1 293,5". Nothing for 0. */
export function amountText(amount: number): string {
  if (!amount) return ''
  const [whole, part] = String(Math.round(Math.abs(amount) * 100) / 100).split('.')
  return (amount < 0 ? '-' : '') + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + (part ? ',' + part : '')
}

/** The amount somebody wrote. An empty field is 0; null when it isn't an amount. */
export function readAmount(text: string): number | null {
  const plain = text.replace(/\s|kr\.?$/gi, '').replace(',', '.').replace('−', '-')
  if (!plain) return 0
  return /^-?(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : null
}
