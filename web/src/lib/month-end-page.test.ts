import { describe, expect, it } from 'vitest'
import { closedMonths, dayIn, monthTabs, nextMonth, openingMonth, progressOf, readLeftCounts, settledMonths, settlementMonth, stepNow, sumState, type Progress } from './month-end-page'

const TODAY = '2026-12-28'
const item = (date_purchased: string, paid: boolean) => ({ date_purchased, paid })

describe('which month', () => {
  it('opens on the newest month that is over and has something left', () => {
    expect(openingMonth(['2026-12', '2026-11', '2026-09'], ['2026-10'], TODAY)).toBe('2026-11')
    expect(openingMonth(['2026-12', '2026-09'], [], TODAY)).toBe('2026-09')
    expect(openingMonth(['2027-01'], [], '2027-01-02')).toBe('2027-01')
    expect(openingMonth(['2026-12', ''], [], TODAY)).toBe('2026-12')
    expect(openingMonth([''], [], TODAY)).toBe('')
  })
  it('with nothing left: the one settled last, or none', () => {
    expect(openingMonth([], ['2026-11', '2026-10'], TODAY)).toBe('2026-11')
    expect(openingMonth([], [], TODAY)).toBe('all')
  })
  it('a settlement is named after the month that is settled, also when that is not the last one', () => {
    expect(settlementMonth('2026-09', [item('2026-09-03', false)], TODAY)).toBe('2026-09')
    expect(settlementMonth('2026-12', [item('2026-12-03', false)], TODAY)).toBe('2026-12')
    expect(settlementMonth('', [item('', false)], TODAY)).toBe('')
    expect(settlementMonth('all', [item('2026-09-03', false), item('2026-09-30', false)], TODAY)).toBe('2026-09')
  })
  it('with purchases from more than one month: the calendar month that ended last', () => {
    const several = [item('2026-08-03', false), item('2026-09-30', false)]
    expect(settlementMonth('all', several, TODAY)).toBe('2026-11')
    expect(settlementMonth('all', several, '2026-10-01')).toBe('2026-09')
    expect(settlementMonth('all', several, '2026-09-30')).toBe('2026-08')
    expect(settlementMonth('all', [...several, item('2027-01-01', false)], '2027-01-01')).toBe('2026-12')
    expect(settlementMonth('all', [item('', false), item('2026-09-30', false)], TODAY)).toBe('2026-11')
  })
  it('a month with something open is not settled', () => {
    expect(settledMonths([item('2026-10-01', true), item('2026-11-01', true), item('2026-11-09', false), item('2026-12-01', false)])).toEqual(['2026-10'])
    expect(settledMonths([])).toEqual([])
  })
  it('is closed when what is left in it only waits, and open again when there is something new to settle', () => {
    const paid = { ...item('2026-10-01', true), pending: false }
    expect(closedMonths([paid, { ...item('2026-10-09', false), pending: true }])).toEqual(['2026-10'])
    expect(closedMonths([paid, { ...item('2026-10-09', false), pending: false }])).toEqual([])
    // Never settled.
    expect(closedMonths([{ ...item('2026-10-09', false), pending: true }])).toEqual([])
  })
  it('goes on forward, over New Year too, and back only when nothing is later', () => {
    expect(nextMonth(['2026-12', '2026-10', '2026-09'], '2026-10')).toBe('2026-12')
    expect(nextMonth(['2027-01', '2026-11'], '2026-12')).toBe('2027-01')
    expect(nextMonth(['2026-10', '2026-09'], '2026-11')).toBe('2026-09')
    expect(nextMonth(['2026-12', '2026-10'], 'all')).toBe('2026-10')
    expect(nextMonth(['2026-11', ''], '2026-11')).toBeUndefined()
    expect(nextMonth([], '2026-11')).toBeUndefined()
  })
  it('tabs: those left, the one settled last, and the one that is shown, oldest first', () => {
    expect(monthTabs(['2026-12', '2026-11', ''], ['2026-10', '2026-09'], '2026-11')).toEqual(['2026-10', '2026-11', '2026-12', ''])
    expect(monthTabs(['2026-12'], ['2026-10'], '2026-11')).toEqual(['2026-10', '2026-11', '2026-12'])
    expect(monthTabs(['2026-12'], [], 'all')).toEqual(['2026-12'])
  })
})

describe('the counts from the database', () => {
  it('takes only months with whole numbers', () => {
    expect(readLeftCounts({ '2026-11': 3 })).toEqual({ '2026-11': 3 })
    expect(readLeftCounts({})).toEqual({})
    for (const bad of [null, undefined, 3, 'x', [], { november: 3 }, { '2026-11': '3' }, { '2026-11': -1 }, { '2026-11': 1.5 }]) expect(readLeftCounts(bad)).toBeNull()
  })
})

