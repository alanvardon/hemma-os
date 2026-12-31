import { ChevronRight, Percent } from 'lucide-react'
import AmountCell from '../../components/AmountCell'
import AmountSlider from '../../components/AmountSlider'
import BestButton from '../../components/BestButton'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { useGlide } from '../../components/useGlide'
import type { KonsultInputs } from '../../lib/konsult'
import { churchFee } from '../../lib/municipal-fees'
import { kommunTax } from '../../lib/municipal-tax'
import { higherDeductionAge } from '../../lib/swedish-tax'
import { m } from '../Konsultkalkyl.messages'
import HundredCoins from './HundredCoins'
import { kr, M, num, pct } from './shared'
import type { ViewProps } from './types'
import YearOfWeeks from './YearOfWeeks'

/** What the price and the time give, and where the money goes. */
export default function CalcView({ inputs, result: r, best, year, taxYear, example, jump, explain, figure, onEdit, onUse, onRates, onGuide }: ViewProps & {
  /** The income year of the figures. */
  year: number
  taxYear: number
  example: boolean
}) {
  const messages = useMessages(m)
  const t = messages.calc, more = messages.more
  const { grossSalaryMonthly: gross, lonevaxlingMonthly: pension } = inputs
  const kept = r.retainedProfit / 12
  const kommun = kommunTax(inputs.kommun, taxYear)
  const rateAt = useGlide(inputs.rate, jump), holidayAt = useGlide(inputs.holidayWeeks, jump), sickAt = useGlide(inputs.sickWeeks, jump), grossAt = useGlide(gross, jump)
  const weeks = { unit: t.week, decimals: true, say: (value: number) => t.weeks(num(value)), least: 12, round: 4, step: 1, max: 52 }
  const row = (label: string, hint: string, key: 'hoursPerWeek' | 'weeksPerYear' | 'lonevaxlingMonthly' | 'otherCostMonthly', unit?: string, max?: number) => (
    <div className="setting-row">
      <span><b>{label}</b><small>{hint}</small></span>
      <AmountCell label={label} unit={unit} decimals={!!unit} max={max} value={inputs[key]} onChange={(value) => onEdit({ [key]: value } as Partial<KonsultInputs>)} />
    </div>
  )
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      {example && <section><p className="view-note">{messages.example}</p></section>}
      <section>
        <div className="view-pair kk-pair">
          <div className="view-result">
            <h2 className="view-soft">{t.heading}</h2>
            <p className="big kk-figure" ref={figure} data-testid="pocket">{M(r.totalNetIncome / 12)}<FigureChange value={r.totalNetIncome / 12} format={kr} /></p>
            <p className="kk-says">
              {r.billableHours > 0 ? t.billed(num(r.billableHours), kr(r.revenue)) : t.noWork}{' '}
              <span className={kept <= -0.5 ? 'is-warn' : undefined}>{kept <= -0.5 ? t.missing(kr(-kept)) : kept < 0.5 ? t.keptNone : t.kept(kr(kept))}</span>
            </p>
            <HundredCoins result={r} />
          </div>
          <div className="view-sliders">
            <AmountSlider label={t.rate} unit="kr/h" value={inputs.rate} drawn={rateAt} onChange={(rate) => onEdit({ rate })} least={2_000} round={500} step={10}>
              <p>{t.rateText(kr(r.revenue / 12))}</p>
            </AmountSlider>
            <AmountSlider {...weeks} label={t.holiday} value={inputs.holidayWeeks} drawn={holidayAt} onChange={(holidayWeeks) => onEdit({ holidayWeeks })}>
              <p>{t.holidayText}</p>
            </AmountSlider>
            <AmountSlider {...weeks} label={t.sick} value={inputs.sickWeeks} drawn={sickAt} onChange={(sickWeeks) => onEdit({ sickWeeks })}>
              <p>{t.sickText}</p>
            </AmountSlider>
            <YearOfWeeks weeksPerYear={inputs.weeksPerYear} holidayWeeks={inputs.holidayWeeks} sickWeeks={inputs.sickWeeks} billableWeeks={r.billableWeeks} />
            <AmountSlider label={t.salary} value={gross} drawn={grossAt} onChange={(grossSalaryMonthly) => onEdit({ grossSalaryMonthly })} least={120_000} round={10_000} step={500}>
              <p>{t.salaryText(kr(r.totalSalaryCost / 12))}</p>
              <div className="best-row">
                {best && <BestButton choose={messages.best.choose(kr(best.amount))} chosenText={messages.best.chosen} chosen={gross === best.amount} onUse={() => onUse(best.amount)} />}
                <p>{best ? (kept <= -0.5 ? messages.best.afford : messages.best.gives)(kr(best.pocket)) : messages.best.none}</p>
              </div>
            </AmountSlider>
            {explain && (
              <Why text={t.whyText} rows={[
                { label: t.whyWeeks, value: num(r.billableWeeks) },
                { label: t.whyHours, value: num(r.billableHours) },
                { label: t.whyBilled, value: M(r.revenue) },
                { label: t.whyPocket, value: M(r.totalNetIncome) },
                { label: t.whyMonth, value: M(r.totalNetIncome / 12), total: true },
              ]} />
            )}
          </div>
        </div>
      </section>
      <section>
        <div className="view-head"><h2>{more.title}</h2></div>
        <div className="kk-settings">
          {row(more.hours, more.hoursText, 'hoursPerWeek', more.hourUnit, 168)}
          {row(more.weeks, more.weeksText, 'weeksPerYear', t.week, 53)}
          {row(more.pension, pension > gross ? more.pensionAll(kr(gross)) : more.pensionText, 'lonevaxlingMonthly')}
          {row(more.costs, more.costsText, 'otherCostMonthly')}
        </div>
      </section>
      <section>
        <div className="lines">
          <button type="button" className="line is-button" aria-haspopup="dialog" onClick={onRates}>
            <span className="view-round" aria-hidden="true"><Icon icon={Percent} size={20} /></span>
            <span className="line-text"><b>{messages.rates.line}</b><small>{kommun?.name ?? messages.rates.municipal} {pct(inputs.municipalTaxPct, 2)} · {messages.rates.corporate} {pct(inputs.corporateTaxPct, 2)}{!kommun ? ` · ${messages.rates.choose}` : churchFee(inputs, taxYear)?.pct === null && ` · ${messages.rates.chooseParish}`}</small></span>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
          </button>
        </div>
        <p className="kk-foot">{messages.foot(year, higherDeductionAge(year))}</p>
      </section>
    </>
  )
}
