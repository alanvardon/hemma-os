import { describe, expect, it, vi } from 'vitest'
import real from './municipal-fees.json'
import { burialFee, churchFee, churchInKommun, feeRates, savedChurch, writtenChurch } from './municipal-fees'
import tax from './municipal-tax.json'

vi.mock('./municipal-fees.json', async (load) => {
  const { default: file } = await load<{ default: { kommuner: Record<string, unknown> } }>()
  // Fictional ones, for the rules. The others are the real ones.
  return { default: { ...file, kommuner: { ...file.kommuner,
    '9998': { burial: { 2026: 0.3, 2027: 0.31 }, church: { 2026: 1.1, 2027: 1.2 } },
    '9999': { burial: { 2026: 0.3, 2027: 0.31 }, church: { 2026: { 'Östra församling': 0.8, 'Åsby församling': 0.9, 'Dals församling': 1 }, 2027: { 'Östra församling': 0.85, 'Dal-Åsby församling': 1.05 } } },
  } } }
})

type File = Record<string, { burial: Record<string, number>; church: Record<string, number | Record<string, number>> }>
const kommuner = Object.entries(real.kommuner as unknown as File).filter(([code]) => !code.startsWith('999'))

describe('the file', () => {
  it('has possible fees for every kommun and year', () => {
    expect(kommuner.map(([code]) => code).sort()).toEqual(Object.keys(tax.kommuner).sort())
    for (const [code, { burial, church }] of kommuner) {
      expect(Object.keys(burial), code).toEqual(Object.keys(real.burial))
      expect(Object.keys(church), code).toEqual(Object.keys(real.burial))
      for (const pct of Object.values(burial)) { expect(pct).toBeGreaterThan(0.05); expect(pct).toBeLessThan(0.4) }
      for (const one of Object.values(church)) {
        const rates = typeof one === 'number' ? [one] : Object.values(one)
        // Parishes are only listed where they differ.
        if (typeof one !== 'number') expect(new Set(rates).size, code).toBeGreaterThan(1)
        for (const pct of rates) { expect(pct).toBeGreaterThan(0.5); expect(pct).toBeLessThan(2.5) }
      }
    }
  })
  it('has the rates Skatteverket gives', () => {
    // Read by hand in the two files 2026-12-31.
    expect([burialFee('0180', 2026).pct, burialFee('0180', 2027).pct]).toEqual([0.07, 0.08])
    expect([burialFee('0114', 2026).pct, burialFee('0114', 2027).pct]).toEqual([0.292, 0.293])
    expect(burialFee('0687', 2027).pct).toBe(0.285) // Tranås
    expect(churchFee({ kommun: '0114', church: {} }, 2027)?.pct).toBe(0.89)
    expect(churchFee({ kommun: '0180', church: { parish: 'Bromma församling' } }, 2027)?.pct).toBe(0.77)
  })
})

describe('burialFee', () => {
  it('is what nearly everyone pays without a kommun, or with an unknown one', () => {
    for (const kommun of [undefined, '', '0000', '__proto__']) expect(burialFee(kommun, 2027)).toEqual({ pct: 0.293, year: 2027, missing: false })
  })
  it('uses the newest before a year that is not there, and says so', () => {
    expect(burialFee('9999', 2029)).toEqual({ pct: 0.31, year: 2027, missing: true })
  })
})

describe('churchFee', () => {
  it('is nothing for those who are not members', () => {
    expect(churchFee({ kommun: '9998' }, 2027)).toBeNull()
    expect(feeRates({ kommun: '9998' }, 2027)).toEqual({ burialPct: 0.31, churchPct: 0 })
  })
  it('needs no parish where all have the same', () => {
    expect(churchFee({ kommun: '9998', church: {} }, 2027)).toMatchObject({ pct: 1.2, parishes: [] })
    expect(feeRates({ kommun: '9998', church: {} }, 2026)).toEqual({ burialPct: 0.3, churchPct: 1.1 })
  })
  it('follows the parish from year to year, in Swedish order', () => {
    const choice = { kommun: '9999', church: { parish: 'Östra församling' } }
    expect(churchFee(choice, 2026)).toMatchObject({ pct: 0.8, gone: false })
    expect(churchFee(choice, 2027)).toMatchObject({ pct: 0.85, gone: false })
    expect(churchFee(choice, 2026)?.parishes.map((one) => one.name)).toEqual(['Dals församling', 'Åsby församling', 'Östra församling'])
  })
  it('does not guess: not before a parish is chosen, and not when it has been merged', () => {
    expect(churchFee({ kommun: '9999', church: {} }, 2027)).toMatchObject({ pct: null, gone: false })
    expect(churchFee({ kommun: '9999', church: { parish: 'Dals församling' } }, 2027)).toMatchObject({ pct: null, gone: true })
    expect(feeRates({ kommun: '9999', church: { parish: 'Dals församling' } }, 2027).churchPct).toBe(0)
  })
  it('is the written one without a kommun', () => {
    expect(churchFee({ church: { pct: 0.95 } }, 2027)).toMatchObject({ pct: 0.95, year: null })
    expect(churchFee({ church: {} }, 2027)).toMatchObject({ pct: null, parishes: [] })
  })
  it('says when the year is not there', () => {
    expect(churchFee({ kommun: '9998', church: {} }, 2030)).toMatchObject({ pct: 1.2, year: 2027, missing: true })
  })
})

describe('when the kommun changes', () => {
  it('the parish is chosen again, and only by members', () => {
    expect(churchInKommun({ parish: 'Östra församling' })).toEqual({ church: {} })
    expect(churchInKommun(undefined)).toEqual({})
  })
  it('a written tax keeps the rate there was', () => {
    expect(writtenChurch({ kommun: '9999', church: { parish: 'Östra församling' } }, 2027)).toEqual({ church: { pct: 0.85 } })
    expect(writtenChurch({ kommun: '9999', church: {} }, 2027)).toEqual({ church: {} })
    expect(writtenChurch({ kommun: '9999' }, 2027)).toEqual({})
  })
})

describe('savedChurch', () => {
  it.each([undefined, null, true, 'Bromma', 1, []])('is not there for %o', (saved) => { expect(savedChurch(saved)).toEqual({}) })
  it('keeps the choice, without what can not be right', () => {
    expect(savedChurch({})).toEqual({ church: {} })
    expect(savedChurch({ parish: 'Bromma församling', extra: 1 })).toEqual({ church: { parish: 'Bromma församling' } })
    expect(savedChurch({ parish: 7, pct: Number.NaN })).toEqual({ church: {} })
    expect(savedChurch({ pct: 0.9 })).toEqual({ church: { pct: 0.9 } })
    expect(savedChurch({ pct: -1 })).toEqual({ church: {} })
  })
})
