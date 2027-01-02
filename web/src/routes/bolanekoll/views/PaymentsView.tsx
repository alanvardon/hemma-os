import { useMemo, type ReactNode } from 'react'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import AnimatedRows from '../../../components/AnimatedRows'
import Collapse from '../../../components/Collapse'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { extraAmorteringAllocation, isExtraAmortering, monthKey } from '../../../lib/mortgage'
import type { MortgageSettings, Payment } from '../../../lib/mortgage'
import { amortisationShare, fmtChargeMonth, monthInText } from '../format'
import { ledgerYears, type LedgerKind, type LedgerSum } from '../ledger'
import { m as bk } from '../messages'
import { fmtMoney, fmtPct, kindLabel, monthLabelFor } from '../shared'
import type { LedgerView } from '../useLedgerView'
import type { MortgageFigures } from '../useMortgageFigures'

/** The charge that comes next, and everything that has been paid. */
export default function PaymentsView({ figures, settings, ledger, importSection, onApprove, onExplainPart, onOpenPayment, onAdd, onImport }: {
  figures: MortgageFigures
  settings: MortgageSettings
  ledger: LedgerView
  /** The row review of an import, in full width while it goes on. */
  importSection: ReactNode
  onApprove: (entries: MortgageFigures['pendingEntries']) => void
  onExplainPart: (partId: string) => void
  onOpenPayment: (id: string) => void
  onAdd: () => void
  onImport: () => void
}) {
  const t = useMessages(bk)
  const { staleRows } = figures
  return (
    <>
      {importSection}
      {/* Plan 126 §5, the acceptance boundary — a row the owner approved is
          frozen forever, so this banner is INFORMATIONAL only: it names the
          drift and stops there. There is deliberately no refresh action.
          Predicted provenance already makes the case self-healing: the next
          real CSV import replaces the same loan_part_id + kind + month, so
          reality supersedes a row computed under a worse model. Rewriting an
          approved row from a better *model* is the one path that is not. */}
      {staleRows.length > 0 && <p className="view-note view-first" role="status">{t.next.stale(staleRows.length)}</p>}
      <NextChargeBlock figures={figures} ledger={ledger} onApprove={onApprove} onExplainPart={onExplainPart} />
      <Ledger figures={figures} settings={settings} ledger={ledger} onOpenPayment={onOpenPayment} onAdd={onAdd} onImport={onImport} />
    </>
  )
}

