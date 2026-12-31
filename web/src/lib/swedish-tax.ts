// Shared Swedish personal-tax math, used by both Konsultkalkyl (contractor
// take-home) and Löneväxling (pension-sacrifice take-home). Both files
// independently encoded the same grundavdrag/jobbskatteavdrag tables before this
// extraction — see swedish-tax.test.ts for the characterization test pinning the
// pre-extraction outputs.
//
// The amounts that change every year (prisbasbelopp, skiktgräns) are arguments;
// they come from yearly-figures.ts. The steps below are the law's and are the
// same for income years 2026 and 2027: checked 2026-12-25 against Skatteverket's
// tax tables 32 and 34 for both years (plan 207).

/** State income tax on taxable income above the skiktgräns. Set by law, not indexed. */
export const STATE_TAX_RATE = 0.2

/**
 * The basic deduction and the tax credit below are for someone who had not turned this
 * age when the income year began; both are larger from then on. It follows the
 * pension age: Skatteverket, "Belopp och procent", short version for 2026 (66) and
 * 2027 (67), under "Brytpunkt". Checked 2026-12-28.
 */
export const higherDeductionAge = (year: number): number => (year < 2027 ? 66 : 67)

/** Grundavdrag (basic deduction) for a given yearly income. */
export function grundavdrag(income: number, pbb: number): number {
  const ff = Math.max(0, income)
  let g: number
  if (ff <= 0.99 * pbb) g = 0.423 * pbb
  else if (ff <= 2.72 * pbb) g = 0.423 * pbb + 0.2 * (ff - 0.99 * pbb)
  else if (ff <= 3.11 * pbb) g = 0.77 * pbb
  else if (ff <= 7.88 * pbb) g = 0.77 * pbb - 0.1 * (ff - 3.11 * pbb)
  else g = 0.293 * pbb
  return Math.ceil(g / 100) * 100
}

/**
 * Jobbskatteavdrag (earned income tax credit). Flat above 8.08 prisbasbelopp: the
 * reduction at high incomes was abolished from income year 2025. Skatteverket,
 * SKV 433 "Teknisk beskrivning", section 7.5.2, for 2026 and 2027. Checked 2026-12-31.
 */
export function jobbskatteavdrag(
  arbetsinkomst: number,
  ga: number,
  kommunalRate: number,
  pbb: number,
): number {
  const ai = Math.max(0, arbetsinkomst)
  const PLATEAU = 3.027
  let base: number
  if (ai <= 0.91 * pbb) {
    base = ai
  } else if (ai <= 3.24 * pbb) {
    base = 0.91 * pbb + 0.3874 * (ai - 0.91 * pbb)
  } else if (ai <= 8.08 * pbb) {
    const b2end = 0.91 * pbb + 0.3874 * (3.24 - 0.91) * pbb
    const slope = (PLATEAU * pbb - b2end) / ((8.08 - 3.24) * pbb)
    base = b2end + slope * (ai - 3.24 * pbb)
  } else {
    base = PLATEAU * pbb
  }
  return Math.max(0, (base - ga) * kommunalRate)
}
