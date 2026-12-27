import { Fragment, useMemo, type Dispatch, type SetStateAction } from 'react'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import type { Lang } from '../../../lib/i18n/lang'
import { dateLocale, m as bk } from '../messages'
import { fmtMoney, fmtPct, kindLabel } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

/** Month-and-year label for a not-yet-logged expected charge — the bank sets
 * the exact billing date, so a specific day would be false precision, but the
 * month alone is ambiguous across years. "sep 2026". Once the row is logged,
 * the ledger shows it with a concrete date. */
function fmtChargeMonth(iso: string, lang: Lang): string {
  const d = new Date(iso + 'T00:00:00')
  return d
    .toLocaleDateString(dateLocale(lang), { month: 'short', year: 'numeric' })
    .replace(/\./g, '')
}

// Shares one card with PaymentsSection, so the <section> is the caller's.
export default function NextChargeSection({ figures, showFuture, setShowFuture, prognosFilter, setPrognosFilter, onApprove }: {
  figures: MortgageFigures
  showFuture: boolean
  setShowFuture: Dispatch<SetStateAction<boolean>>
  prognosFilter: string
  setPrognosFilter: (filter: string) => void
  onApprove: (entries: MortgageFigures['pendingEntries']) => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const c = t.common
  const { activeParts, partNameById, pendingSeries, pendingCharges, pendingEntries, futureEntries, staleRows } = figures

  const prognosParts = useMemo(() => {
    const ids = new Set(pendingSeries.map(s => s[0].loan_part_id))
    return activeParts.filter(p => ids.has(p.id))
  }, [pendingSeries, activeParts])
  // A part can drop out once its charge is logged — fall back to All so the
  // toggle never points at a part that has vanished from the options.
  const effPrognosFilter = prognosParts.some(p => p.id === prognosFilter) ? prognosFilter : 'all'
  const shownPending = useMemo(
    () => effPrognosFilter === 'all' ? pendingEntries : pendingEntries.filter(e => e.charge.loan_part_id === effPrognosFilter),
    [pendingEntries, effPrognosFilter])
  const shownFuture = useMemo(
    () => effPrognosFilter === 'all' ? futureEntries : futureEntries.filter(e => e.charge.loan_part_id === effPrognosFilter),
    [futureEntries, effPrognosFilter])
  // The headline figure comes from the underlying charges, not the loggable
  // entries — betalning already CONTAINS the ränta, so summing the visible
  // rows would double-count it (and partial logging would wobble the total).
  const shownCharges = useMemo(
    () => effPrognosFilter === 'all' ? pendingCharges : pendingCharges.filter(r => r.loan_part_id === effPrognosFilter),
    [pendingCharges, effPrognosFilter])

  return (
    <>
      {/* Nästa avisering (plan 23): the upcoming charge lives with the
          transactions it becomes, and leads the card — the Betalningar
          header and its controls sit further down, directly above the
          ledger they act on. Only parts NOT yet covered by a row for that
          month show — logging (or importing) makes a part drop out. */}
      {/* Plan 126 §5, the acceptance boundary — a row the owner approved is
          frozen forever, so this banner is INFORMATIONAL only: it names the
          drift and stops there. There is deliberately no refresh action.
          Predicted provenance already makes the case self-healing: the next
          real CSV import replaces the same loan_part_id + kind + month, so
          reality supersedes a row computed under a worse model. Rewriting an
          approved row from a better *model* is the one path that is not. */}
      {staleRows.length > 0 && (
        <div className="reconcile-banner" role="status">
          {t.next.stale(staleRows.length)}
        </div>
      )}
      {pendingEntries.length > 0 && (
        <div className="prognos-block">
          <div className="card-head">
            <h2>{t.next.title}</h2>
            <span className="count-pill">{shownPending.length}</span>
            {prognosParts.length > 1 && (
              <div className="card-actions">
                <Segmented value={effPrognosFilter} onChange={setPrognosFilter} ariaLabel={t.next.filterAria}
                  options={[{ v: 'all', label: t.next.all }, ...prognosParts.map(p => ({ v: p.id, label: p.label || t.next.partFallback }))]} />
              </div>
            )}
          </div>
          <div className="prognos-head">
            {/* Total = what actually leaves the account: the betalningar
                (each already contains its ränta) plus any legacy separate
                amortering — i.e. Σ gross per part, never entry amounts,
                which would double-count the ränta inside betalningen. */}
            <div className="metric-chip is-accent">
              <span className="metric-label">{t.next.metric}</span>
              <span className="metric-val">~{fmtMoney(shownCharges.reduce((s, r) => s + r.gross, 0))}</span>
              <span className="metric-sub">
                {t.next.ofWhichInterest(fmtMoney(shownCharges.reduce((s, r) => s + r.interest, 0)))}
                {t.next.amortisation}{fmtMoney(shownCharges.reduce((s, r) => s + r.amortization, 0))}
              </span>
            </div>
            {shownPending.length > 1 && (
              <button type="button" className="btn btn-ghost prognos-log-btn prognos-log-all" onClick={() => onApprove(shownPending)}>
                {t.next.approveAll}
              </button>
            )}
          </div>
          {/* Same table shell as Betalningar below: every upcoming
              transaction is its own row — the ränta and its companion
              (the bank's betalning, or a legacy amortering) stand alone,
              each with its own log button and double-log guard. The
              coming-months preview appends read-only rows to the SAME
              tbody when expanded. */}
          <div className="table-wrap">
            <table className="data-table table-cards prognos-table">
              <thead><tr><th className="col-date">{t.next.month}</th><th>{c.loanPart}</th><th>{c.type}</th><th className="num">{t.next.rate}</th><th className="num">{c.amount}</th><th>{t.next.status}</th><th className="col-act"></th></tr></thead>
              <tbody>
                {shownPending.map(e => {
                  const r = e.charge
                  const isInterest = e.kind === 'interest'
                  // Amorteringsgrad: annualized amortering as % of the loan's
                  // ORIGINAL size — amorteringskravets bas. Dividing by the
                  // current balance would drift the 1/2/3 % tiers upward as
                  // the loan amortizes.
                  const amortPct = r.original_balance > 0 ? (r.amortization / r.period_months) * 12 / r.original_balance * 100 : 0
                  const pct = isInterest ? r.rate : (amortPct > 0 ? amortPct : null)
                  return (
                    <Fragment key={r.loan_part_id + ':' + e.kind}>
                      <tr className="prognos-row">
                        <td className="col-date">{fmtChargeMonth(r.next_date, lang)}</td>
                        <td className="col-part">{partNameById(r.loan_part_id)}</td>
                        <td className="col-kind">
                          <span className={'kind-tag kind-' + e.kind}>{kindLabel(e.kind, t)}</span>
                        </td>
                        <td className="num col-rate">{pct != null ? fmtPct(pct) : '—'}</td>
                        <td className="num col-amount">~{fmtMoney(e.amount)}</td>
                        <td className="col-status">
                          {isInterest ? (
                            // Plan 126 — the rate is always the entered one; the badge now
                            // reports how well the bank's day-count conventions are known.
                            <span className={'conf-badge' + (r.confidence === 'exact' ? ' is-exact' : '')}
                              title={r.confidence === 'exact'
                                ? t.next.exactTitle
                                : t.next.estTitle}>
                              {r.confidence === 'exact' ? t.next.exact : t.next.est}
                            </span>
                          ) : r.amortization_source === 'declared' && (
                            <span className="conf-badge is-exact" title={t.next.declaredTitle}>{t.next.declared}</span>
                          )}
                        </td>
                        <td className="col-act">
                          <button type="button" className="btn btn-ghost prognos-log-btn" onClick={() => onApprove([e])}>
                            {t.next.approve}
                          </button>
                        </td>
                      </tr>
                      {/* Plan 126 removed the "listad X vs debiterad Y" row: with `rate`
                          BEING the listed rate the gap is identically zero, and the row
                          reconstructed the listed rate as rate + calibration_gap, which is
                          wrong the moment the entered rate moves. The honest calibration
                          check is predicted vs actual at import (reconcileCharge). */}
                    </Fragment>
                  )
                })}
                {/* Read-only preview of the coming year's avier: each month
                    priced at the rate period covering it, balance stepping
                    down by amorteringen each period. A villkorsändring the
                    owner has entered shows up here from its Gäller från.
                    Nothing here is loggable — only the next month is due. */}
                {showFuture && shownFuture.map(e => {
                  const r = e.charge
                  const isInterest = e.kind === 'interest'
                  const amortPct = r.original_balance > 0 ? (r.amortization / r.period_months) * 12 / r.original_balance * 100 : 0
                  const pct = isInterest ? r.rate : (amortPct > 0 ? amortPct : null)
                  return (
                    <tr key={r.loan_part_id + ':' + e.kind + ':' + r.next_date} className="prognos-row is-future">
                      <td className="col-date">{fmtChargeMonth(r.next_date, lang)}</td>
                      <td className="col-part">{partNameById(r.loan_part_id)}</td>
                      <td className="col-kind">
                        <span className={'kind-tag kind-' + e.kind}>{kindLabel(e.kind, t)}</span>
                      </td>
                      <td className="num col-rate">{pct != null ? fmtPct(pct) : '—'}</td>
                      <td className="num col-amount">~{fmtMoney(e.amount)}</td>
                      <td className="col-status">
                        {!isInterest && r.amortization_source === 'declared' && (
                          <span className="conf-badge is-exact" title={t.next.declaredTitle}>{t.next.declared}</span>
                        )}
                      </td>
                      <td className="col-act" />
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {shownFuture.length > 0 && (
            <button type="button" className="btn btn-ghost prognos-more-btn" onClick={() => setShowFuture(v => !v)}>
              {showFuture ? t.next.hideFuture : t.next.showFuture(shownFuture.length)}
            </button>
          )}
        </div>
      )}
    </>
  )
}
