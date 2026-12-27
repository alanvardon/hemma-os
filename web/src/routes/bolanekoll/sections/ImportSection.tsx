import { useMemo, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import FileDropzone from '../../../components/FileDropzone'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import type { LoanPart } from '../../../lib/mortgage'
import { IMPORT_ACCEPT, type TabularResult } from '../../../lib/tabular'
import { m as bk, type BolanekollMessages } from '../messages'
import { fmtMoney, kindLabel, type ImportCfg } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

/** The import file pill's source suffix (plan 129's sourceLabel, in the
 * current language): the CSV delimiter, or the xlsx sheet plus the detected
 * header row when it isn't row 1. */
function sourceText(p: Pick<TabularResult, 'format' | 'delimiter' | 'sheet' | 'headerRow'>, t: BolanekollMessages): string {
  if (p.format === 'csv') return t.imp.delimited(p.delimiter === '\t' ? t.imp.tab : p.delimiter)
  return (p.sheet ?? '') + (p.headerRow > 0 ? t.imp.headerRow(p.headerRow + 1) : '')
}

// Import payments. The route owns the import itself (reading, queue, saving),
// so that a started import outlives this card.
export default function ImportSection({
  figures, parts, importCfg, setImportCfg, isDragging, setIsDragging, fileInputRef,
  onFiles, onSwitchSheet, onReTriage, onChooseOther, onCancel, onConfirm, onOpenPart,
}: {
  figures: MortgageFigures
  parts: LoanPart[]
  importCfg: ImportCfg | null
  setImportCfg: Dispatch<SetStateAction<ImportCfg | null>>
  isDragging: boolean
  setIsDragging: (dragging: boolean) => void
  fileInputRef: RefObject<HTMLInputElement | null>
  onFiles: (files: FileList | File[]) => void
  onSwitchSheet: (sheet: string) => void
  onReTriage: (patch: Partial<Pick<ImportCfg, 'mapping' | 'importPart'>>) => void
  onChooseOther: () => void
  onCancel: () => void
  onConfirm: () => void
  onOpenPart: (id: string | null) => void
}) {
  const t = useMessages(bk)
  const c = t.common
  const { activeParts, partNameById } = figures
  const triageSummary = useMemo(() => {
    if (!importCfg) return ''
    let add = 0, skip = 0, invalid = 0, dup = 0, ints = 0, matched = 0, drifted = 0
    importCfg.triage.forEach(t => {
      if (!t.hasAmount) { invalid++; return }
      if (t.duplicate) dup++
      if (t.classification === 'skip') { skip++; return }
      add++; if (t.kind === 'interest') ints++
      if (t.recon) { if (t.recon.ok) matched++; else drifted++ }
    })
    const tr = t.page.triage
    const out = [tr.toAdd(add)]
    if (ints) out.push(tr.interest(ints))
    if (matched) out.push(tr.matched(matched))
    if (drifted) out.push(tr.drifted(drifted))
    if (dup) out.push(tr.duplicates(dup))
    if (skip) out.push(tr.skipped(skip))
    if (invalid) out.push(tr.invalid(invalid))
    return out.join(' · ')
  }, [importCfg, t])
  const addCount = importCfg ? importCfg.triage.filter(t => t.hasAmount && t.classification === 'include').length : 0

  return (
    <section className="card import-card">
      <div className="card-head"><h2>{t.imp.title}</h2></div>
      {!parts.length ? (
        <div className="import-guard">
          <p>{t.imp.guard}</p>
          <button type="button" className="btn btn-primary" onClick={() => onOpenPart(null)}>{t.imp.addPart}</button>
        </div>
      ) : !importCfg ? (
        <FileDropzone isDragging={isDragging} onDragChange={setIsDragging} inputRef={fileInputRef}
          onFiles={onFiles} accept={IMPORT_ACCEPT} multiple>
          <p className="dropzone-lead">{t.imp.dropLead}<strong>.csv</strong>{t.imp.dropOr}<strong>.xlsx</strong>{t.imp.dropHere}<span className="link-btn">{t.imp.browse}</span>{t.imp.dropEnd}</p>
          <p className="dropzone-hint">{t.imp.dropHint}</p>
        </FileDropzone>
      ) : (
        <div className="import-config">
          <div className="import-filebar">
            <span className="file-pill">{importCfg.file.name} · {t.imp.rows(importCfg.parsed.rows.length)} · {sourceText(importCfg.parsed, t)}</span>
            {importCfg.queue.length > 0 && <span className="queue-info">{t.imp.queued(importCfg.queue.length)}</span>}
            <button type="button" className="link-btn" onClick={onChooseOther}>{t.imp.chooseOther}</button>
          </div>
          <div className="config-grid">
            {importCfg.parsed.sheets.length > 1 && (
              <div className="config-field">
                <label htmlFor="bk-import-sheet">{t.imp.sheet}</label>
                <select id="bk-import-sheet" className="select" value={importCfg.parsed.sheet ?? ''}
                  onChange={e => onSwitchSheet(e.target.value)}>
                  {importCfg.parsed.sheets.map(sh => <option key={sh} value={sh}>{sh}</option>)}
                </select>
              </div>
            )}
            {([['date', t.imp.dateCol], ['specification', t.imp.typeCol], ['amount', t.imp.amountCol]] as const).map(([k, lbl]) => (
              <div key={k} className="config-field">
                <label htmlFor={'bk-map-' + k}>{lbl}</label>
                <select id={'bk-map-' + k} className="select" value={importCfg.mapping[k] ?? ''} onChange={e => onReTriage({ mapping: { ...importCfg.mapping, [k]: e.target.value !== '' ? Number(e.target.value) : null } })}>
                  <option value="">{t.imp.none}</option>
                  {importCfg.parsed.headers.map((h, i) => <option key={i} value={i}>{h || t.imp.column(i + 1)}</option>)}
                </select>
              </div>
            ))}
          </div>
          <div className="config-grid">
            {([['balance', t.imp.balanceCol], ['loan_number', t.imp.loanCol]] as const).map(([k, lbl]) => (
              <div key={k} className="config-field">
                <label htmlFor={'bk-map-' + k}>{lbl}</label>
                <select id={'bk-map-' + k} className="select" value={importCfg.mapping[k] ?? ''} onChange={e => onReTriage({ mapping: { ...importCfg.mapping, [k]: e.target.value !== '' ? Number(e.target.value) : null } })}>
                  <option value="">{t.imp.none}</option>
                  {importCfg.parsed.headers.map((h, i) => <option key={i} value={i}>{h || t.imp.column(i + 1)}</option>)}
                </select>
              </div>
            ))}
            <div className="config-field">
              <label>{t.imp.whichPart}</label>
              <select className="select" value={importCfg.importPart} onChange={e => onReTriage({ importPart: e.target.value })}>
                {importCfg.mapping.loan_number != null && <option value="__auto__">{t.imp.autoDetect}</option>}
                {activeParts.map(p => <option key={p.id} value={p.id}>{p.label || t.imp.partOption}</option>)}
              </select>
            </div>
          </div>
          <div className="triage-bar">
            <span className="triage-summary">{triageSummary}</span>
            <span className="triage-toggle">
              <button type="button" className="link-btn" onClick={() => setImportCfg(p => p ? { ...p, triage: p.triage.map(r => r.hasAmount ? { ...r, classification: 'include' } : r) } : p)}>{t.imp.includeAll}</button>
              <span className="triage-sep" aria-hidden="true">·</span>
              <button type="button" className="link-btn" onClick={() => setImportCfg(p => p ? { ...p, triage: p.triage.map(r => ({ ...r, classification: 'skip' })) } : p)}>{t.imp.skipAll}</button>
            </span>
          </div>
          <div className="table-wrap triage-wrap">
            <table className="data-table table-cards triage-table">
              <thead><tr><th className="col-treat">{t.imp.treatment}</th><th className="col-date">{c.date}</th><th>{c.type}</th><th className="num">{c.amount}</th><th className="num">{c.balance}</th></tr></thead>
              <tbody>
                {importCfg.triage.map((tri, i) => {
                  const row = importCfg.parsed.rows[i]
                  const cls = tri.classification === 'skip' ? 'skip' : 'include'
                  const rowClass = !tri.hasAmount ? 'is-excluded' : tri.duplicate ? 'is-dup' : cls === 'skip' ? 'is-excluded' : ''
                  const auto = importCfg.importPart === '__auto__'
                  return (
                    <tr key={i} className={rowClass}>
                      <td className="col-treat">
                        {tri.hasAmount ? (
                          <Segmented small value={cls} onChange={v => setImportCfg(p => p ? { ...p, triage: p.triage.map((r, j) => j === i ? { ...r, classification: v } : r) } : p)}
                            options={[{ v: 'include', label: t.imp.include }, { v: 'skip', label: t.imp.skip }]} />
                        ) : <span className="treat-na">{t.imp.noAmount}</span>}
                      </td>
                      <td className="col-date">{importCfg.mapping.date != null ? row[importCfg.mapping.date] : ''}</td>
                      <td className="col-desc">
                        {tri.specText || kindLabel(tri.kind, t)}
                        {tri.duplicate && <span className="row-flag">{t.imp.duplicate}</span>}
                        {tri.recon && (tri.recon.ok
                          ? <span className="row-flag row-flag-match"><Icon icon={Check} size={11} className="flag-icon" />{tri.recon.predicted ? t.imp.replacesApproved : t.imp.matches}</span>
                          : <span className="row-flag row-flag-drift"><Icon icon={TriangleAlert} size={11} className="flag-icon" />{t.imp.drift(fmtMoney(Math.abs(tri.recon.drift)))}{tri.recon.predicted ? t.imp.expected(fmtMoney(tri.amount - tri.recon.drift)) : ''}</span>)}
                        {auto && tri.hasAmount && <span className={'row-flag' + (tri.partMatched ? ' row-flag-refund' : '')}>{(tri.partMatched ? '→ ' : t.imp.noLoanNo) + partNameById(tri.loan_part_id)}</span>}
                      </td>
                      <td className="num col-amt">{tri.hasAmount && tri.amount ? fmtMoney(tri.amount) : '—'}</td>
                      <td className="num col-bal">{tri.balance_after != null ? fmtMoney(tri.balance_after) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="import-actions">
            <button type="button" className="btn btn-ghost" onClick={onCancel}>{c.cancel}</button>
            <button type="button" className="btn btn-primary" disabled={addCount === 0} onClick={onConfirm}>{addCount ? t.imp.add(addCount) : t.imp.nothing}</button>
          </div>
        </div>
      )}
    </section>
  )
}
