import { useMessages } from '../../../components/LanguageProvider'
import { PersonLabel } from '../../../components/PersonBadge'
import type { LoanPart, MortgageSettings, Owner } from '../../../lib/mortgage'
import { repriceLabel } from '../format'
import { m as bk } from '../messages'
import { fmtMoney, fmtPct, M, P } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

// The hero reprice notice appears only inside the final month before the
// villkorsändring — before that, the date lives in the Lånedelar ledger.
const REPRICE_NOTICE_DAYS = 31

// Dashboard: one hero (market equity), cost-basis as a secondary row.
export default function DashboardSection({ figures, parts, settings, loaded, valuesUnknown, onOpenValuation, onEnableTracking }: {
  figures: MortgageFigures
  parts: LoanPart[]
  settings: MortgageSettings
  loaded: boolean
  valuesUnknown: boolean
  onOpenValuation: (id: string | null) => void
  onEnableTracking: () => void
}) {
  const t = useMessages(bk)
  const {
    balance, value, eq, ltv, amortized, hasValuation, estimatedPartIds,
    price, hasPurchase, costBasisEq, ownedPct, cbSplit, marketSplit, deposit,
    nextReprice, reconcile, me, isSelf, isOther, ownerName,
  } = figures
  const ownerSplitName = (o: Owner, pct: number) => (
    <PersonLabel
      className="split-name"
      name={ownerName(o)}
      self={isSelf(o)}
      other={isOther(o)}
      suffix={<span className="split-pct"> · {fmtPct(pct)}</span>}
    />
  )
  const dashSub = !parts.length
    ? t.page.dashSubEmpty
    : !hasValuation
      ? t.page.dashSubNoValue(fmtMoney(balance), parts.length)
      : t.page.dashSub(fmtPct(ltv), fmtMoney(balance))

  return (
    <section className="card dashboard-card">
      <div className="dash-main">
        <p className="dash-label">{t.dash.label}</p>
        {hasValuation ? (
          <>
            <p className="dash-headline" data-market-equity={String(Math.round(eq))}>{M(eq, false, true)}</p>
            <p className="dash-sub">{dashSub}</p>
          </>
        ) : valuesUnknown ? (
          loaded && <p className="dash-sub">{t.cloud.valuesFailed}</p>
        ) : (
          <div className="market-empty">
            <p className="dash-sub">{t.dash.addValueLead}</p>
            <button type="button" className="btn btn-primary" onClick={() => onOpenValuation(null)}>{t.dash.addValue}</button>
          </div>
        )}
      </div>
      {estimatedPartIds.size > 0 && (
        <div className="payment-estimate-warning dashboard-estimate-warning" role="alert">
          <b>{t.dash.estimatedLead}</b>{t.dash.estimatedBody}
          {' '}<a href="#betalningar">{t.dash.showAffected}</a>
          <span className="dashboard-estimate-parts"> · {parts.filter(p => estimatedPartIds.has(p.id)).map(p => p.label || p.id).join(', ')}</span>
        </div>
      )}
      {/* The ownership split is ONE fact (contributionSplit) applied to two
          bases below — market equity here, cost-basis further down. Each
          card carries "NAME · %" next to its figure (same pattern as the
          Insatser cards); the head-note is the connective tying the two
          rows to the one split (plan 86). */}
      {hasValuation && settings.track_contributions && (
        <>
          <div className="split-head">
            <span className="split-head-label">{t.dash.splitLabel}</span>
            {hasPurchase && <span className="split-head-note">{t.dash.splitNote}</span>}
          </div>
          <div className="split-row">
            <div className={'split-card' + (me === 'a' ? ' is-accent' : '')}>
              {ownerSplitName('a', marketSplit.a_pct)}
              <span className="split-val" data-owner-market-capital="a">{M(marketSplit.a, false, true)}</span>
              <span className="split-sub">{t.dash.equityShare}</span>
            </div>
            <div className={'split-card' + (me === 'b' ? ' is-accent' : '')}>
              {ownerSplitName('b', marketSplit.b_pct)}
              <span className="split-val" data-owner-market-capital="b">{M(marketSplit.b, false, true)}</span>
              <span className="split-sub">{t.dash.equityShare}</span>
            </div>
          </div>
        </>
      )}
      {/* Front door into contribution tracking (plan 87) — a quiet CTA where
          the split would render, so the feature is discovered here (the
          decision) rather than via the ledger ★ (the data). */}
      {hasValuation && !settings.track_contributions && (
        <div className="split-head split-head-cta">
          <span className="split-head-label">{t.dash.splitLabel}</span>
          <button type="button" className="link-btn split-cta" onClick={() => onEnableTracking()}>
            {t.dash.splitCta}
          </button>
        </div>
      )}

      {/* Cost-basis equity — what you've actually paid in. A secondary row
          inside the same card (label + number + explainer), paired with the
          market-equity headline above rather than competing with it. */}
      {!valuesUnknown && <div className="costbasis-row">
        {hasPurchase ? (
          <>
            <div className="cb-line">
              <span className="cb-label">{t.dash.costBasis}</span>
              <span className="cb-val">{M(costBasisEq, false, true)}</span>
            </div>
            <p className="cb-sub">{P(ownedPct, true)}{t.dash.cbOf}{M(price, false, true)}{t.dash.cbPaidIn}{M(deposit, false, true)}{t.dash.cbPlus}</p>
            {settings.track_contributions && (
              <div className="split-row">
                <div className={'split-card' + (me === 'a' ? ' is-accent' : '')}>
                  {ownerSplitName('a', cbSplit.a_pct)}
                  <span className="split-val" data-owner-cost-capital="a">{M(cbSplit.a, false, true)}</span>
                  <span className="split-sub">{t.dash.paidIn}</span>
                </div>
                <div className={'split-card' + (me === 'b' ? ' is-accent' : '')}>
                  {ownerSplitName('b', cbSplit.b_pct)}
                  <span className="split-val" data-owner-cost-capital="b">{M(cbSplit.b, false, true)}</span>
                  <span className="split-sub">{t.dash.paidIn}</span>
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="cb-sub"><span className="cb-label">{t.dash.costBasis}</span>{t.dash.cbNoPurchase}</p>
        )}
      </div>}

      <div className="metric-row">
        <div className="metric-chip" data-current-debt={String(Math.round(balance))}><span className="metric-label">{t.dash.remainingDebt}</span><span className="metric-val">{M(balance, false, true)}</span></div>
        <div className="metric-chip"><span className="metric-label">{t.dash.propertyValue}</span><span className="metric-val">{hasValuation ? M(value, false, true) : '—'}</span></div>
        <div className="metric-chip"><span className="metric-label">{t.dash.ltv}</span><span className="metric-val">{hasValuation ? P(ltv, true) : '—'}</span></div>
        <div className="metric-chip"><span className="metric-label">{t.dash.totalAmortised}</span><span className="metric-val">{M(amortized, false, true)}</span></div>
      </div>
      {/* Reprice notice — deliberately absent until it's actionable: the
          date always lives in the Lånedelar ledger; this only surfaces in
          the hero once the villkorsändring is a month out (or overdue). */}
      {nextReprice && (nextReprice.expired || nextReprice.days_left! <= REPRICE_NOTICE_DAYS) && (
        <div className="reprice-note">
          <span className="reprice-count">{repriceLabel(nextReprice.days_left, nextReprice.expired, t)}</span>
          <span className="reprice-text">
            {t.dash.nextReprice} <b>{nextReprice.end_date}</b>
            {' — '}{M(nextReprice.total_balance, false, true)}
            {nextReprice.share_pct < 100 && t.dash.ofLoan(fmtPct(nextReprice.share_pct))}
            {nextReprice.rate != null && t.dash.nowAt(fmtPct(nextReprice.rate), nextReprice.rate_type ? t.rateType[nextReprice.rate_type] : '')}
            {' — '}{t.dash.rebind}
          </span>
        </div>
      )}
      {reconcile.length > 0 && (
        <div className="reconcile-banner">
          {t.dash.reconcileLead}
          <ul>{reconcile.map(r => <li key={r.loan_part_id}>{t.dash.reconcileLine(r.label || t.dash.loanPartFallback, fmtMoney(r.start_balance!), fmtMoney(r.start_saldo!), fmtMoney(Math.abs(r.drift!)))}</li>)}</ul>
        </div>
      )}
    </section>
  )
}
