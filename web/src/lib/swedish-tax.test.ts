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
    [1000000, 17400, 0.3238, 52390.321919999995],
  ])('income %d, ga %d, rate %d -> %d', (income, ga, rate, expected) => {
    expect(jobbskatteavdrag(income, ga, rate, PBB_2026)).toBeCloseTo(expected, 4)
  })

  // Skatteverket, SKV 433 for 2026 and 2027, section 7.5.2: above 8.08 prisbasbelopp
  // the credit is (3.027 PBB − GA) × KI, whatever the salary. The reduction above
  // 13.54 prisbasbelopp (801 568 and 806 984 kr) was abolished from 2025.
  it.each([
    [2026, PBB_2026, 17_400, [478_400, 801_500, 801_600, 1_080_000, 5_000_000], 52_390.32192], // (179 198.40 − 17 400) × 0.3238
    [2027, PBB_2027, 17_500, [481_600, 677_800, 806_900, 807_000, 1_080_000, 5_000_000], 52_749.99896], // (180 409.20 − 17 500) × 0.3238
  ])('%d: does not fall at high incomes', (_year, pbb, ga, incomes, expected) => {
    for (const income of incomes) expect(jobbskatteavdrag(income, ga, 0.3238, pbb), String(income)).toBeCloseTo(expected, 5)
  })
})

describe('shared constants', () => {
  it('match the pre-extraction values', () => {
    expect(PBB_2026).toBe(59200)
    expect(SKIKTGRANS_2026).toBe(643000)
    expect(STATE_TAX_RATE).toBe(0.2)
  })
})
