// sv-SE money / number formatters — ported verbatim from calc.js.
// Kept separate from calc.ts so the math layer returns numbers only.

/** Rounded SEK with a trailing " kr", sv-SE grouping. */
export function fmt(n: number): string {
  return Math.round(n).toLocaleString('sv-SE') + ' kr'
}

/** Rounded integer with space thousands separators, e.g. 5850000 → "5 850 000". */
export function formatWithSpaces(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

/** Rounded amount with space thousands separators + a suffix, e.g. "5 850 000 kr". */
export function money(n: number, suffix = ' kr'): string {
  return formatWithSpaces(n) + suffix
}

/** An exact sum in a currency: öre only when there are any. */
export function exactMoney(n: number, currency: string): string {
  const hasOre = Math.abs(n - Math.round(n)) > 0.005
  return n.toLocaleString('sv-SE', { minimumFractionDigits: hasOre ? 2 : 0, maximumFractionDigits: 2 }) + ' ' + (CURRENCY_SUFFIX[currency] || 'kr')
}

const NBSP = '\u00a0'
/** Whole kronor kept on one line, with a real minus sign. */
export const kr = (amount: number): string => money(amount).replace('-', '−').replace(/ /g, NBSP)
/** A percentage with no more decimals than it needs, e.g. 3.5 → "3,5 %". */
export const pct = (value: number, decimals = 1): string => String(Number(value.toFixed(decimals))).replace('.', ',').replace('-', '−') + NBSP + '%'

/** A fixed number of decimals with the Swedish comma, e.g. 3.5 → "3,50". */
export function withDecimals(n: number, decimals: number): string {
  return n.toFixed(decimals).replace('.', ',')
}

/** Parse a user-entered value: strip spaces, treat comma as decimal, NaN → 0. */
export function parseFormatted(str: string | number): number {
  return parseFloat(String(str).replace(/\s/g, '').replace(/,/g, '.')) || 0
}

/** Display suffix per supported currency code; unknown codes fall back to "kr". */
export const CURRENCY_SUFFIX: Record<string, string> = { SEK: 'kr', NOK: 'kr', DKK: 'kr', EUR: '€', USD: '$', GBP: '£' }
