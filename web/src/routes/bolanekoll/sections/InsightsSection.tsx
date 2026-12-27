import { useMemo } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { equityBridge, type LoanPart, type Mortgage, type MortgageSettings, type Payment, type Valuation } from '../../../lib/mortgage'
import { m as bk } from '../messages'
import { fmtMoney, M, P, periodFrom } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

export type BridgePeriod = 'ytd' | '12m' | 'all'

// Insights: what the equity growth came from, and the latest cost figures.
export default function InsightsSection({ figures, parts, payments, valuations, settings, activeMortgage, bridgePeriod, setBridgePeriod, onAskSurcharge }: {
  figures: MortgageFigures
  parts: LoanPart[]
  payments: Payment[]
  valuations: Valuation[]
  settings: MortgageSettings
  activeMortgage: Mortgage | null
  bridgePeriod: BridgePeriod
  setBridgePeriod: (period: BridgePeriod) => void
  onAskSurcharge: (agreement: Mortgage) => void
}) {
  const t = useMessages(bk)
  const { today, lastCost, blended, krav, interest, deduction } = figures

  const bridgeFrom = useMemo(() => {
    const from = periodFrom(bridgePeriod)
    if (from != null) return from
    const dates: string[] = []
    valuations.forEach(v => { if (v.date) dates.push(String(v.date)) })
    payments.forEach(p => { if (p.date) dates.push(String(p.date)) })
    dates.sort()
    return dates.length ? dates[0] : today
  }, [bridgePeriod, valuations, payments, today])
  const bridge = useMemo(() => equityBridge(parts, payments, valuations, bridgeFrom, today), [parts, payments, valuations, bridgeFrom, today])

  const insightsReady = parts.length > 0 && valuations.length > 0 && payments.length > 0

  const bridgeLabel = t.page.bridge[bridgePeriod]
  const wsum = Math.abs(bridge.amortization_gain) + Math.abs(bridge.appreciation_gain)
  const pa = wsum > 0 ? Math.round(Math.abs(bridge.amortization_gain) / wsum * 100) : 0

  return (
    <section className="card">
      <div className="card-head">
        <h2>{t.insights.title}</h2>
        <div className="card-actions">
          <Segmented value={bridgePeriod} onChange={setBridgePeriod}
            options={[{ v: 'ytd', label: t.insights.ytd }, { v: '12m', label: t.insights.m12 }, { v: 'all', label: t.insights.all }]} />
        </div>
      </div>
      {!insightsReady ? (
        <p className="insights-empty">{t.insights.empty}</p>
      ) : (
        <>
          <div className="bridge">
            <div className="bridge-head">
              <span className="bridge-title">{t.insights.bridgeTitle(bridgeLabel)}</span>
              <span className={'bridge-total' + (bridge.total_gain < 0 ? ' is-neg' : '')}>{M(bridge.total_gain, true)}</span>
            </div>
            <div className="bridge-bar">
              <span className={'bridge-seg is-amort' + (bridge.amortization_gain < 0 ? ' is-neg' : '')} style={{ width: pa + '%' }} />
              <span className={'bridge-seg is-appr' + (bridge.appreciation_gain < 0 ? ' is-neg' : '')} style={{ width: (100 - pa) + '%' }} />
            </div>
            <div className="bridge-legend">
              <span className="bridge-key"><span className="bridge-dot is-amort" />{t.insights.amortisation} <b>{M(bridge.amortization_gain, true)}</b></span>
              <span className="bridge-key"><span className="bridge-dot is-appr" />{t.insights.appreciation} <b>{M(bridge.appreciation_gain, true)}</b></span>
            </div>
          </div>
          <div className="metric-row">
            {lastCost && <div className="metric-chip"><span className="metric-label">{settings.ranteavdrag ? t.insights.latestNet : t.insights.latest}</span><span className="metric-val">{M(lastCost.net)}</span></div>}
            {blended > 0 && <div className="metric-chip is-accent"><span className="metric-label">{t.insights.blended}</span><span className="metric-val">{P(blended)}</span></div>}
            {krav.has_value && <div className="metric-chip"><span className="metric-label">{t.insights.amortReq}</span><span className="metric-val">{krav.exempt ? t.insights.amortExempt : <>{krav.required_pct + ' % · '}<span className="nobr">{fmtMoney(krav.required_annual) + t.insights.perYear}</span></>}</span>{krav.surcharge === 'unanswered' && activeMortgage && <button type="button" className="link-btn krav-ask" onClick={() => onAskSurcharge(activeMortgage)}>{t.surcharge.ask}</button>}</div>}
            <div className="metric-chip"><span className="metric-label">{t.insights.interestPaid}</span><span className="metric-val">{M(interest, false, true)}</span></div>
            {settings.ranteavdrag && <div className="metric-chip"><span className="metric-label">{t.insights.deduction}</span><span className="metric-val">{M(deduction, false, true)}</span></div>}
          </div>
        </>
      )}
    </section>
  )
}
