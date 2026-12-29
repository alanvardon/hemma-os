import { useState } from 'react'
import FileDropzone from '../../../components/FileDropzone'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { monthLabel, otherPerson, type Person, type Treatment } from '../../../lib/manadsavslut'
import { IMPORT_ACCEPT, type TabularResult } from '../../../lib/tabular'
import { m } from '../messages'
import { cellAt, fmtMoney } from '../shared'
import type { FileImport } from '../useFileImport'

/** Choosing a statement file, and going through its rows before they are saved. */
export default function ImportReview({ file, duName }: { file: FileImport; duName: (p: Person) => string }) {
  const { lang } = useLang()
  const t = useMessages(m)
  const [dragging, setDragging] = useState(false)
  const { cfg, month, rowDates, rowVisible } = file

  const treatments = (small: boolean): { v: Treatment; label: string }[] => [
    { v: 'split', label: small ? t.treat.split : t.treat.split5050 }, { v: 'full', label: small ? t.treat.all : t.treat.owesAll },
    { v: 'pending', label: t.treat.askLater }, { v: 'exclude', label: small ? t.treat.skip : t.treat.exclude },
  ]
  const head = (
    <div className="view-head">
      <div><h2>{t.imp.heading}</h2></div>
      <button type="button" className="btn-quiet" onClick={file.close}>{t.common.cancel}</button>
    </div>
  )
  if (!cfg) return (
    <div className="ma-import">
      {head}
      <FileDropzone isDragging={dragging} onDragChange={setDragging} inputRef={file.inputRef}
        onFiles={(files) => { if (files[0]) void file.read(files[0]) }} accept={IMPORT_ACCEPT}>
        <p className="dropzone-lead">{t.imp.dropPre}<strong>.csv</strong>{t.imp.dropMid}<strong>.xlsx</strong>{t.imp.dropPost}<span className="link-btn">{t.imp.browse}</span>{t.imp.dropEnd}</p>
        <p className="dropzone-hint">{t.imp.dropHint}</p>
      </FileDropzone>
    </div>
  )

  const { parsed, mapping, triage } = cfg
  const sourceText = (from: TabularResult) => (from.format === 'csv'
    ? t.imp.delimited(from.delimiter === '\t' ? t.imp.tab : from.delimiter)
    : (from.sheet ?? '') + (from.headerRow > 0 ? t.imp.headerRow(from.headerRow + 1) : ''))
  const hidden = triage.filter((_, i) => !rowVisible(i)).length

  const n = { refund: 0, pending: 0, duplicate: 0, excluded: 0, noAmount: 0, invalidDate: 0, add: 0 }
  triage.forEach((row, i) => {
    if (!rowVisible(i)) return
    if (rowDates[i] === '') { n.invalidDate++; return }
    if (row.kind === 'noamount') { n.noAmount++; return }
    if (row.classification === 'exclude') { n.excluded++; return }
    n.add++
    if (row.classification === 'pending') n.pending++
    if (row.kind === 'refund') n.refund++
    if (row.duplicate) n.duplicate++
  })
  const summary = [
    t.imp.summary.add(n.add), n.refund && t.imp.summary.refunds(n.refund), n.pending && t.imp.summary.askLater(n.pending), n.duplicate && t.imp.summary.duplicates(n.duplicate),
    n.excluded && t.imp.summary.excluded(n.excluded), n.noAmount && t.imp.summary.noAmount(n.noAmount), n.invalidDate && t.imp.summary.invalidDate(n.invalidDate),
  ].filter(Boolean).join(' · ')

  return (
    <div className="ma-import">
      {head}
      <div className="import-filebar">
        <span className="file-pill">{t.imp.filePill(cfg.file.name, parsed.rows.length, sourceText(parsed))}</span>
        <button type="button" className="btn-quiet" onClick={file.forget}>{t.imp.chooseOther}</button>
      </div>
      <div className="config-grid">
        {parsed.sheets.length > 1 && (
          <div className="config-field">
            <label htmlFor="ma-import-sheet">{t.imp.whichSheet}</label>
            <select id="ma-import-sheet" className="select" value={parsed.sheet ?? ''} onChange={(e) => void file.read(cfg.file, e.target.value)}>
              {parsed.sheets.map((sheet) => <option key={sheet} value={sheet}>{sheet}</option>)}
            </select>
          </div>
        )}
        {([['date_purchased', t.imp.dateCol], ['description', t.imp.descCol], ['enter_amount', t.imp.amountCol]] as const).map(([key, label]) => (
          <div key={key} className="config-field">
            <label htmlFor={'ma-map-' + key}>{label}</label>
            <select id={'ma-map-' + key} className="select" value={mapping[key] ?? ''} onChange={(e) => file.reDerive({ mapping: { ...mapping, [key]: e.target.value !== '' ? Number(e.target.value) : null } })}>
              <option value="">{t.imp.none}</option>
              {parsed.headers.map((header, i) => <option key={i} value={i}>{header || t.imp.column(i + 1)}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="config-grid">
        <div className="config-field">
          <label>{t.imp.whoseCard}</label>
          <Segmented value={cfg.frontedBy} ariaLabel={t.imp.whoseCard} onChange={(v) => file.reDerive({ frontedBy: v })} options={[{ v: 'a' as Person, label: duName('a') }, { v: 'b' as Person, label: duName('b') }]} />
          <p className="config-note">{t.imp.owesShare(duName(otherPerson(cfg.frontedBy)))}</p>
        </div>
        {file.months.length > 0 && (
          <div className="config-field">
            <label htmlFor="ma-triage-month">{t.imp.month}</label>
            <select id="ma-triage-month" className="select" value={month} onChange={(e) => file.setMonth(e.target.value)}>
              <option value="all">{t.imp.allMonths}</option>
              {file.months.map((key) => <option key={key} value={key}>{monthLabel(key, lang).toLowerCase()}</option>)}
            </select>
            {hidden > 0 && <p className="config-note">{t.imp.hiddenFile(hidden)}</p>}
          </div>
        )}
      </div>
      <div className="config-grid">
        <div className="config-field config-field-treatment">
          <label>{t.imp.defaultTreatment}</label>
          <Segmented responsive value={file.defaultClass} ariaLabel={t.imp.defaultTreatment} onChange={file.setAll} options={treatments(false)} />
          <p className="config-note">{t.imp.defaultNote}</p>
        </div>
      </div>
      <div className="triage-bar">
        <span className="triage-summary">{summary}</span>
        <span className="triage-hint">{t.imp.tip}</span>
      </div>
      <div className="table-wrap triage-wrap">
        <table className="data-table table-cards triage-table">
          <thead><tr><th className="col-treat">{t.imp.colTreatment}</th><th className="col-date">{t.imp.colDate}</th><th>{t.imp.colDescription}</th><th className="num">{t.imp.colAmount}</th></tr></thead>
          <tbody>
            {triage.map((row, i) => {
              if (!rowVisible(i)) return null
              const date = rowDates[i] || null
              const isAmount = row.kind !== 'noamount'
              const state = date === null || !isAmount ? 'is-excluded' : row.duplicate ? 'is-dup' : row.classification === 'exclude' ? 'is-excluded' : row.classification === 'pending' ? 'is-pending' : ''
              return (
                <tr key={i} className={state}>
                  <td className="col-treat">
                    {date === null ? <span className="treat-na">{t.imp.invalidDateNa}</span>
                      : isAmount ? <Segmented small responsive value={row.classification} ariaLabel={t.imp.colTreatment} onChange={(v) => file.setRow(i, v)} options={treatments(true)} />
                        : <span className="treat-na">{t.imp.noAmountNa}</span>}
                  </td>
                  <td className="col-date">{date ?? t.imp.invalidDateCell}</td>
                  <td className="col-desc">
                    {cellAt(parsed.rows[i], mapping.description)}
                    {row.kind === 'refund' && <span className="row-flag row-flag-refund">{t.imp.refund}</span>}
                    {isAmount && row.classification === 'pending' && <span className="row-flag row-flag-pending">{t.imp.askLaterFlag}</span>}
                    {isAmount && !row.duplicate && row.suggested !== null && row.classification === row.suggested && (
                      <span className="row-flag row-flag-suggest" title={t.imp.suggestedTitle}>{t.imp.suggested}</span>
                    )}
                    {isAmount && row.duplicate && <span className="row-flag">{t.imp.duplicate}</span>}
                  </td>
                  <td className={'num col-amt' + (row.kind === 'refund' ? ' is-neg' : '')}>{isAmount ? fmtMoney(row.charge) : '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="import-actions">
        <button type="button" className="btn-quiet" onClick={file.close}>{t.common.cancel}</button>
        <button type="button" className="btn-go" disabled={!file.count || file.saving} aria-busy={file.saving} onClick={() => void file.save()}>{file.count ? t.imp.add(file.count) : t.imp.nothingToAdd}</button>
      </div>
    </div>
  )
}
