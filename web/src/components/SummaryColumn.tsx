import { HOME_SALE_TAX_PCT, isBeforeTax, type Inputs, type Figures, type Constants } from '../lib/calc'
import { Money, Percent } from './AnimatedNumber'
import ExpandableChartCard from './charts/ExpandableChartCard'
import ChartLegend from './charts/ChartLegend'
import AmortChartCard from './charts/AmortChartCard'
import EquityChart from './charts/EquityChart'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

interface Props {
  inputs: Inputs
  setField: <K extends keyof Inputs>(key: K, value: Inputs[K]) => void
  figures: Figures
  constants: Constants
  savingsTotal: number
  onOpenSavings: () => void
}

export default function SummaryColumn({ inputs: i, setField, figures: f, constants: c, savingsTotal, onOpenSavings }: Props) {
  // Phase 7: savings entries augment the cash surplus / shortfall.
  const totalBalance = f.cashBalance + savingsTotal
  const { summary: t, common } = useMessages(m)
  const beforeTax = isBeforeTax(i, f.sale)
  const pnlClass =
    totalBalance > 0
      ? 'sum-card sum-card-clickable pnl-positive'
      : totalBalance < 0
        ? 'sum-card sum-card-clickable pnl-negative'
        : 'sum-card sum-card-clickable'
  const equity = Math.min(Math.max(f.equityShare, 0), 100)
  const ltvColor =
    f.equityShare < c.minDownPaymentPct
      ? 'var(--warn)'
      : f.equityShare < c.minDownPaymentPct * 2
        ? 'var(--warn-light)'
        : 'var(--accent)'

  return (
    <div className="summary-col">
      <p className="summary-title">{t.title}</p>

      {/* Cash surplus / shortfall (P&L) — click to edit savings */}
      <div
        className={pnlClass}
        role="button"
        tabIndex={0}
        aria-label={t.editSavingsAria}
        onClick={onOpenSavings}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onOpenSavings()
          }
        }}
      >
        <div className="sum-card-title-row">
          <div className="sum-card-title">{t.cashBalance}</div>
          <span className="sum-card-hint">{t.editSavings}</span>
        </div>
        <div className={`sum-big ${totalBalance >= 0 ? 'positive' : 'negative'}`}>
          <Money value={totalBalance} signed rollIn />
        </div>
        {beforeTax && <div className="sum-card-subtitle">{common.beforeTax}</div>}
        <div className="sum-rows">
          <div className="sum-row">
            <span className="sum-row-label">{t.netFromSale}</span>
            <span className="sum-row-val">
              <Money value={f.netProceeds} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.lessUpfront}</span>
            <span className="sum-row-val">
              <Money value={f.totalUpfront} prefix="−" />
            </span>
          </div>
          {savingsTotal > 0 && (
            <div className="sum-row">
              <span className="sum-row-label">{t.savings}</span>
              <span className="sum-row-val positive">
                <Money value={savingsTotal} signed />
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Net from sale */}
      <div className="sum-card" data-testid="net-from-sale">
        <div className="sum-card-title">{t.netFromSale}</div>
        <div className={`sum-big ${f.netProceeds >= 0 ? 'positive' : 'negative'}`}>
          <Money value={f.netProceeds} />
        </div>
        {beforeTax && <div className="sum-card-subtitle">{common.beforeTax}</div>}
        <div className="sum-rows">
          <div className="sum-row">
            <span className="sum-row-label">{t.totalTakeaway}</span>
            <span className="sum-row-val">
              <Money value={f.totalTakeaway} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.lessAgentMoving}</span>
            <span className="sum-row-val">
              <Money value={i.agentCost + i.movingCost} prefix="−" />
            </span>
          </div>
          {f.sale.kind === 'gain' && (
            <div className="sum-row">
              <span className="sum-row-label">{t.saleTax(HOME_SALE_TAX_PCT)}</span>
              <span className="sum-row-val">
                <Money value={f.sale.tax} prefix={f.sale.tax > 0 ? '−' : undefined} />
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Total upfront needed */}
      <div className="sum-card">
        <div className="sum-card-title">{t.totalUpfront}</div>
        <div className="sum-big">
          <Money value={f.totalUpfront} />
        </div>
        <div className="sum-rows">
          <div className="sum-row">
            <span className="sum-row-label">{t.deposit}</span>
            <span className="sum-row-val">
              <Money value={i.deposit} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.lagfart}</span>
            <span className="sum-row-val">
              <Money value={f.lagfart} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.pantbrevCost}</span>
            <span className="sum-row-val">
              <Money value={f.pantbrevCost} />
            </span>
          </div>
        </div>
      </div>

      {/* New mortgage + equity bar */}
      <div className="sum-card">
        <div className="sum-card-title">{t.newMortgage}</div>
        <div className="sum-big">
          <Money value={f.loanAmount} />
        </div>
        <div className="ltv-bar-wrap">
          <div className="ltv-bar-bg">
            <div className="ltv-bar-fill" style={{ width: `${equity}%`, background: ltvColor }} />
          </div>
          <div className="ltv-labels">
            <span>
              {t.equity}{' '}
              <strong>
                <Percent value={f.equityShare} space locale="sv-SE" />
              </strong>
            </span>
            <span>{t.min(c.minDownPaymentPct)}</span>
          </div>
        </div>
      </div>

      {/* Payoff comparison + lump-sum / target-payoff planner */}
      <AmortChartCard inputs={i} />

      <hr className="sum-divider" />

      {/* Total monthly cost */}
      <div className="sum-card">
        <div className="sum-card-title">{t.totalMonthly}</div>
        <div className="sum-big">
          <Money value={f.totalMonthly} />
        </div>
        <div className="sum-rows">
          <div className="sum-row">
            <span className="sum-row-label">{t.interest}</span>
            <span className="sum-row-val">
              <Money value={f.bankA.interest} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.amortisation}</span>
            <span className="sum-row-val">
              <Money value={f.monthlyAmort} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.propertyTax}</span>
            <span className="sum-row-val">
              <Money value={f.taxMonthly} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.drift}</span>
            <span className="sum-row-val">
              <Money value={i.driftkostnad} />
            </span>
          </div>
        </div>
      </div>

      {/* Ränteavdrag */}
      <div className="sum-card">
        <div className="sum-card-title">{t.reliefTitle}</div>
        <div className="sum-big positive">
          <Money value={f.relief / 12} suffix={t.perMonth} />
        </div>
        <div className="sum-rows">
          <div className="sum-row">
            <span className="sum-row-label">{t.annualInterest}</span>
            <span className="sum-row-val">
              <Money value={f.bankA.annualInterest} suffix={t.perYear} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.backFromSkatteverket}</span>
            <span className="sum-row-val positive">
              <Money value={f.relief} suffix={t.perYear} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.effectiveMonthly}</span>
            <span className="sum-row-val">
              <Money value={f.effectiveMonthly} />
            </span>
          </div>
        </div>
      </div>

      <hr className="sum-divider" />

      {/* Affordability */}
      <div className="sum-card">
        <div className="sum-card-title">{t.affordability}</div>
        <div className="sum-big">
          <Money value={f.reqSalaryMonthly} suffix={t.perMonth} />
        </div>
        <div className="sum-card-subtitle">{t.salaryNeeded}</div>
        <div className="sum-rows" style={{ marginTop: '0.5rem' }}>
          <div className="sum-row afford-row" style={{ borderTop: 'none', paddingTop: 6 }}>
            <span className="sum-row-label">{t.threshold}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <input
                type="number"
                className="afford-input"
                value={i.affordThreshold}
                min={1}
                max={100}
                step={1}
                onChange={(e) => setField('affordThreshold', parseInt(e.target.value, 10) || 0)}
                aria-label={t.thresholdAria}
              />
              <span className="afford-unit">{t.ofGross}</span>
            </span>
          </div>
          <div className="sum-row afford-row" style={{ paddingTop: 6 }}>
            <span className="sum-row-label">{t.includeRelief}</span>
            <label className="toggle" style={{ marginLeft: 'auto' }}>
              <input
                type="checkbox"
                checked={i.ranteavdrag}
                onChange={(e) => setField('ranteavdrag', e.target.checked)}
                aria-label={t.includeReliefAria}
              />
              <span className="toggle-slider" />
            </label>
          </div>
        </div>
      </div>

      {/* Equity projection */}
      <div className="sum-card">
        <div className="sum-card-title">{t.equity10}</div>
        <div className="sum-big positive">
          <Money value={f.equity.y10} />
        </div>
        <div className="sum-rows">
          <div className="sum-row">
            <span className="sum-row-label">{t.equityAt(5)}</span>
            <span className="sum-row-val">
              <Money value={f.equity.y5} />
            </span>
          </div>
          <div className="sum-row">
            <span className="sum-row-label">{t.equityAt(20)}</span>
            <span className="sum-row-val">
              <Money value={f.equity.y20} />
            </span>
          </div>
        </div>
      </div>

      {/* Equity growth chart */}
      <ExpandableChartCard
        title={t.equityGrowth}
        subtitle={t.equityGrowthSub}
        preview={<EquityChart inputs={i} compact />}
      >
        <div className="chart-overlay-chart">
          <EquityChart inputs={i} />
        </div>
        <ChartLegend items={[{ label: t.equityLegend, token: 'accent' }]} />
      </ExpandableChartCard>
    </div>
  )
}
