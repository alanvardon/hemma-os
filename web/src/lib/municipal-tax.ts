// municipal-tax.ts — what a kommun and its region take in tax, per income year.
//
// The rates are DATA in municipal-tax.json. Source: SCB (Statistics Sweden), table
// "Kommunala skattesatser", the column for kommun and region together. Read
// 2026-12-28, with 2027 published 2026-12-14.
//   https://www.statistikdatabasen.scb.se/pxweb/sv/ssd/START__OE__OE0101/Kommunalskatter2000/
// Skatteverket's open data gives the same rate for all 290 in both years.
//   https://skatteverket.entryscape.net/rowstore/dataset/c67b320b-ffee-4876-b073-dd9236cd2a99
// Not included: the burial fee and the church fee, which are in municipal-fees.ts.
//
// Pure: the caller says which year it wants. In a file of its own, and not in
// yearly-figures.json, so that only the tools that use it download it.
import data from './municipal-tax.json'

interface Kommun { code: string; name: string }
export interface KommunTax extends Kommun {
  ratePct: number
  /** The year of the rate: an earlier one than asked for when `missing`. */
  year: number
  missing: boolean
  /** The rate of the year after, when it is known, or else of the year before. */
  other: { year: number; ratePct: number } | null
}

const TABLE: Record<string, { name: string; tax: Record<string, number> }> = data.kommuner

export const isKommun = (code: unknown): code is string => typeof code === 'string' && Object.hasOwn(TABLE, code)

/** The rate of `year`, else of the newest known year before it, flagged as missing. */
export function kommunTax(code: string | null | undefined, year: number): KommunTax | null {
  if (!isKommun(code)) return null
  const { name, tax } = TABLE[code]
  const years = Object.keys(tax).map(Number).sort((a, b) => a - b)
  const used = years.findLast((one) => one <= year)
  if (used === undefined) return null
  const at = years.indexOf(used), other = years[at + 1] ?? years[at - 1]
  return { code, name, ratePct: tax[used], year: used, missing: used !== year, other: other ? { year: other, ratePct: tax[other] } : null }
}

/** Every kommun with its rate that year, by name. */
export function allKommuner(year: number): KommunTax[] {
  return Object.keys(TABLE).flatMap((code) => kommunTax(code, year) ?? []).sort((a, b) => a.name.localeCompare(b.name, 'sv'))
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '')
/** By what is written, those that begin with it first. "taby" finds Täby, but "tåby" doesn't. */
export function findKommuner<K extends Kommun>(kommuner: K[], written: string): K[] {
  const wanted = written.trim().toLowerCase()
  if (!wanted) return kommuner
  const place = ({ name }: Kommun) => {
    const lower = name.toLowerCase(), found = [lower.indexOf(wanted), plain(lower).indexOf(wanted)].filter((at) => at >= 0)
    return found.length ? Math.min(...found) : -1
  }
  const begins = kommuner.filter((kommun) => place(kommun) === 0)
  return [...begins, ...kommuner.filter((kommun) => place(kommun) > 0)]
}

/** The tax a tool saves. With a `kommun` the rate is looked up every year; without one it was written. */
export interface TaxChoice { municipalTaxPct: number; kommun?: string }

/** `kommun` is there, and empty, so that it replaces one chosen before. `tidyKommun` removes it. */
export const ownRate = (municipalTaxPct: number): TaxChoice => ({ municipalTaxPct, kommun: undefined })
export const kommunRate = ({ code, ratePct }: KommunTax): TaxChoice => ({ municipalTaxPct: ratePct, kommun: code })

/** Without an empty `kommun` or `church`, which can't be saved: then the values look as they did before there was one. */
export function tidyKommun<T extends { kommun?: string; church?: object }>(values: T): T {
  const tidy = { ...values }
  if (tidy.kommun === undefined) delete tidy.kommun
  if (tidy.church === undefined) delete tidy.church
  return tidy
}

/** The saved choice with the rate of `year`. An unknown kommun is let go, and the saved rate stays. */
export function choiceFor(year: number, saved: { municipalTaxPct: number; kommun?: unknown }): TaxChoice {
  const tax = isKommun(saved.kommun) ? kommunTax(saved.kommun, year) : null
  return tax ? kommunRate(tax) : { municipalTaxPct: saved.municipalTaxPct }
}