describe('how far somebody has come', () => {
  const of = (month: string, counts: Record<string, number> | null, ...asked: (string | null)[]) =>
    progressOf({ counts, accounts: asked.map((last_sync_at) => ({ last_sync_at })), month, newest: '2026-12', todayISO: TODAY })
  it('counts what is left, of the month or of all', () => {
    expect(of('2026-11', { '2026-11': 3, '2026-12': 1 }, '2026-12-28T08:00:00Z')).toEqual({ kind: 'left', n: 3 })
    expect(of('all', { '2026-11': 3, '2026-12': 1 })).toEqual({ kind: 'left', n: 4 })
  })
  it('does not know when it was not told, or when there is no bank', () => {
    expect(of('2026-11', null, '2026-12-28T08:00:00Z')).toEqual({ kind: 'unknown' })
    expect(of('2026-11', {})).toEqual({ kind: 'byHand' })
  })
  it('a month is done when the bank was asked after it ended, by Swedish time', () => {
    expect(of('2026-11', {}, '2026-12-01T08:00:00Z')).toEqual({ kind: 'done' })
    expect(of('2026-11', {}, '2026-11-30T23:30:00Z')).toEqual({ kind: 'done' })
    expect(of('2026-11', {}, '2026-11-30T22:30:00Z')).toEqual({ kind: 'stale', since: '2026-11-30' })
  })
  it('every card has to have been asked', () => {
    expect(of('2026-11', {}, '2026-12-05T08:00:00Z', '2026-11-20T08:00:00Z')).toEqual({ kind: 'stale', since: '2026-11-20' })
    expect(of('2026-11', {}, '2026-12-05T08:00:00Z', null)).toEqual({ kind: 'stale', since: null })
    expect(of('2026-11', {}, 'not a time')).toEqual({ kind: 'stale', since: null })
  })
  it('this month, and all of them, are done for today', () => {
    for (const month of ['2026-12', 'all']) {
      expect(of(month, {}, '2026-12-28T05:00:00Z')).toEqual({ kind: 'done' })
      expect(of(month, {}, '2026-12-27T05:00:00Z')).toEqual({ kind: 'stale', since: '2026-12-27' })
    }
  })
})

describe('what is said about the sum, and the next step', () => {
  const done: Progress = { kind: 'done' }, left: Progress = { kind: 'left', n: 3 }, byHand: Progress = { kind: 'byHand' }
  const unknown: Progress = { kind: 'unknown' }, stale: Progress = { kind: 'stale', since: '2026-11-20' }
  const sum = (over: Partial<Parameters<typeof sumState>[0]>) => sumState({ settled: false, mine: done, talk: 0, partner: done, over: true, ...over })
  it('is final only when both are known to be done', () => {
    expect(sum({})).toBe('final')
    expect(sum({ mine: byHand })).toBe('final')
    for (const one of [{ mine: left }, { partner: left }, { talk: 1 }, { partner: stale }, { mine: stale }, { mine: unknown }]) expect(sum(one)).toBe('open')
    expect(sum({ partner: unknown })).toBe('none')
    expect(sum({ partner: byHand })).toBe('none')
    expect(sum({ over: false })).toBe('soFar')
    expect(sum({ settled: true, partner: left })).toBe('settled')
  })
  const step = (over: Partial<Parameters<typeof stepNow>[0]>) => stepNow({ settled: false, left: 0, talk: 0, partner: done, ...over })
  it('sorts first, shows what is shared when something is not certain, and then settles', () => {
    expect(step({ left: 2 })).toBe(1)
    expect(step({ left: 2, talk: 1, partner: unknown })).toBe(1)
    expect(step({})).toBe(3)
    for (const one of [{ partner: left }, { partner: unknown }, { partner: byHand }, { partner: stale }, { talk: 1 }]) expect(step(one)).toBe(2)
    expect(step({ settled: true, partner: left })).toBe(3)
  })
})

describe('dayIn: the day an added purchase starts on', () => {
  it('is today in this month, and otherwise the day in the month that is closest to today', () => {
    expect(dayIn('2026-12', TODAY)).toBe(TODAY)
    expect(dayIn('2026-11', TODAY)).toBe('2026-11-30')
    expect(dayIn('2028-02', '2028-03-01')).toBe('2028-02-29')
    expect(dayIn('2027-01', TODAY)).toBe('2027-01-01')
    expect(dayIn('all', TODAY)).toBe(TODAY)
    expect(dayIn('', TODAY)).toBe(TODAY)
  })
})
