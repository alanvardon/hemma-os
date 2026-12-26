import { describe, it, expect, vi } from 'vitest'
import { grundavdrag, jobbskatteavdrag, STATE_TAX_RATE } from './swedish-tax'
import { swedishFigures } from './yearly-figures'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('./yearly-figures.json', () => import('./__fixtures__/yearly-figures/committed-2026-12-25.json'))

const { prisbasbelopp: PBB_2026, skiktgrans: SKIKTGRANS_2026 } = swedishFigures(2026).figures
const { prisbasbelopp: PBB_2027 } = swedishFigures(2027).figures

// Values captured from konsult.ts's grundavdragFn/jobbskatteavdragFn and
// lonevaxling.ts's grundavdrag/jobbskatteavdrag BEFORE they were consolidated
// into this shared module — a regression here means the extraction changed
// behavior for either Konsultkalkyl or Löneväxling.
describe('grundavdrag', () => {
  it.each([
    [0, 25100],
    [50000, 25100],
    [150000, 43400],
    [300000, 34000],
    [500000, 17400],
    [643000, 17400],
    [1000000, 17400],
  ])('income %d -> %d', (income, expected) => {
    expect(grundavdrag(income, PBB_2026)).toBeCloseTo(expected, 5)
  })

  // By hand with the 2027 prisbasbelopp, 59 600, rounded up to the next 100 kr.
  it.each([
    [0, 25300], // 0.423 × 59 600 = 25 210.80
    [150000, 43500], // 25 210.80 + 0.2 × (150 000 − 0.99 × 59 600) = 43 410
    [300000, 34500], // 0.77 × 59 600 − 0.1 × (300 000 − 3.11 × 59 600) = 34 427.60
    [677800, 17500], // above 7.88 × 59 600 = 469 648: 0.293 × 59 600 = 17 462.80
  ])('2027: income %d -> %d', (income, expected) => {
    expect(grundavdrag(income, PBB_2027)).toBe(expected)
  })
})

describe('jobbskatteavdrag', () => {
  it.each([
    [0, 25100, 0.3238, 0],
    [300000, 34000, 0.3238, 32526.948181228432],
    [643000, 17400, 0.3238, 52390.321919999995],
    [1000000, 17400, 0.3238, 50462.753472],
  ])('income %d, ga %d, rate %d -> %d', (income, ga, rate, expected) => {
    expect(jobbskatteavdrag(income, ga, rate, PBB_2026)).toBeCloseTo(expected, 4)
  })

  it('2027: the flat part between 8.08 and 13.54 prisbasbelopp', () => {
    // 3.027 × 59 600 = 180 409.20; (180 409.20 − 17 500) × 0.3238 = 52 749.99896
    expect(jobbskatteavdrag(677_800, 17_500, 0.3238, PBB_2027)).toBeCloseTo(52_749.99896, 5)
  })
})

describe('shared constants', () => {
  it('match the pre-extraction values', () => {
    expect(PBB_2026).toBe(59200)
    expect(SKIKTGRANS_2026).toBe(643000)
    expect(STATE_TAX_RATE).toBe(0.2)
  })
})