// Nästa avisering (plan 23): the upcoming charge lives with the transactions it
// becomes. Only parts NOT yet covered by a row for that month show — logging (or
// importing) makes a part drop out.
function NextChargeBlock({ figures, ledger, onApprove, onExplainPart }: {
  figures: MortgageFigures
  ledger: LedgerView
  onApprove: (entries: MortgageFigures['pendingEntries']) => void
  onExplainPart: (partId: string) => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const { activeParts, partNameById, pendingCharges, pendingEntries, futureEntries } = figures
  const { showFuture, setShowFuture, futurePart, setFuturePart } = ledger
  // Only parts with something left to approve have a line.
  const charges = useMemo(() => {
    const ids = new Set(pendingEntries.map(e => e.charge.loan_part_id))
    return pendingCharges.filter(r => ids.has(r.loan_part_id))
  }, [pendingCharges, pendingEntries])
  const futureParts = useMemo(() => {
    const ids = new Set(futureEntries.map(e => e.charge.loan_part_id))
    return activeParts.filter(p => ids.has(p.id))
  }, [futureEntries, activeParts])
  // A part can drop out — fall back to All so that the filter never points at
  // one that has vanished from the options.
  const futureFilter = futureParts.some(p => p.id === futurePart) ? futurePart : 'all'
  const shownFuture = futureFilter === 'all' ? futureEntries : futureEntries.filter(e => e.charge.loan_part_id === futureFilter)
  if (!pendingEntries.length) return null

  const months = [...new Set(charges.map(r => monthKey(r.next_date)))]
  const oneMonth = months.length === 1 ? monthInText(months[0], lang, t) : null
  // The underlying charges, not the loggable entries — betalning already
  // CONTAINS the ränta, so summing the rows would double-count it (and partial
  // logging would wobble the total).
  const gross = pendingCharges.reduce((s, r) => s + r.gross, 0)
  return (
    <section className="prognos-block">
      <div className="view-head charge-head">
        <div>
          <h2 className="view-soft">{t.next.title}{oneMonth && ', ' + oneMonth}</h2>
          <p className="charge-total metric-val">~{fmtMoney(gross)}</p>
          <p className="view-soft view-small">
            {t.next.ofWhichInterest(fmtMoney(pendingCharges.reduce((s, r) => s + r.interest, 0)))}
            {t.next.amortisation}{fmtMoney(pendingCharges.reduce((s, r) => s + r.amortization, 0))}
          </p>
        </div>
        <button type="button" className="btn-go" onClick={() => onApprove(pendingEntries)}>
          {pendingEntries.length > 1 ? t.next.approveAll : t.next.approve}
        </button>
      </div>
      <div className="lines">
        {charges.map(r => (
          <button key={r.loan_part_id} type="button" className="line is-button charge-line" data-part={r.loan_part_id} aria-haspopup="dialog"
            onClick={() => onExplainPart(r.loan_part_id)}>
            <span className="line-text">
              <b className="col-part">{partNameById(r.loan_part_id)}</b>
              <small>{!oneMonth && monthLabelFor(monthKey(r.next_date), lang, t) + ' · '}{t.ledger.split(fmtMoney(r.interest), fmtMoney(r.amortization))}</small>
            </span>
            <span className="line-number"><b>~{fmtMoney(r.gross)}</b></span>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
          </button>
        ))}
      </div>
      <p className="view-soft view-small charge-hint">{t.next.editHint}</p>
      {futureEntries.length > 0 && (
        <button type="button" className="link-btn future-toggle" aria-expanded={showFuture} onClick={() => setShowFuture(v => !v)}>
          {showFuture ? t.next.hideFuture : t.next.showFuture(futureEntries.length)}
        </button>
      )}
      {/* Read-only preview of the coming year's avier: each month
          priced at the rate period covering it, balance stepping
          down by amorteringen each period. A villkorsändring the
          owner has entered shows up here from its Gäller från.
          Nothing here is loggable — only the next month is due. */}
      <Collapse open={showFuture && futureEntries.length > 0} animateFirst={false} className="fold future">
        <div className="view-head future-head">
          <p className="view-soft view-small">{t.ledger.estimate}</p>
          {futureParts.length > 1 && (
            <Segmented value={futureFilter} onChange={setFuturePart} ariaLabel={t.next.filterAria}
              options={[{ v: 'all', label: t.next.all }, ...futureParts.map(p => ({ v: p.id, label: p.label || t.next.partFallback }))]} />
          )}
        </div>
        <ul className="lines">
          {shownFuture.map(e => {
            const r = e.charge
            const pct = e.kind === 'interest' ? r.rate : amortisationShare(r)
            return (
              <li key={r.loan_part_id + ':' + e.kind + ':' + r.next_date} className="line is-small prognos-row is-future">
                <span className="line-text">
                  <b className={'kind-' + e.kind}>{kindLabel(e.kind, t)}</b>
                  <small>
                    <span className="col-date">{fmtChargeMonth(r.next_date, lang)}</span> · <span className="col-part">{partNameById(r.loan_part_id)}</span>
                    {pct != null && <> · <span className="col-rate">{fmtPct(pct)}</span></>}
                    {e.kind !== 'interest' && r.amortization_source === 'declared' && <> · {t.next.declared}</>}
                  </small>
                </span>
                <span className="line-number"><b>~{fmtMoney(e.amount)}</b></span>
              </li>
            )
          })}
        </ul>
      </Collapse>
    </section>
  )
}

function Ledger({ figures, settings, ledger, onOpenPayment, onAdd, onImport }: {
  figures: MortgageFigures
  settings: MortgageSettings
  ledger: LedgerView
  onOpenPayment: (id: string) => void
  onAdd: () => void
  onImport: () => void
}) {
  const t = useMessages(bk)
  const l = t.ledger
  const { lang } = useLang()
  const { activeViewPayments, activeParts, downPayments, extraAmortizationPayments } = figures
  const { part, kind, folds, choosePart, chooseKind, setOpen } = ledger

  // Down payments and extras are paid-in capital: from every agreement, as in
  // the figure for what has been paid in. The rest is the active agreement's.
  const rows = useMemo(() => {
    const list = kind === 'down' ? downPayments : kind === 'extra' ? extraAmortizationPayments : activeViewPayments
    return part === 'all' ? list : list.filter(p => p.loan_part_id === part)
  }, [kind, part, downPayments, extraAmortizationPayments, activeViewPayments])
  const years = useMemo(() => ledgerYears(rows), [rows])

  const yearNote = (sum: LedgerSum) => {
    if (kind === 'down') return l.downTotal(fmtMoney(sum.down))
    if (kind === 'extra') return sum.amortisation == null ? '' : l.paidOff(fmtMoney(sum.amortisation))
    return splitNote(sum)
  }
  const splitNote = (sum: LedgerSum) => [
    sum.amortisation ? l.paidOff(fmtMoney(sum.amortisation)) : null,
    sum.interest ? l.interest(fmtMoney(sum.interest)) : null,
    sum.down > 0 ? l.downSum(fmtMoney(sum.down)) : null,
    sum.amortisation == null || sum.interest == null ? l.noSplit : null,
  ].filter(Boolean).join(' · ')

  const empty = kind === 'down' ? l.emptyDown : kind === 'extra' ? l.emptyExtra : part !== 'all' ? l.emptyPart : l.empty
  return (
    <section id="betalningar" tabIndex={-1} className="ledger">
      <div className="view-head">
        <h2>{l.title}</h2>
        <div className="ledger-filters">
          {activeParts.length > 1 && (
            <Segmented value={part} onChange={choosePart} ariaLabel={l.partAria} responsive={activeParts.length > 3}
              options={[{ v: 'all', label: l.allParts }, ...activeParts.map(p => ({ v: p.id, label: p.label || t.pay.partFallback }))]} />
          )}
          <Segmented<LedgerKind> value={kind} onChange={chooseKind} ariaLabel={l.kindAria}
            options={[{ v: 'all', label: l.everything }, { v: 'down', label: l.down }, { v: 'extra', label: l.extra }]} />
        </div>
      </div>
      {!rows.length ? (
        <div className="view-empty">
          <p>{empty}</p>
          <span className="line-actions">
            {kind === 'all' && part === 'all' && <button type="button" className="btn-quiet" onClick={onImport}>{t.menu.import}</button>}
            <button type="button" className="btn-go" onClick={onAdd}>{kind === 'down' ? l.addDown : kind === 'extra' ? l.addExtra : l.addPayment}</button>
          </span>
        </div>
      ) : (
        // Another filter is another list: its rows don't fold in and out of this one.
        <div key={kind + part} id={kind === 'down' ? 'kontantinsatser' : kind === 'extra' ? 'extra-amorteringar' : undefined}>
          {years.map((year, i) => {
            const open = folds[year.year] ?? i === 0
            const flat = kind !== 'all' || !year.year
            return (
              <div key={year.year} className="year">
                <h3>
                  <button type="button" className="year-toggle" data-year={year.year || 'undated'} aria-expanded={open} onClick={() => setOpen(year.year, !open)}>
                    <b>{year.year || t.pay.undated}</b>
                    <small>{yearNote(year.sum)}</small>
                    <Icon icon={ChevronRight} size={18} className="line-chevron" />
                  </button>
                </h3>
                <Collapse open={open} animateFirst={false} className="fold">
                  {flat ? <Entries rows={year.rows} figures={figures} settings={settings} onOpenPayment={onOpenPayment} /> : year.months.map(month => {
                    const monthOpen = folds[month.key] ?? (years.length === 1 && year.months.length === 1)
                    return (
                      <div key={month.key} className="month">
                        <h4>
                          <button type="button" className="line is-button month-toggle" data-month={month.key} aria-expanded={monthOpen} onClick={() => setOpen(month.key, !monthOpen)}>
                            <Icon icon={ChevronRight} size={18} className="line-chevron" />
                            <span className="line-text">
                              <b>{monthLabelFor(month.key, lang, t)}</b>
                              <small>{splitNote(month.sum) || l.rows(month.rows.length)}</small>
                            </span>
                            {month.sum.total != null && <span className="line-number"><b>{fmtMoney(month.sum.total)}</b></span>}
                          </button>
                        </h4>
                        <Collapse open={monthOpen} animateFirst={false} className="fold month-rows">
                          <Entries rows={month.rows} figures={figures} settings={settings} onOpenPayment={onOpenPayment} />
                        </Collapse>
                      </div>
                    )
                  })}
                </Collapse>
              </div>
            )
          })}
        </div>
      )}
      <p className="view-soft view-small ledger-note">{t.pay.note}</p>
    </section>
  )
}

function Entries({ rows, figures, settings, onOpenPayment }: {
  rows: Payment[]
  figures: MortgageFigures
  settings: MortgageSettings
  onOpenPayment: (id: string) => void
}) {
  const t = useMessages(bk)
  const { estimatedPaymentIds, partNameById } = figures
  return (
    <AnimatedRows rows={rows} className="entries">
      {p => {
        const capital = p.kind === 'down_payment' || p.is_insats
        return (
            <button type="button" className={'line is-button is-small pay-row' + (p.is_insats ? ' is-insats' : '')} aria-haspopup="dialog"
              data-payment-id={p.id} data-source-payment-id={capital ? p.id : undefined} onClick={() => onOpenPayment(p.id)}>
              <span className="line-text">
                <b className={'kind-' + (p.kind || 'other')}>{kindLabel(p.kind, t)}</b>
                {isExtraAmortering(p) && <span className="row-flag row-flag-insats">{t.pay.extraFlag}</span>}
                {p.source === 'predicted' && <span className="row-flag row-flag-predicted">{t.pay.approvedForecast}</span>}
                {estimatedPaymentIds.has(p.id) && <span className="row-flag row-flag-estimated">{t.pay.estimatedFlag}</span>}
                {p.kind === 'down_payment' && !p.mortgage_id && (
                  <span className="row-flag row-flag-estimated" title={t.insats.notLinkedTitle}><Icon icon={TriangleAlert} size={11} className="flag-icon" />{t.common.notLinked}</span>
                )}
                <small>
                  <span className="col-date">{p.date || '—'}</span>
                  {p.loan_part_id && <> · <span className="col-part">{partNameById(p.loan_part_id)}</span></>}
                  {p.balance_after != null && <> · {t.ledger.balance(fmtMoney(p.balance_after))}</>}
                </small>
                {capital && <PaidBy payment={p} figures={figures} settings={settings} />}
              </span>
              <span className="line-number"><b className="col-amount">{fmtMoney(p.amount)}</b></span>
            </button>
        )
      }}
    </AnimatedRows>
  )
}

/** Betald av is who sent the money to the bank; Fördelning is the person-level
 *  capital allocation. One payer must never stand in for a two-person split —
 *  always resolve and show both named shares (explicit when reviewed, derived from
 *  the configured ownership split for a legacy unsplit row). */
function PaidBy({ payment: p, figures, settings }: { payment: Payment; figures: MortgageFigures; settings: MortgageSettings }) {
  const t = useMessages(bk)
  const c = t.common
  const { ownerName } = figures
  const both = (split: { a: number; b: number }) => `${ownerName('a')} ${fmtMoney(split.a)} · ${ownerName('b')} ${fmtMoney(split.b)}`
  if (isExtraAmortering(p)) {
    const alloc = extraAmorteringAllocation(p, settings)
    return (
      <small className="paid-by">
        <span className="col-owner">{c.paidByTransfer}: {p.paid_by === 'joint' ? c.joint : ownerName(p.paid_by)}</span>
        {' · '}<span className="col-alloc">{c.allocation}: {both(alloc)}</span>
        {alloc.provenance === 'derived' && <span className="row-flag row-flag-estimated" title={c.derivedTitle}>{c.derived}</span>}
      </small>
    )
  }
  return (
    <small className="paid-by">
      <span className="col-owner">{c.paidBy}: {p.paid_split ? both(p.paid_split)
        : p.paid_by === 'joint' ? (p.kind === 'down_payment' ? c.joint : c.jointBySplit)
          : ownerName(p.paid_by)}</span>
      {p.description && p.is_insats && <> · {p.description}</>}
    </small>
  )
}
