import { parseAmount, inferSpendSign, flagDuplicates, suggestTreatment } from '../../lib/manadsavslut'
import type { Item, Person, Treatment, CsvResult, ColMapping, TreatmentHistory } from '../../lib/manadsavslut'
import { Money } from '../../components/AnimatedNumber'
import { CURRENCY_SUFFIX } from '../../lib/format'
import type { TabularResult } from '../../lib/tabular'
import type { Lang } from '../../lib/i18n/lang'

// ── Formatters (faithful to manadsavslut.js) ─────────────────────────────────

export const currencyState = { current: 'SEK' }
export function fmtMoney(n: number): string {
  const num = Number(n) || 0
  const hasOre = Math.abs(num - Math.round(num)) > 0.005
  const suffix = CURRENCY_SUFFIX[currencyState.current] || 'kr'
  return num.toLocaleString('sv-SE', { minimumFractionDigits: hasOre ? 2 : 0, maximumFractionDigits: 2 }) + ' ' + suffix
}
// Animated equivalent for the SUMMARY figures (balance headline, insight amount,
// category bar values) — these are heroes, so they round to whole kr (see
// formatHeroKr's contract in lib/format.ts). Data tables, the triage and the
// settlement transfer line keep exact öre via fmtMoney / Money maxDecimals={2}.
export function M(value: number) {
  return <Money value={value} currencySuffix={CURRENCY_SUFFIX[currencyState.current] || 'kr'} />
}
export const clean = (v: unknown) => String(v == null ? '' : v).trim()
export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
export function defaultPeriodLabel(lang: Lang = 'sv'): string {
  try { const s = new Date().toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1) } catch { return '' }
}

// ── Triage (import) ──────────────────────────────────────────────────────────

// `suggested` is the treatment this card owner last gave the same merchant
// (null = no history); the row starts on it and shows a "Förslag" tag while kept.
export interface TriageRow { classification: Treatment; kind: 'charge' | 'refund' | 'noamount'; charge: number; duplicate: boolean; suggested: Treatment | null }
type DerivedRow = Omit<TriageRow, 'classification'>

/** Where a freshly derived row starts: duplicates are skipped, otherwise the
    suggestion from history, otherwise the page's default treatment. */
export function startingClass(d: DerivedRow, defaultClass: Treatment): Treatment {
  return d.duplicate ? 'exclude' : d.suggested ?? defaultClass
}

/** Re-derive a row after the card or columns changed. A row still on its old
    suggestion follows the new one (or the default); any other choice is kept. */
export function rebaseTriageRow(prev: TriageRow, next: DerivedRow, defaultClass: Treatment): TriageRow {
  const onOldSuggestion = prev.suggested !== null && prev.classification === prev.suggested
  const onDefault = prev.suggested === null && prev.classification === defaultClass
  const classification = !next.duplicate && (onOldSuggestion || onDefault) ? next.suggested ?? defaultClass : prev.classification
  return { ...prev, ...next, classification }
}
// `parsed` is the reader's TabularResult (plan 129) — structurally a CsvResult,
// so deriveTriage keeps its CsvResult parameter; the extra fields drive the
// file pill and the sheet picker.
export interface FileImportCfg { origin: 'file'; file: File; parsed: TabularResult; mapping: ColMapping; frontedBy: Person; triage: TriageRow[] }

// Plan 169: a transaction from the bank feed (a `bank_inbox` row). Unlike a
// statement file, each row carries its own person (the account's `fronted_by`).
export interface BankTriageRow { inboxId: string; accountId: string; date_purchased: string; description: string; charge: number; frontedBy: Person }
export interface BankImportCfg {
  origin: 'bank'; rows: BankTriageRow[]; triage: TriageRow[]
  /** Transactions the sync could not read (summed over accounts); shown in the summary. */
  skipped?: number
}
export type ImportCfg = FileImportCfg | BankImportCfg

/** Triage fields for bank rows: charge < 0 is a refund, and a row matching an
    existing item (e.g. the same statement also imported by CSV) is a duplicate. */
export function deriveBankTriage(rows: BankTriageRow[], existing: Item[], history?: TreatmentHistory): DerivedRow[] {
  const dups = flagDuplicates(existing, rows.map(r => ({ date_purchased: r.date_purchased, description: clean(r.description), enter_amount: r.charge, fronted_by: r.frontedBy })))
  return rows.map((r, i) => ({
    kind: (r.charge < 0 ? 'refund' : 'charge') as 'charge' | 'refund', charge: r.charge, duplicate: !!dups[i],
    suggested: history ? suggestTreatment(history, r.frontedBy, r.description) : null,
  }))
}

export function cellAt(row: string[], idx: number | null): string { return idx == null ? '' : (row[idx] == null ? '' : row[idx]) }

// Derive { kind, charge, duplicate } for each parsed row against the current
// mapping + chosen card. Classification is preserved by the caller.
export function deriveTriage(parsed: CsvResult, mapping: ColMapping, frontedBy: Person, existing: Item[], history?: TreatmentHistory): DerivedRow[] {
  const amounts = parsed.rows.map(r => mapping.enter_amount == null ? NaN : parseAmount(r[mapping.enter_amount]))
  const spendSign = inferSpendSign(amounts)
  const candidates = parsed.rows.map((r, i) => {
    const amt = amounts[i]
    const charge = isFinite(amt) ? round2(amt * spendSign) : NaN
    if (!isFinite(charge) || charge === 0) return { kind: 'noamount' as const, charge: 0, cand: null }
    return {
      kind: (charge < 0 ? 'refund' : 'charge') as 'charge' | 'refund',
      charge,
      cand: { date_purchased: clean(cellAt(r, mapping.date_purchased)), description: clean(cellAt(r, mapping.description)), enter_amount: charge, fronted_by: frontedBy },
    }
  })
  const dups = flagDuplicates(existing, candidates.map(c => c.cand))
  return candidates.map((c, i) => ({
    kind: c.kind, charge: c.charge, duplicate: !!dups[i],
    suggested: history && c.cand ? suggestTreatment(history, frontedBy, c.cand.description) : null,
  }))
}
