import { describe, expect, it, vi } from 'vitest'
import real from './municipal-tax.json'
import { allKommuner, choiceFor, findKommuner, kommunTax } from './municipal-tax'

vi.mock('./municipal-tax.json', async (load) => {
  const { default: file } = await load<{ default: { kommuner: Record<string, { name: string; tax: Record<string, number> }> } }>()
  // One kommun with fictional rates, for the rules. The others are the real ones.
  return { default: { ...file, kommuner: { ...file.kommuner, '9999': { name: 'Påhittad', tax: { 2026: 31.5, 2027: 31.72 } } } } }
})

describe('the file', () => {
  const kommuner = Object.entries(real.kommuner as Record<string, { name: string; tax: Record<string, number> }>).filter(([code]) => code !== '9999')
  it('has every kommun, with a possible rate for every year', () => {
    expect(kommuner).toHaveLength(290)
    const years = Object.keys(kommuner[0][1].tax)
    for (const [code, { name, tax }] of kommuner) {
      expect(code).toMatch(/^\d{4}$/)
      expect(name).toMatch(/^[A-ZÅÄÖ][\p{L} -]+$/u)
      expect(Object.keys(tax)).toEqual(years)
      for (const rate of Object.values(tax)) { expect(rate).toBeGreaterThan(25); expect(rate).toBeLessThan(40) }
    }
  })
  it('has the rates SCB gives', () => {
    // Read by hand in SCB's table 2026-12-28.
    expect(kommunTax('0180', 2026)).toMatchObject({ name: 'Stockholm', ratePct: 30.55 })
    expect(kommunTax('0180', 2027)).toMatchObject({ name: 'Stockholm', ratePct: 30.5 })
  })
})

describe('kommunTax', () => {
  it('gives the rate of the year, and the one next to it', () => {
    expect(kommunTax('9999', 2026)).toEqual({ code: '9999', name: 'Påhittad', ratePct: 31.5, year: 2026, missing: false, other: { year: 2027, ratePct: 31.72 } })
    expect(kommunTax('9999', 2027)).toEqual({ code: '9999', name: 'Påhittad', ratePct: 31.72, year: 2027, missing: false, other: { year: 2026, ratePct: 31.5 } })
  })
  it('uses the newest rate before a year that is not there, and says so', () => {
    expect(kommunTax('9999', 2029)).toMatchObject({ ratePct: 31.72, year: 2027, missing: true })
  })
  it.each([null, undefined, '', '0000', 'toString', '__proto__'])('knows no kommun %o', (code) => {
    expect(kommunTax(code, 2026)).toBeNull()
  })
  it('has nothing for a year before the first', () => { expect(kommunTax('9999', 2025)).toBeNull() })
})

describe('findKommuner', () => {
  const names = (written: string) => findKommuner(allKommuner(2026), written).map((kommun) => kommun.name)
  it('is in Swedish order, with Å, Ä and Ö last', () => {
    expect(names('').slice(0, 2)).toEqual(['Ale', 'Alingsås'])
    expect(names('').at(-1)).toBe('Övertorneå')
  })
  it('finds with and without the dots, and begins with those that begin so', () => {
    expect(names('täby')).toEqual(['Täby'])
    expect(names(' TABY ')).toEqual(['Täby'])
    expect(names('holm')).toContain('Stockholm')
    expect(names('up').slice(0, 4)).toEqual(['Upplands Väsby', 'Upplands-Bro', 'Uppsala', 'Uppvidinge'])
    expect(names('sala')[0]).toBe('Sala')
    expect(names('xyz')).toEqual([])
  })
})

describe('choiceFor', () => {
  it('looks the rate up for the year, whatever was saved', () => {
    expect(choiceFor(2027, { kommun: '9999', municipalTaxPct: 31.5 })).toEqual({ kommun: '9999', municipalTaxPct: 31.72 })
  })
  it('leaves a written rate alone', () => {
    expect(choiceFor(2027, { municipalTaxPct: 31.5 })).toStrictEqual({ municipalTaxPct: 31.5 })
  })
  it.each(['0000', 180, {}, null])('lets go of a kommun it does not know, %o, and keeps the rate', (kommun) => {
    expect(choiceFor(2027, { kommun, municipalTaxPct: 33.1 })).toStrictEqual({ municipalTaxPct: 33.1 })
  })
})
