import { describe, expect, it } from 'vitest'
import type { HouseItem } from './huskalendern'
import {
  aheadOf, doneYears, earlierTimes, monthsInto, nearestDot, needsYou, phoneIn, ringDots, seasonAt, yearLeft,
} from './huskalendern-view'

const TODAY = '2026-12-10'
let n = 0
const item = (over: Partial<HouseItem>): HouseItem => ({
  id: over.title ?? `i${++n}`, created_at: '2026-01-01T00:00:00Z', type: 'log', title: 'Sak', category: 'underhåll',
  date: null, cost: null, vendor: null, interval_years: null, remind_days: 60, notes: null, ...over,
})
const contract = (title: string, date: string, over: Partial<HouseItem> = {}) => item({ type: 'contract', category: 'avtal', title, date, ...over })
const log = (title: string, date: string, over: Partial<HouseItem> = {}) => item({ title, date, ...over })

describe('aheadOf', () => {
  it('lists what is late, due and coming, the most urgent first, and leaves out history', () => {
    const list = aheadOf([
      contract('Bredband', '2028-11-01'), log('Nytt tak', '2019-09-14'), log('Rännor', '2026-04-12', { interval_years: 1 }),
      contract('Radon', '2027-02-15', { category: 'besiktning' }), log('Sotning', '2024-11-20', { interval_years: 2 }), contract('El', '2027-01-20'),
      contract('Utan datum', null as never),
    ], TODAY)
    expect(list.map((one) => [one.id, one.kind, one.date, one.days, one.soft, one.status])).toEqual([
      ['Sotning', 'job', '2026-11-20', -20, true, 'overdue'],
      ['El', 'contract', '2027-01-20', 41, false, 'soon'],
      ['Radon', 'job', '2027-02-15', 67, false, 'ok'],
      ['Rännor', 'job', '2027-04-12', 123, true, 'ok'],
      ['Bredband', 'contract', '2028-11-01', 692, false, 'ok'],
    ])
    expect(list.filter(needsYou).map((one) => one.id)).toEqual(['Sotning', 'El'])
  })

  it('takes something entered as done on a day to come as planned for that day', () => {
    expect(aheadOf([log('Måla', '2027-05-01', { interval_years: 5 })], TODAY)).toMatchObject([{ kind: 'job', date: '2027-05-01', soft: false, status: 'ok' }])
    expect(aheadOf([log('Idag', TODAY)], TODAY)).toEqual([])
  })
})

describe('the ring', () => {
  it('has twelve equal months', () => {
    expect(monthsInto('2026-01-01')).toBe(0)
    expect(monthsInto('2026-07-01')).toBe(6)
    expect(monthsInto('2028-02-15')).toBeCloseTo(1 + 14 / 29)
    expect(monthsInto('2026-12-31')).toBeCloseTo(11 + 30 / 31)
  })

  it('counts from today across the new year and leaves out what is a year or more away', () => {
    const dots = ringDots(aheadOf([contract('Mars', '2027-03-10'), contract('Ett år', '2027-12-10'), contract('Nästan', '2027-12-01')], TODAY), TODAY)
    expect(dots.map((dot) => dot.one.id)).toEqual(['Mars', 'Nästan'])
    expect(dots[0].at).toBeCloseTo(3, 1)
    expect(dots[1].at).toBeGreaterThan(11)
  })

  it('lets what is late wait right after today, in order and beside each other', () => {
    const dots = ringDots(aheadOf([contract('Ett', '2024-01-01'), contract('Två', '2026-12-01'), contract('Idag', TODAY), contract('Snart', '2026-12-12')], TODAY), TODAY)
    expect(dots.map((dot) => dot.one.id)).toEqual(['Ett', 'Två', 'Idag', 'Snart'])
    expect(dots[0].at).toBeGreaterThan(0.3) // clear of today's own dot
    expect(dots[0].at).toBeLessThan(1)
    dots.slice(1).forEach((dot, i) => expect(dot.at - dots[i].at).toBeGreaterThan(0.35))
  })

  it('fits any number of dots inside the year, without two in the same place', () => {
    for (const date of ['2025-06-01', '2027-12-08']) {
      const dots = ringDots(aheadOf(Array.from({ length: 60 }, (_, i) => contract('c' + i, date)), TODAY), TODAY)
      expect(dots).toHaveLength(60)
      expect(dots[0].at).toBeGreaterThan(0)
      expect(dots[59].at).toBeLessThan(12)
      dots.slice(1).forEach((dot, i) => expect(dot.at).toBeGreaterThan(dots[i].at))
    }
  })

  it('finds the nearest dot, also round the end of the ring', () => {
    const dots = ringDots(aheadOf([contract('Januari', '2027-01-10'), contract('Augusti', '2027-08-31')], TODAY), TODAY)
    expect(nearestDot(dots, 8)?.one.id).toBe('Augusti')
    expect(nearestDot(dots, 11.5)?.one.id).toBe('Januari')
    expect(nearestDot([], 3)).toBeNull()
  })

  it('knows the season', () => {
    expect([0, 1.9, 2, 5, 8, 10.9, 11, 11.9].map(seasonAt)).toEqual(['winter', 'winter', 'spring', 'summer', 'autumn', 'autumn', 'winter', 'winter'])
  })
})

it('a contract fills its bar with a year or more, and empties it when it has run out', () => {
  expect([-5, 0, 73, 365, 900].map(yearLeft)).toEqual([0, 0, 0.2, 1, 1])
})

describe('what has been done', () => {
  const items = [
    log('Tak', '2019-09-14', { cost: 214_000.5 }), log('Golv', '2019-06-20', { cost: 22_000 }), log('Sotning', '2024-11-20', { cost: 900 }),
    log('Rännor', '2026-04-12'), log('Gratis', '2026-12-10', { cost: 0 }), log('Planerat', '2026-12-11', { cost: 5_000 }), contract('El', '2020-01-01', { cost: 400 }),
    log('Utan datum', null as never, { cost: 1 }),
  ]
  it('is grouped by year, the latest first, with the sum of the costs that are known', () => {
    expect(doneYears(items, TODAY).map((year) => [year.year, year.items.map((one) => one.id), year.cost])).toEqual([
      [2026, ['Gratis', 'Rännor'], 0], [2024, ['Sotning'], 900], [2019, ['Tak', 'Golv'], 236_000.5],
    ])
    expect(doneYears([], TODAY)).toEqual([])
  })

  it('finds the same work done before, whatever the capitals', () => {
    const now = log('Sotning', '2026-11-01', { id: 'now' }), past = [log('sotning ', '2022-11-01', { id: 'a' }), log('Sotning', '2024-11-01', { id: 'b' }), log('Annat', '2024-11-01')]
    expect(earlierTimes(now, [now, ...past], TODAY).map((one) => one.id)).toEqual(['b', 'a'])
  })
})

it('finds a phone number to call', () => {
  expect(phoneIn('Sotarn · 08-123 45 67')).toBe('081234567')
  expect(phoneIn('+46 70 123 45 67 Anna')).toBe('+46701234567')
  expect(phoneIn('Avtal 2027')).toBeNull()
  expect(phoneIn('kundnummer 5540012345')).toBeNull()
  expect(phoneIn(null)).toBeNull()
})
