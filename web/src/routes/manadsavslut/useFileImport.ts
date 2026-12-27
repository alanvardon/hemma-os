import { useMemo, useRef, useState } from 'react'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { stockholmTodayISO } from '../../lib/date'
import { importSource } from '../../lib/import-source'
import {
  autoMapColumns, classifyToItemFields, defaultTriageMonth, makeItem, monthKey, parseCsv, triageMonthKeys,
  type ColMapping, type Item, type Person, type Treatment, type TreatmentHistory,
} from '../../lib/manadsavslut'
import * as Store from '../../lib/manadsavslut-store'
import { normalizeMonthEndItemDate } from '../../lib/persistence-schema'
import { readTabular, type TabularResult } from '../../lib/tabular'
import { m, NO_DESCRIPTION, readErrorText } from './messages'
import { cellAt, clean, deriveTriage, rebaseTriageRow, startingClass, type FileImportCfg } from './shared'
import type { MonthEnd } from './useMonthEnd'

export function canonicalImportDate(row: string[], mapping: ColMapping): string | null {
  const parsed = normalizeMonthEndItemDate(clean(cellAt(row, mapping.date_purchased)))
  return parsed.ok ? parsed.value : null
}

// How well a candidate row reads as a statement header (plan 129): the number
// of columns autoMapColumns recognises. Three mappable columns, so the reader's
// threshold of 2 means at least "date + amount" — the minimum that makes an
// import meaningful. Only the xlsx branch uses it; CSV's header stays row 0.
function scoreHeaderRow(headers: string[]): number {
  const map = autoMapColumns(headers)
  return [map.date_purchased, map.description, map.enter_amount].filter((v) => v != null).length
}

/** A statement file on its way in: read, reviewed row by row, and saved in one go. */
export function useFileImport({ monthEnd, history, onAdded }: { monthEnd: MonthEnd; history: TreatmentHistory; onAdded: () => void }) {
  const { lang } = useLang()
  const t = useMessages(m)
  const { items, settings, showToast } = monthEnd
  /** The import is on the page: with a file, or waiting for one. */
  const [open, setOpen] = useState(false)
  const [cfg, setCfg] = useState<FileImportCfg | null>(null)
  const [chosenClass, setChosenClass] = useState<Treatment | null>(null)
  const defaultClass: Treatment = chosenClass ?? (settings.default_split ? 'split' : 'full')
  // null = the owner has not chosen: follow the default (previous month, else all).
  const [monthChoice, setMonthChoice] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Bumped per read, so a slow earlier read (e.g. a sheet switch) can never
  // overwrite a later one or reopen an import the owner already cancelled.
  const readSeq = useRef(0)

  // `sheet` re-reads a multi-sheet workbook on the chosen sheet; CSV goes
  // through readTabular's CSV branch, which is exactly parseCsv(await file.text()).
  async function read(file: File, sheet?: string): Promise<void> {
    const seq = ++readSeq.current
    setOpen(true)
    let parsed: TabularResult
    try {
      parsed = await readTabular(file, { parseCsvText: (text) => parseCsv(text), scoreHeaderRow, sheet })
    } catch (error) {
      if (seq !== readSeq.current) return
      // No half-open config: a failed read closes any import in progress and
      // clears the picker so the same file can be chosen again.
      forget()
      showToast(readErrorText(error, lang, t))
      return
    }
    if (seq !== readSeq.current) return
    if (!parsed.headers.length || !parsed.rows.length) { showToast(t.imp.noRows); return }
    const mapping = autoMapColumns(parsed.headers)
    // Switching sheet keeps the card the owner already picked.
    const frontedBy: Person = sheet !== undefined && cfg ? cfg.frontedBy : 'a'
    const triage = deriveTriage(parsed, mapping, frontedBy, items, history).map((row) => ({ ...row, classification: startingClass(row, defaultClass) }))
    setCfg({ file, parsed, mapping, frontedBy, triage })
  }
  function reDerive(next: { mapping?: ColMapping; frontedBy?: Person }): void {
    setCfg((now) => {
      if (!now) return now
      const mapping = next.mapping ?? now.mapping
      const frontedBy = next.frontedBy ?? now.frontedBy
      const derived = deriveTriage(now.parsed, mapping, frontedBy, items, history)
      return { ...now, mapping, frontedBy, triage: now.triage.map((row, i) => rebaseTriageRow(row, derived[i], defaultClass)) }
    })
  }
  /** Back to choosing a file. */
  function forget(): void {
    readSeq.current++
    setCfg(null); setMonthChoice(null)
    if (inputRef.current) inputRef.current.value = ''
  }
  function close(): void { forget(); setOpen(false) }

  // Month filter: the date each row is shown under ('' = no valid date).
  const rowDates = useMemo(() => (cfg ? cfg.parsed.rows.map((row) => canonicalImportDate(row, cfg.mapping) ?? '') : []), [cfg])
  const months = useMemo(() => triageMonthKeys(rowDates), [rowDates])
  const month = monthChoice !== null && (monthChoice === 'all' || months.includes(monthChoice)) ? monthChoice : defaultTriageMonth(months, stockholmTodayISO())
  // Rows with an invalid date only show under "Alla månader".
  const rowVisible = (i: number) => month === 'all' || monthKey(rowDates[i]) === month

  function setAll(how: Treatment): void {
    setChosenClass(how)
    setCfg((now) => now && { ...now, triage: now.triage.map((row, i) => (rowVisible(i) ? { ...row, classification: how } : row)) })
  }
  const setRow = (index: number, how: Treatment) => setCfg((now) => now && { ...now, triage: now.triage.map((row, i) => (i === index ? { ...row, classification: how } : row)) })

  const drafts: Omit<Item, 'id' | 'created_at'>[] = []
  if (cfg && cfg.mapping.enter_amount != null) cfg.parsed.rows.forEach((row, i) => {
    // Rows hidden by the month filter are not imported.
    const triage = cfg.triage[i]
    if (!rowVisible(i) || (triage.kind !== 'charge' && triage.kind !== 'refund')) return
    const fields = classifyToItemFields(triage.classification, cfg.frontedBy)
    if (!fields || rowDates[i] === '') return
    drafts.push(makeItem({
      date_purchased: rowDates[i], description: clean(cellAt(row, cfg.mapping.description)) || NO_DESCRIPTION,
      enter_amount: triage.charge, split: fields.split, pending: fields.pending, fronted_by: cfg.frontedBy, owed_by: fields.owed_by, source: importSource(cfg.file.name, cfg.parsed),
    }))
  })

  const [saving, setSaving] = useState(false)
  // The rows can be queued on this device all the same: then the review closes,
  // because adding them once more would save them twice.
  async function save(): Promise<void> {
    if (saving || !drafts.length) return
    setSaving(true)
    const kept = await monthEnd.write(() => Store.addItems(drafts), { message: t.imp.added(drafts.length), isNew: true })
    setSaving(false)
    if (kept) { close(); onAdded() }
  }

  return {
    open, cfg, months, month, setMonth: setMonthChoice, rowDates, rowVisible, defaultClass, inputRef, count: drafts.length, saving,
    start: () => setOpen(true), read, reDerive, setAll, setRow, forget, close, save,
  }
}
export type FileImport = ReturnType<typeof useFileImport>
