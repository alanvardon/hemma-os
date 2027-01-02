// How each bank works out a mortgage charge. The rules are written down here,
// never worked out from the household's payments: a bank gets an entry only
// after its rules have been investigated, and the source is written beside
// them. To add a bank:
//   1. read its website and terms (allmänna villkor, villkorsbekräftelse) for
//      due dates, banking days and how interest days are counted;
//   2. replay real charges against the rules to check them;
//   3. add the bank to mortgage_bank_catalog, and its rules here under that id.
// A bank without an entry uses DEFAULT_BANK_RULES, shown as an estimate.

/**
 * days:    balance × rate × calendar days / year_basis
 * monthly: balance × rate / 12, the same for every month
 * 30/360:  balance × rate × days / 360, where a whole month is 30 days
 */
export type ChargeBasis = 'days' | 'monthly' | '30/360'
export type Billing = 'month-end' | 'fixed'

export interface BankRules {
  /** The year `days` divides by. 30/360 always uses 360, and monthly uses none. */
  year_basis: 360 | 365
  billing: Billing
  charge_basis: ChargeBasis
  /** Move a due date that is not a banking day (see `bankingDueDate`). */
  banking_days: boolean
}

export const DEFAULT_BANK_RULES: BankRules = {
  year_basis: 365, billing: 'fixed', charge_basis: 'days', banking_days: false,
}

/** Keyed by mortgage_bank_catalog.id. */
const BANK_RULES: Readonly<Record<string, BankRules>> = {
  // Danske Bank, Sverige filial. Checked 2027-01-02.
  // - Interest: balance × rate / 360 × interest days, and due on the last day of
  //   the month. The page lists the interest days of each month of 2026, and
  //   bank-rules.test.ts checks that 30/360 gives all twelve.
  //   https://danskebank.se/privat/produkter/bolan/relaterat/rantekostnaden-pa-ditt-bolan
  // - Due dates: Allmänna villkor Skuldebrev K – Danske Bolån (November 2019),
  //   section 12 (next banking day; December: last banking day of the month)
  //   and section 31 (what a banking day is).
  //   https://danskebank.se/-/media/files/se/pdf/privat/priser-och-villkor/allmanna-villkor-skuldebrev-danske-bolan-konsument.pdf
  'catalog-danske': { year_basis: 360, billing: 'month-end', charge_basis: '30/360', banking_days: true },
}

export function rulesForBank(catalogId: string | null | undefined): BankRules | null {
  return catalogId && Object.hasOwn(BANK_RULES, catalogId) ? BANK_RULES[catalogId] : null
}

// ── Day count ──────────────────────────────────────────────────────────────

/**
 * 30/360 with the day numbers as they are: the 31st is not cut to the 30th.
 * 30 Apr → 1 Jun is 31 days and 2 Feb → 2 Mar is 30.
 */
export function days30360(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = to.split('-').map(Number)
  return 360 * (y2 - y1) + 30 * (m2 - m1) + (d2 - d1)
}

// ── Swedish banking days ───────────────────────────────────────────────────

const iso = (date: Date) => date.toISOString().slice(0, 10)
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d))

/** Gregorian Easter Sunday (Meeus/Jones/Butcher). */
function easterSunday(y: number): Date {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100
  const d = Math.floor(b / 4), e = b % 4
  const g = Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114
  return utc(y, Math.floor(n / 31), (n % 31) + 1)
}

/** Public holidays and eves that can fall on a weekday and close the banks. */
const FIXED_CLOSED = new Set(['01-01', '01-06', '05-01', '06-06', '12-24', '12-25', '12-26', '12-31'])

export function isBankingDay(date: string): boolean {
  const [y, m, d] = date.split('-').map(Number)
  const day = utc(y, m, d)
  const weekday = day.getUTCDay()
  if (weekday === 0 || weekday === 6 || FIXED_CLOSED.has(date.slice(5))) return false
  // Midsummer Eve: the Friday in 19–25 June.
  if (m === 6 && weekday === 5 && d >= 19 && d <= 25) return false
  const fromEaster = Math.round((day.getTime() - easterSunday(y).getTime()) / 86_400_000)
  // Good Friday, Easter Monday, Ascension Day.
  return fromEaster !== -2 && fromEaster !== 1 && fromEaster !== 39
}

/** The due date the bank uses: the next banking day, or in December the month's last one. */
export function bankingDueDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const december = m === 12
  const day = december ? utc(y, 12, 31) : utc(y, m, d)
  while (!isBankingDay(iso(day))) day.setUTCDate(day.getUTCDate() + (december ? -1 : 1))
  return iso(day)
}
