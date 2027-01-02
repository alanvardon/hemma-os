import { useMemo } from 'react'
import { CalendarDays, Landmark, TriangleAlert, X } from 'lucide-react'
import EquityStackChart from '../../../components/charts/EquityStackChart'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { daysUntil } from '../../../lib/date'
import { equityBridge, type LoanPart, type Payment, type RatePeriod, type Valuation } from '../../../lib/mortgage'
import { lapsedRateEnd, nextCharge, rateEndNotices } from '../comingUp'
import { fmtRateDate, listJoin, monthInText } from '../format'
import { bridgeStart, type BridgePeriod } from '../growth'
import { m as bk } from '../messages'
import { fmtMoney, fmtPct, M, monthLabelFor, P } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'
import type { PolicyRate } from '../usePolicyRate'

/** How much of the home is theirs, what needs doing, and how it has changed. */
export default function OverviewView({
  figures, parts, payments, periods, valuations, policy, hasAgreement, loaded, valuesUnknown, bridgePeriod, setBridgePeriod,
  interest, onExplain, onOpenValuation, onOpenPart, onShowEstimated, onShowRates, onApprove,
}: {
  figures: MortgageFigures
  parts: LoanPart[]
  payments: Payment[]
  periods: RatePeriod[]
  valuations: Valuation[]
  policy: PolicyRate
  hasAgreement: boolean
  loaded: boolean
  valuesUnknown: boolean
  bridgePeriod: BridgePeriod
  setBridgePeriod: (period: BridgePeriod) => void
  /** Interest paid in the chosen period. */
  interest: number
  onExplain: (what: 'equity' | 'debt' | 'paid' | 'interest' | 'rate' | 'req' | 'table') => void
  onOpenValuation: (id: string | null) => void
  onOpenPart: (id: string | null) => void
  onShowEstimated: () => void
  onShowRates: () => void
  onApprove: (entries: MortgageFigures['pendingEntries']) => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const o = t.overview
  const {
    today, balance, value, eq, ltv, hasValuation, estimatedPartIds, hasPurchase, costBasisEq, blended, krav,
    activeParts, missingRate, missingCurrentRate, partsWithoutAmount, reconcile, pendingCharges, pendingEntries, activeViewPayments,
    timeline, chartData, me, other, mappedSlot, ownerName,
  } = figures

  const bridge = useMemo(
    () => equityBridge(parts, payments, valuations, bridgeStart(bridgePeriod, payments, valuations, today), today),
    [parts, payments, valuations, bridgePeriod, today])
  const grownReady = parts.length > 0 && valuations.length > 0 && payments.length > 0

  const ending = useMemo(() => rateEndNotices(activeParts, periods, payments, today), [activeParts, periods, payments, today])
  const next = useMemo(() => nextCharge(pendingCharges, pendingEntries, today), [pendingCharges, pendingEntries, today])
  const thisMonth = today.slice(0, 7)
  const monthDone = next != null && !next.due
    && activeViewPayments.some(p => p.date?.slice(0, 7) === thisMonth && (p.kind === 'interest' || p.kind === 'payment'))
  const month = (mk: string) => monthLabelFor(mk, lang, t)
  const when = (days: number) => (days === 0 ? o.today : t.inDays(days))

  // The part of the bar that is theirs. Nothing without a value, or when the debt is larger.
  const bankPct = hasValuation && value > 0 ? ltv : null
  const yours = bankPct != null && eq > 0 ? 100 - bankPct : 0

  const news = policy.showRateChangeBanner && policy.policyRate && policy.rateNow ? (() => {
    const { changes } = policy.policyRate!
    const now = policy.rateNow!
    const prev = changes[changes.length - 2]
    const verb = !prev ? t.rate.changed.changed : now.value < prev.value ? t.rate.changed.cut : t.rate.changed.raised
    return t.rate.banner(verb, prev ? fmtPct(prev.value) + ' → ' + fmtPct(now.value) : null, fmtRateDate(now.date, lang))
  })() : null
  const missing = hasAgreement ? missingRate : []
  const missingToday = hasAgreement ? missingCurrentRate : []
  const noAmount = hasAgreement ? partsWithoutAmount : []
  const anythingComing = ending.length + missing.length + missingToday.length + noAmount.length + reconcile.length > 0 || next || news

  return (
    <>
      <section className="view-first">
        {estimatedPartIds.size > 0 && (
          <div className="payment-estimate-warning" role="alert">
            <b>{t.dash.estimatedLead}</b>{t.dash.estimatedBody}
            {' '}<button type="button" className="link-btn" onClick={onShowEstimated}>{t.dash.showAffected}</button>
            <span className="estimate-parts"> · {parts.filter(p => estimatedPartIds.has(p.id)).map(p => p.label || p.id).join(', ')}</span>
          </div>
        )}
        {hasValuation ? (
          <>
            <h2 className="view-soft">{o.share}</h2>
            <p className="big" data-market-equity={String(Math.round(eq))}>{M(eq, false, true)}</p>
          </>
        ) : valuesUnknown ? (
          loaded && <p className="view-soft">{t.cloud.valuesFailed}</p>
        ) : (
          <div className="market-empty">
            <p className="view-soft">{t.dash.addValueLead}</p>
            <button type="button" className="btn-go" onClick={() => onOpenValuation(null)}>{t.dash.addValue}</button>
          </div>
        )}
        <div className="own">
          {yours > 0 && (
            <button type="button" className="own-yours" style={{ flexGrow: yours }} aria-haspopup="dialog"
              aria-label={o.yoursAria(fmtPct(yours), fmtMoney(eq))} onClick={() => onExplain('equity')}>
              <b>{fmtPct(yours)}</b><span>{o.yours}</span>
            </button>
          )}
          <button type="button" className="own-bank" style={{ flexGrow: yours > 0 ? bankPct! : 1 }} aria-haspopup="dialog"
            aria-label={o.bankAria(bankPct == null ? null : fmtPct(bankPct), fmtMoney(balance))}
            data-current-debt={String(Math.round(balance))} onClick={() => onExplain('debt')}>
            <b>{bankPct == null ? fmtMoney(balance) : fmtPct(bankPct)}</b>
            <span>{o.bank}{bankPct != null && <span className="own-amount"> · {fmtMoney(balance)}</span>}</span>
          </button>
        </div>
        {/* Below zero there is no green part to press. */}
        {hasValuation && yours === 0 && (
          <button type="button" className="link-btn own-more" onClick={() => onExplain('equity')}>{t.why.equity}</button>
        )}
      </section>

      {anythingComing && (
        <section>
          <div className="view-head"><h2>{o.coming}</h2></div>
          <div className="lines">
            {ending.map(e => (
              <div key={e.endDate} className="line" data-coming="rate-end">
                <Icon icon={TriangleAlert} size={20} className="line-warn" />
                <span className="line-text">
                  <b>{o.rateEnds(listJoin(e.parts.map(p => p.label || t.common.partFallback), t.and))}</b>
                  <small>{o.rateEndsSub(fmtRateDate(e.endDate, lang), when(e.daysLeft), fmtMoney(e.balance), listJoin(e.rates.map(fmtPct), t.and))}</small>
                </span>
                <button type="button" className="btn-quiet" onClick={onShowRates}>{o.seeRates}</button>
              </div>
            ))}
            {missing.length > 0 && (
              <div className="line missing-rate-prompt" role="status" data-coming="no-rate">
                <Icon icon={TriangleAlert} size={20} className="line-warn" />
                <span className="line-text"><b>{t.agreement.missingLead}</b><small>{t.agreement.missingBody(missing.length)}</small></span>
                <span className="line-actions">
                  {missing.map(x => (
                    <button key={x.loan_part_id} type="button" className="btn-quiet" onClick={() => onOpenPart(x.loan_part_id)}>
                      {t.agreement.addTerms(x.label || t.common.partFallback)}
                    </button>
                  ))}
                </span>
              </div>
            )}
            {missingToday.length > 0 && (
              <div className="line missing-rate-prompt" role="status" data-coming="no-rate-today">
                <Icon icon={TriangleAlert} size={20} className="line-warn" />
                <span className="line-text">
                  <b>{t.agreement.missingTodayLead}</b>
                  <small>{t.agreement.missingTodayBody(listJoin(missingToday.map(x => x.label || t.common.partFallback), t.and))}</small>
                  {missingToday.map(x => {
                    const end = lapsedRateEnd(x.loan_part_id, periods, today)
                    const days = end && daysUntil(today, end)
                    return end && days ? <small key={x.loan_part_id}>{o.lapsed(x.label || t.common.partFallback, fmtRateDate(end, lang), days)}</small> : null
                  })}
                </span>
                <span className="line-actions">
                  {missingToday.map(x => (
                    <button key={x.loan_part_id} type="button" className="btn-quiet" onClick={() => onOpenPart(x.loan_part_id)}>
                      {t.agreement.open(x.label || t.common.partFallback)}
                    </button>
                  ))}
                </span>
              </div>
            )}
            {noAmount.length > 0 && (
              <div className="line" role="status" data-coming="no-amortisation">
                <Icon icon={TriangleAlert} size={20} className="line-warn" />
                <span className="line-text"><b>{t.agreement.noAmountLead}</b><small>{t.agreement.noAmountBody}</small></span>
                <span className="line-actions">
                  {noAmount.map(p => (
                    <button key={p.id} type="button" className="btn-quiet" onClick={() => onOpenPart(p.id)}>
                      {t.agreement.setAmount(p.label || t.common.partFallback)}
                    </button>
                  ))}
                </span>
              </div>
            )}
            {next && (
              <div className="line" data-coming="charge">
                <Icon icon={CalendarDays} size={20} className="line-icon" />
                <span className="line-text">
                  <b>{monthDone ? o.monthDone(month(thisMonth)) : o.charge('~' + fmtMoney(next.gross))}</b>
                  <small>{monthDone
                    ? o.nextCharge(monthInText(next.month, lang, t), '~' + fmtMoney(next.gross))
                    : o.chargeSub(month(next.month), '~' + fmtMoney(next.interest), fmtMoney(next.amortisation))}</small>
                </span>
                {next.due && next.entries.length > 0 && (
                  <button type="button" className="btn-go" onClick={() => onApprove(next.entries)}>{o.approve}</button>
                )}
              </div>
            )}
            {reconcile.length > 0 && (
              <div className="line reconcile-line" data-coming="reconcile">
                <Icon icon={TriangleAlert} size={20} className="line-warn" />
                <span className="line-text">
                  <b>{o.reconcile}</b>
                  {reconcile.map(r => <small key={r.loan_part_id}>{t.dash.reconcileLine(r.label || t.dash.loanPartFallback, fmtMoney(r.start_balance!), fmtMoney(r.start_saldo!), fmtMoney(Math.abs(r.drift!)))}</small>)}
                  <small>{o.reconcileWhy}</small>
                </span>
                <span className="line-actions">
                  {reconcile.map(r => (
                    <button key={r.loan_part_id} type="button" className="btn-quiet" onClick={() => onOpenPart(r.loan_part_id)}>
                      {t.agreement.open(r.label || t.common.partFallback)}
                    </button>
                  ))}
                </span>
              </div>
            )}
            {news && (
              <div className="line rate-change-banner" data-coming="policy-rate">
                <Icon icon={Landmark} size={20} className="line-icon" />
                <span className="line-text"><b>{news}</b></span>
                <span className="line-actions">
                  <button type="button" className="link-btn rate-banner-never" onClick={policy.dismissRateChange}>{t.rate.neverAgain}</button>
                  <button type="button" className="icon-button rate-banner-dismiss" title={t.rate.hideNow} aria-label={t.rate.hideNow} onClick={policy.hideRateChangeForNow}>
                    <Icon icon={X} size={18} />
                  </button>
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      {!valuesUnknown && (
        <section>
          <div className="view-head">
            <h2>{o.grown}</h2>
            {grownReady && (
              <Segmented value={bridgePeriod} onChange={setBridgePeriod} ariaLabel={o.periodAria}
                options={[{ v: 'ytd', label: t.insights.ytd }, { v: '12m', label: t.insights.m12 }, { v: 'all', label: t.insights.all }]} />
            )}
          </div>
          {!grownReady ? <p className="view-soft">{t.insights.empty}</p> : (
            <>
              <p className="grown">
                <b className={bridge.total_gain < 0 ? 'is-neg' : ''}>{M(bridge.total_gain, true)}</b>{' '}
                <span className="view-soft">{t.page.bridge[bridgePeriod]}</span>
              </p>
              <div className="grown-bar" aria-hidden="true">
                <i className={'is-paid' + (bridge.amortization_gain < 0 ? ' is-neg' : '')} style={{ flexGrow: Math.abs(bridge.amortization_gain) }} />
                <i className={'is-value' + (bridge.appreciation_gain < 0 ? ' is-neg' : '')} style={{ flexGrow: Math.abs(bridge.appreciation_gain) }} />
              </div>
              <p className="key">
                <span><i className={'is-paid' + (bridge.amortization_gain < 0 ? ' is-neg' : '')} />{t.insights.amortisation} <b>{M(bridge.amortization_gain, true)}</b></span>
                <span><i className={'is-value' + (bridge.appreciation_gain < 0 ? ' is-neg' : '')} />{t.insights.appreciation} <b>{M(bridge.appreciation_gain, true)}</b></span>
              </p>
            </>
          )}
          <div className="figs">
            <button type="button" className="fig" aria-haspopup="dialog" onClick={() => onExplain('paid')}>
              <small>{o.paid}</small><b>{hasPurchase ? M(costBasisEq) : '—'}</b>
            </button>
            {grownReady && (
              <button type="button" className="fig" aria-haspopup="dialog" onClick={() => onExplain('interest')}>
                <small>{o.interest[bridgePeriod]}</small><b>{M(interest)}</b>
              </button>
            )}
            {blended > 0 && (
              <button type="button" className="fig" aria-haspopup="dialog" onClick={() => onExplain('rate')}>
                <small>{t.insights.blended}</small><b>{P(blended)}</b>
              </button>
            )}
            {grownReady && krav.has_value && (
              <button type="button" className="fig" aria-haspopup="dialog" onClick={() => onExplain('req')}>
                <small>{t.insights.amortReq}</small><b>{krav.exempt ? o.noRequirement : o.requirement(krav.required_pct)}</b>
              </button>
            )}
          </div>
        </section>
      )}

      {!valuesUnknown && (
        <section>
          <div className="view-head">
            <h2>{t.chart.title}</h2>
            {valuations.length > 0 && timeline.length >= 2 && (
              <button type="button" className="link-btn" aria-haspopup="dialog" onClick={() => onExplain('table')}>{o.asTable}</button>
            )}
          </div>
          {valuations.length === 0 ? (
            <div className="view-empty">
              <p>{t.chart.empty}</p>
              <button type="button" className="btn-quiet" onClick={() => onOpenValuation(null)}>{t.dash.addValue}</button>
            </div>
          ) : (
            <div className="chart-wrap">
              {timeline.length >= 2
                ? <EquityStackChart data={chartData}
                    mineLabel={t.chart.mine(ownerName(me)) + (mappedSlot ? t.chart.selfSuffix : '')} partnerLabel={t.chart.partner(ownerName(other))}
                    bankLabel={t.chart.bank} formatMoney={fmtMoney} />
                : <p className="chart-empty">{t.chart.needMore}</p>}
            </div>
          )}
        </section>
      )}
    </>
  )
}
