// yearly-figures.ts — the official amounts that change every year (plan 207).
//
// The numbers are DATA in yearly-figures.json. This reader is pure: the caller
// says which year or date it wants, and nothing here reads the clock.
//
// ── Sources, all read 2026-12-25 ──
//
// SWEDEN, per income year. The key in the JSON is the year the amounts apply to.
//   Prisbasbelopp, inkomstbasbelopp, skiktgräns (state income tax starts above
//   this taxable income) and the fastighetsavgift cap for småhus: Skatteverket,
//   "Belopp och procent", short version for that year.
//   https://www.skatteverket.se/privat/skatter/beloppochprocent/2027
//   The 2027 amounts are also set in förordning (2026:1779) prisbasbelopp,
//   (2026:1870) inkomstbasbelopp and (2026:1919) skiktgräns (riksdagen.se).
//   Grundbelopp (3:12 dividend allowance) = 4 × the inkomstbasbelopp of the year
//   before: Skatteverket, amounts for form K10.
//   https://www.skatteverket.se/foretag/drivaforetag/foretagsformer/famansforetag/beloppochprocentsatser.4.34f3b0b713e2cf5455b7288.html
//
// UK PLAN 1, per period. `from` and `to` are both included.
//   Interest rate: GOV.UK "Student loans interest rates and repayment threshold
//   announcement". It can also change in the middle of a period.
//   https://www.gov.uk/government/news/student-loans-interest-rates-and-repayment-threshold-announcement--7
//   Threshold and fixed monthly instalment for a borrower living in Sweden:
//   GOV.UK "Overseas earnings thresholds for Plan 1 student loans".
//   https://www.gov.uk/government/publications/overseas-earnings-thresholds-for-plan-1-student-loans
//
// The tax of every kommun is in municipal-tax.ts.
import data from './yearly-figures.json'

export interface SwedishFigures {
  prisbasbelopp: number
  inkomstbasbelopp: number
  skiktgrans: number
  fastighetsavgiftCap: number
  grundbelopp: number
}

export interface ForYear<T> {
  figures: T
  /** The year the figures belong to: an earlier one than asked for when `missing`. */
  year: number
  /** The asked-for year is not in the file. */
  missing: boolean
}

export interface UkPlan1Figures {
  ratePct: number
  thresholdGbp: number
  /** Charged only when the borrower gives no income details. */
  fixedMonthlyGbp: number
  /** The rate or the threshold is from a period that ended before the asked-for date. */
  missing: boolean
}

const SWEDEN: Record<string, SwedishFigures> = data.sweden

/** The asked-for year, else the newest known one BEFORE it, flagged as missing. */
export function swedishFigures(year: number): ForYear<SwedishFigures> {
  const known = Object.keys(SWEDEN).map(Number).filter((y) => y <= year)
  if (!known.length) throw new Error(`No Swedish figures for ${year} or any year before it`)
  const used = Math.max(...known)
  return { figures: SWEDEN[used], year: used, missing: used !== year }
}

function periodAt<T extends { from: string; to: string }>(periods: T[], date: string): { period: T; missing: boolean } {
  const started = periods.filter((p) => p.from <= date)
  if (!started.length) throw new Error(`No UK Plan 1 figures for ${date} or any date before it`)
  const period = started.reduce((latest, p) => (p.from > latest.from ? p : latest))
  return { period, missing: date > period.to }
}

/** The period covering `date` (YYYY-MM-DD), else the latest that started before it, flagged as missing. */
export function ukPlan1(date: string): UkPlan1Figures {
  const rate = periodAt(data.ukPlan1Rate, date)
  const sweden = periodAt(data.ukPlan1Sweden, date)
  return {
    ratePct: rate.period.pct,
    thresholdGbp: sweden.period.thresholdGbp,
    fixedMonthlyGbp: sweden.period.fixedMonthlyGbp,
    missing: rate.missing || sweden.missing,
  }
}

/**
 * Saved keys whose value equals an EARLIER year's official figure. By value, like
 * `outdatedRules` in calc.ts: a number the user chose matches none and is left alone.
 */
export function outdatedFigures<K extends string>(
  saved: Record<K, number>,
  official: Record<K, { current: number; earlier: number[] }>,
): K[] {
  return (Object.keys(official) as K[]).filter(
    (key) => saved[key] !== official[key].current && official[key].earlier.includes(saved[key]),
  )
}

/** The figure in use for `year`, and the ones of the years before it, newest first. */
export function swedishHistory(key: keyof SwedishFigures, year: number) {
  const current = swedishFigures(year)
  const earlier = Object.keys(SWEDEN).map(Number)
    .filter((y) => y < current.year)
    .sort((a, b) => b - a)
    .map((y) => ({ value: SWEDEN[y][key], year: y }))
  return { current: { value: current.figures[key], year: current.year }, earlier }
}

/** The UK Plan 1 figure in use on `date`, and the ones of the periods before it, newest first. */
export function ukPlan1History(key: 'ratePct' | 'thresholdGbp', date: string) {
  const periods = key === 'ratePct'
    ? data.ukPlan1Rate.map((p) => ({ value: p.pct, from: p.from, to: p.to }))
    : data.ukPlan1Sweden.map((p) => ({ value: p.thresholdGbp, from: p.from, to: p.to }))
  const current = periodAt(periods, date).period
  const earlier = periods.filter((p) => p.from < current.from).sort((a, b) => b.from.localeCompare(a.from))
  return { current, earlier }
}
