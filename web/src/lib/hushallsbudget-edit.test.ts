import { describe, expect, it } from 'vitest'
import { applyMortgageSync, computeBudget, defaultState, type BudgetState } from './hushallsbudget'
import { addCategory, addRow, amountText, changeRow, moveRow, readAmount, removeCategory, removeRow, renameCategory } from './hushallsbudget-edit'

const budget = (): BudgetState => ({
  ...defaultState(),
  categories: [{ id: 'c1', name: 'Hem' }, { id: 'c2', name: 'Mat' }, { id: 'c3', name: 'Resor' }],
  incomes: [{ id: 'r1', label: 'Lön', amount: 30_000, owner: 'a' }, { id: 'r2', label: 'Lön', amount: 20_000, owner: 'b' }],
  costs: [
    { id: 'r3', label: 'El', amount: 1_000, owner: 'joint', category: 'c1' },
    { id: 'r4', label: 'Mat', amount: 6_000, owner: 'joint', category: 'c2' },
    { id: 'r5', label: 'Gym', amount: 400, owner: 'a' },
  ],
  savings: [{ id: 'r6', label: 'Buffert', amount: 500, owner: 'b' }],
  seq: 6, catSeq: 0,
})
const ids = (state: BudgetState) => state.costs.map((row) => row.id)

describe('lines', () => {
  it('adds one last, in its place, without touching the old budget', () => {
    const before = budget()
    const { state, id } = addRow(before, 'costs', { owner: 'joint', category: 'c2' }, 'Lunch', 250)
    expect(state.costs.at(-1)).toEqual({ id, label: 'Lunch', amount: 250, owner: 'joint', category: 'c2' })
    expect(before).toEqual(budget())
    expect(addRow(before, 'savings', { owner: 'a' }).state.savings.at(-1)).toEqual({ id: 'r7', label: '', amount: 0, owner: 'a' })
  })

  it('never gives out an id that is taken, whatever the counter says', () => {
    expect(addRow({ ...budget(), seq: 2 }, 'incomes', { owner: 'a' }).id).toBe('r7')
    expect(addRow({ ...budget(), seq: Number.NaN }, 'incomes', { owner: 'a' }).id).toBe('r1001')
  })

  it('changes nothing, and returns the same budget, when the value is the same or the line is gone', () => {
    const state = budget()
    expect(changeRow(state, 'costs', 'r3', { amount: 1_000 })).toBe(state)
    expect(changeRow(state, 'costs', 'gone', { amount: 1 })).toBe(state)
    expect(changeRow(state, 'costs', 'r3', { amount: 1_200.5 }).costs[0].amount).toBe(1_200.5)
  })

  it('puts a removed line back where it was and keeps what was changed since', () => {
    const removed = removeRow(budget(), 'costs', 'r4')
    expect(ids(removed.state)).toEqual(['r3', 'r5'])
    const later = changeRow(removed.state, 'costs', 'r3', { amount: 1_500 })
    const back = removed.undo(later)
    expect(ids(back)).toEqual(['r3', 'r4', 'r5'])
    expect(back.costs[0].amount).toBe(1_500)
    expect(removed.undo(back)).toBe(back)
  })

  it('puts a removed line in the first group when its own group is gone', () => {
    const removed = removeRow(budget(), 'costs', 'r4')
    const without = removeCategory(removed.state, 'c2')!.state
    expect(removed.undo(without).costs.find((row) => row.id === 'r4')).toMatchObject({ owner: 'joint', category: 'c1' })
  })

  it('moves a cost between groups and people, and back', () => {
    const state = budget()
    const toGroup = moveRow(state, 'costs', 'r3', { owner: 'joint', category: 'c2' })
    expect(toGroup.state.costs.at(-1)).toMatchObject({ id: 'r3', category: 'c2' })
    expect(toGroup.undo(toGroup.state)).toEqual(state)
    const toPerson = moveRow(state, 'costs', 'r4', { owner: 'b' })
    expect(toPerson.state.costs.at(-1)).toEqual({ id: 'r4', label: 'Mat', amount: 6_000, owner: 'b' })
    expect(computeBudget(toPerson.state)).toMatchObject({ costsJoint: 1_000, costsB: 6_000, totalCosts: 7_400, surplus: computeBudget(state).surplus })
    expect(toPerson.undo(changeRow(toPerson.state, 'costs', 'r4', { amount: 5_000 })).costs[1]).toEqual({ id: 'r4', label: 'Mat', amount: 5_000, owner: 'joint', category: 'c2' })
  })

  it('leaves the lines from the mortgage tool where they are', () => {
    const state = applyMortgageSync(budget(), { ranta: 8_550, amortering: 3_000 })
    expect(moveRow(state, 'costs', 'r-bolan-ranta', { owner: 'a' }).state).toBe(state)
  })
})

describe('groups', () => {
  it('adds and renames one', () => {
    const { state, id } = addCategory({ ...budget(), categories: [{ id: 'c-1', name: 'Hem' }] })
    expect(id).toBe('c-2')
    expect(renameCategory(state, id, 'Djur').categories.at(-1)).toEqual({ id, name: 'Djur' })
    expect(renameCategory(state, id, '')).toBe(state)
  })

  it('moves the lines of a removed one, so that the total stays, and gives them back', () => {
    const state = budget()
    const removed = removeCategory(state, 'c2')!
    expect(removed).toMatchObject({ moved: 1, to: { id: 'c1' } })
    expect(removed.state.costs[1].category).toBe('c1')
    expect(computeBudget(removed.state).totalCosts).toBe(computeBudget(state).totalCosts)
    expect(removed.undo(removed.state)).toEqual(state)
    expect(removeCategory(state, 'c1')!.to.id).toBe('c2')
  })

  it('gives back only the lines that are still where they were put', () => {
    const removed = removeCategory(budget(), 'c2')!
    const moved = moveRow(removed.state, 'costs', 'r4', { owner: 'joint', category: 'c3' }).state
    expect(removed.undo(moved).costs.find((row) => row.id === 'r4')?.category).toBe('c3')
  })

  it('keeps the last one', () => {
    expect(removeCategory({ ...budget(), categories: [{ id: 'c1', name: 'Hem' }] }, 'c1')).toBeNull()
  })
})

describe('amounts as they are written', () => {
  it('reads what people write', () => {
    for (const [text, amount] of [['1 500', 1_500], ['1\u00a0500 kr', 1_500], ['99,50', 99.5], ['-200', -200], ['−200', -200], ['', 0], ['12.', 12], [',5', 0.5]] as const) expect(readAmount(text), text).toBe(amount)
  })
  it('never makes an amount of something else', () => {
    for (const text of ['tusen', '12a', '1,2,3', '-', '1e5', '12 500:-']) expect(readAmount(text), text).toBeNull()
  })
  it('writes an amount so that it is read back the same', () => {
    expect([0, 1_500, 1_234_567, 99.5, -200, 0.1 + 0.2].map(amountText)).toEqual(['', '1 500', '1 234 567', '99,5', '-200', '0,3'])
    for (const amount of [8_550, 1_293.5, 0.01, 999, 1_000]) expect(readAmount(amountText(amount))).toBe(amount)
  })
})
