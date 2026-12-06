import { describe, expect, it } from 'vitest'
import { buildSubmission } from '../lib/hushallsbudget'
import type { MonthView } from '../lib/loner'
import { genitive, monthLabel, monthStatusText, shortDate, transferSentence } from './loner-labels'
import { m } from './Loner.messages'

const row = buildSubmission({
  month: '2026-10',
  incomesA: [{ label: 'Lön', amount: 38450 }, { label: 'Barnbidrag', amount: 1250 }],
  incomesB: [{ label: 'Lön', amount: 31200 }],
  personAName: 'Alex', personBName: 'Sam',
})

const view = (status: MonthView['status'], halves: MonthView['halves'] = {}): MonthView =>
  ({ month: '2026-10', status, halves, submission: null, duplicates: [] }) as unknown as MonthView
const half = { total: 1 } as unknown as MonthView['halves']['a']

describe('loner-labels in both languages', () => {
  it('names the month', () => {
    expect(monthLabel('2026-10', 'sv')).toBe('oktober 2026')
    expect(monthLabel('2026-10', 'en')).toBe('October 2026')
    expect(monthLabel('nope', 'en')).toBe('nope')
    expect(monthLabel('', 'sv')).toBe('—')
  })

  it('formats a short date with the month word of the language', () => {
    expect(shortDate('2026-10-03T12:00:00Z', 'sv')).toBe('3 okt')
    expect(shortDate('2026-10-03T12:00:00Z', 'en')).toBe('3 Oct')
    expect(shortDate('garbage', 'en')).toBe('')
    expect(shortDate(null, 'sv')).toBe('')
  })

  it('forms the possessive', () => {
    expect(genitive('Sam', 'sv')).toBe('Sams')
    expect(genitive('Lars', 'sv')).toBe('Lars')
    expect(genitive('Sam', 'en')).toBe('Sam’s')
    expect(genitive('Lars', 'en')).toBe('Lars’')
  })

  it('states the transfer with the payer first (A pays B, golden 4 250 kr)', () => {
    expect(transferSentence(row, m.sv.transfer)).toBe(`Alex betalar Sam ${row.transfer_amount === 4250 ? '4 250 kr' : ''}`.trim())
    expect(transferSentence(row, m.en.transfer)).toMatch(/^Alex pays Sam 4.250 kr$/)
    const even = { ...row, transfer_amount: 0 }
    expect(transferSentence(even, m.sv.transfer)).toBe('Jämnt — ingen överföring')
    expect(transferSentence(even, m.en.transfer)).toBe('Even — no transfer')
  })

  it('keeps the payer on the transfer_from side when B pays', () => {
    const bPays = { ...row, transfer_from: 'b' as const, transfer_to: 'a' as const }
    expect(transferSentence(bPays, m.en.transfer)).toMatch(/^Sam pays Alex /)
    expect(transferSentence(bPays, m.sv.transfer)).toMatch(/^Sam betalar Alex /)
  })

  it('words every month status', () => {
    const nameOf = (s: 'a' | 'b') => (s === 'a' ? 'Alex' : 'Sam')
    const cases: [MonthView, string, string][] = [
      [view('complete'), 'Klar', 'Complete'],
      [view('zero_total'), 'Summan är 0 kr', 'The total is 0 kr'],
      [view('waiting', { a: half }), 'Väntar på Sam', 'Waiting for Sam'],
      [view('waiting'), 'Väntar på att månaden slutförs', 'Waiting for the month to be completed'],
      [view('empty'), 'Ej inskickad', 'Not submitted'],
    ]
    for (const [v, sv, en] of cases) {
      expect(monthStatusText(v, nameOf, m.sv.status)).toBe(sv)
      expect(monthStatusText(v, nameOf, m.en.status)).toBe(en)
    }
  })
})
