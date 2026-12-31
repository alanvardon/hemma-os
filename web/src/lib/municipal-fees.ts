// municipal-fees.ts — the burial fee and the church fee, per income year. They are paid
// on the same taxable income as the kommun's tax, but are not part of it.
//
// The rates are DATA in municipal-fees.json. Source: Skatteverket, "Skattesatser
// kommuner", every kommun and parish. Read 2026-12-31.
//   2026: https://www.skatteverket.se/download/18.1522bf3f19aea8075ba428/1765291540367/skattesatser-kommuner-2026.txt
//   2027: https://www.skatteverket.se/download/18.57256371a2661eba5bf8/1797249657009/Kommunala%20skattesatser%202027.xlsx
// Skatteverket cuts names of parishes at 36 letters. Those have their whole name from an
// earlier year.
//
// Kept up to date by scripts/update-municipal-fees.mjs, every Monday
// (.github/workflows/yearly-figures.yml), from Skatteverket's open data. Until a year is
// there the newest known rates are used, and the tools say so.
//
// Pure: the caller says which year it wants.
import data from './municipal-fees.json'
import type { FeeRates } from './swedish-tax'

/** One rate when every parish in the kommun has the same, else one for each parish. */
type Church = number | Record<string, number>
interface Fees { burial: Record<string, number>; church: Record<string, Church> }
const KOMMUNER = data.kommuner as unknown as Record<string, Fees>
/** The burial fee that is the same everywhere, but for Stockholm and Tranås. */
const EVERYWHERE: Record<string, number> = data.burial

/** Saved only by those who pay the church fee: being there means that it is counted. The
 *  rate is looked up by the parish, or written when the kommun's tax is. */
export interface ChurchChoice { parish?: string; pct?: number }
/** What is saved that decides the fees. */
export interface FeeChoice { kommun?: string; church?: ChurchChoice }

interface ForYear<T> { value: T; year: number; missing: boolean }
function forYear<T>(rates: Record<string, T>, year: number): ForYear<T> | null {
  const used = Object.keys(rates).map(Number).filter((one) => one <= year).sort((a, b) => a - b).at(-1)
  return used === undefined ? null : { value: rates[used], year: used, missing: used !== year }
}
const feesOf = (kommun: string | undefined): Fees | null => (kommun !== undefined && Object.hasOwn(KOMMUNER, kommun) ? KOMMUNER[kommun] : null)

export interface BurialFee { pct: number; year: number; missing: boolean }
/** The kommun's, or without one the fee that nearly everyone pays. */
export function burialFee(kommun: string | undefined, year: number): BurialFee {
  const found = forYear(feesOf(kommun)?.burial ?? EVERYWHERE, year)
  if (!found) throw new Error(`No burial fee for ${year} or any year before it`)
  return { pct: found.value, year: found.year, missing: found.missing }
}

export interface Parish { name: string; pct: number }
export interface ChurchFee {
  /** Null when it is not known: a parish must be chosen, or a rate written. */
  pct: number | null
  /** What there is to choose from. Empty when the whole kommun has one rate, or without a kommun. */
  parishes: Parish[]
  /** The saved parish is not in the kommun this year: it has been merged or renamed. */
  gone: boolean
  /** Null for a rate that was written. */
  year: number | null
  missing: boolean
}

/** Null for those who don't pay it. Never guesses a rate. */
export function churchFee({ kommun, church }: FeeChoice, year: number): ChurchFee | null {
  if (!church) return null
  const fees = feesOf(kommun), found = fees && forYear(fees.church, year)
  if (!found) return { pct: church.pct ?? null, parishes: [], gone: false, year: null, missing: false }
  const { value, ...of } = found
  if (typeof value === 'number') return { pct: value, parishes: [], gone: false, ...of }
  const parishes = Object.entries(value).map(([name, pct]) => ({ name, pct })).sort((a, b) => a.name.localeCompare(b.name, 'sv'))
  const own = parishes.find((one) => one.name === church.parish)
  return { pct: own?.pct ?? null, parishes, gone: !!church.parish && !own, ...of }
}

/** The rates to calculate with. A church fee that is not known yet is left out, and the tools say so. */
export const feeRates = (choice: FeeChoice, year: number): FeeRates =>
  ({ burialPct: burialFee(choice.kommun, year).pct, churchPct: churchFee(choice, year)?.pct ?? 0 })

/** A parish belongs to its kommun, so with another kommun it is chosen again. */
export const churchInKommun = (church: ChurchChoice | undefined): { church?: ChurchChoice } => (church ? { church: {} } : {})
/** When the tax is written, so is the church fee, from the rate there was. */
export function writtenChurch(choice: FeeChoice, year: number): { church?: ChurchChoice } {
  const fee = churchFee(choice, year)
  return !fee ? {} : { church: fee.pct === null ? {} : { pct: fee.pct } }
}

/** What was saved, without anything that is not a parish or a rate. */
export function savedChurch(saved: unknown): { church?: ChurchChoice } {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
  const { parish, pct } = saved as Record<string, unknown>
  return { church: {
    ...(typeof parish === 'string' && parish && { parish }),
    ...(typeof pct === 'number' && pct >= 0 && pct <= 100 && { pct }),
  } }
}
