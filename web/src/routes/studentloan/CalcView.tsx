import { Check, ChevronRight, SlidersHorizontal } from 'lucide-react'
import AmountSlider from '../../components/AmountSlider'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { useGlide } from '../../components/useGlide'
import { usePointedPile } from '../../components/usePointedPile'
import type { StudentLoanInputs } from '../../lib/studentloan'
import { m } from '../StudentLoan.messages'
import PayWhen from './PayWhen'
import Scale, { type Side } from './Scale'
import { gbp, kr, P, pct, rate, wayText } from './shared'
import Tips from './Tips'
import type { ViewProps } from './types'

/** Which is cheapest, by how much and why, and what it would take to change that. */
export default function CalcView({ inputs, result: r, years, best, at, example, jump, explain, figure, onEdit, onAt, onTry, onRules, onGuide }: ViewProps & {
  example: boolean
  /** Changes when a button set the values, and the handles glide. */
  jump: number
  onEdit: (change: Partial<StudentLoanInputs>) => void
  onAt: (at: number) => void
  onTry: (change: Partial<StudentLoanInputs>, message: string) => void
  onRules: () => void
}) {
  const messages = useMessages(m)
  const t = messages.calc
  const fx = inputs.fx_sek_per_gbp
  const balanceAt = useGlide(inputs.balance_gbp, jump), incomeAt = useGlide(inputs.income_sek, jump), earnsAt = useGlide(inputs.opportunity_rate_pct, jump), stressAt = useGlide(inputs.rate_stress, jump)
  const pointed = usePointedPile<Side>()
  const set = (key: 'balance_gbp' | 'income_sek' | 'opportunity_rate_pct' | 'rate_stress') => (value: number) => onEdit({ [key]: value })

  const passed = years.length === 0, nothing = !passed && inputs.balance_gbp <= 0
  const last = years.at(-1), other = best.way === 'later' ? years[best.at] : years[0]
  // The year that the monthly payments end the loan, when they do.
  const paidOff = r.cleared_month_index === null ? null : inputs.current_year + Math.floor(r.cleared_month_index / 12)
  const same = best.gain < 0.5
  const why = !last ? '' : best.way === 'run'
    ? paidOff === null ? t.why.runWritten(gbp(last.writtenOff), r.writeoff_year) : t.why.runCleared(paidOff)
    : paidOff === null ? t.why.nowWritten(gbp(last.writtenOff), r.writeoff_year) : t.why.nowCleared(paidOff)

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      {example && <section><p className="view-note">{messages.example}</p></section>}
      <section>
        <div className="view-pair sl-pair">
          <div className="view-result">
            {passed || nothing || !last ? (<>
              <h2 className="view-soft">{messages.toolName}</h2>
              <p className="big sl-answer" ref={figure} data-testid="answer">{passed ? t.passed : t.nothing}</p>
              <p className="sl-says">{passed ? t.passedText(inputs.first_due_year, r.writeoff_year) : t.nothingText}</p>
            </>) : (<>
              <h2 className="view-soft">{t.heading}</h2>
              {/* The key lets the words come in again when they are other words. */}
              <p className="big sl-answer" ref={figure} data-testid="answer"><span key={best.way}>{wayText(messages.ways, best.way, other.year)}</span></p>
              {same ? <p className="sl-gain">{t.same}</p> : (
                <p className="sl-gain"><b data-testid="gain">{P(best.gain)}<FigureChange value={best.gain} format={gbp} /></b> {t.gain[best.way === 'run' ? 'run' : 'now']}<small>{t.gainKr(kr(best.gain * fx))}</small></p>
              )}
              <p className="sl-says">{same ? '' : why}</p>
              <div className="sl-weigh" {...pointed.names}>
                <Scale run={last.pv} now={other.pv} lit={pointed.lit} tag={(side, coin) => {
                  const [mine, theirs] = side === 'run' ? [last.pv, other.pv] : [other.pv, last.pv]
                  const apart = Math.round(mine - theirs)
                  return [gbp(mine), Math.abs(apart) < 1 ? t.scale.even : apart > 0 ? t.scale.more(gbp(apart)) : t.scale.less(gbp(-apart)), t.scale.coin(gbp(Math.round(coin / 10) * 10))]
                }} />
                <ul className={'sl-sides' + (pointed.lit ? ' is-lit' : '')}>
                  {([['run', messages.names.run, paidOff === null ? t.scale.writtenOff(r.writeoff_year) : t.scale.cleared(paidOff), last.pv], ['now', best.way === 'later' ? messages.names.later(other.year) : messages.names.now, t.scale.now, other.pv]] as const).map(([side, name, hint, cost]) => (
                    <li key={side} data-side={side} data-pile={side} className={[!same && (best.way === 'run') === (side === 'run') && 'is-best', pointed.lit === side && 'is-on'].filter(Boolean).join(' ') || undefined}>
                      <span>{name}</span><b>{P(cost)}</b><small>{hint}</small>
                      <em>{!same && (best.way === 'run') === (side === 'run') && <><Icon icon={Check} size={15} />{t.scale.cheapest}</>}</em>
                    </li>
                  ))}
                </ul>
              </div>
              <p className="view-soft view-small sl-hint">{t.scale.hint}</p>
            </>)}
          </div>
          <div className="view-sliders">
            <AmountSlider label={t.balance} unit="£" say={gbp} value={inputs.balance_gbp} drawn={balanceAt} onChange={set('balance_gbp')} least={40_000} round={10_000} step={500}>
              <p>{t.balanceText(kr(inputs.balance_gbp * fx))}</p>
            </AmountSlider>
            <AmountSlider label={t.income} value={inputs.income_sek} drawn={incomeAt} onChange={set('income_sek')} least={1_000_000} round={100_000} step={10_000}>
              <p>{passed || nothing ? '' : r.monthly_repayment_gbp > 0 ? t.pays(gbp(r.monthly_repayment_gbp), kr(r.monthly_repayment_gbp * fx)) : t.paysNone(gbp(inputs.se_threshold_gbp))}</p>
            </AmountSlider>
            <AmountSlider percent label={t.earns} value={inputs.opportunity_rate_pct} drawn={earnsAt} onChange={set('opportunity_rate_pct')} least={8} round={2} step={0.1}>
              <p>{t.earnsText}</p>
            </AmountSlider>
            <AmountSlider percent label={t.stress} value={inputs.rate_stress} drawn={stressAt} onChange={set('rate_stress')} least={5} round={1} step={0.1}>
              <p>{t.stressText(pct(inputs.interest_rate, 2), pct(inputs.interest_rate + inputs.rate_stress, 2))}</p>
            </AmountSlider>
            {explain && last && !nothing && (
              <Why text={t.whyText} rows={[
                { label: t.whyIn(last.year), value: P(last.nominal) },
                { label: t.whyToday, value: P(last.pv) },
                { label: t.whyNow, value: P(r.pay_off_now.pv_gbp) },
                { label: t.whyDiff, value: P(Math.abs(last.pv - r.pay_off_now.pv_gbp)), total: true },
              ]} />
            )}
          </div>
        </div>
      </section>
      {last && !nothing && <PayWhen inputs={inputs} years={years} best={best} at={at} onAt={onAt} />}
      {last && !nothing && <Tips inputs={inputs} onTry={onTry} />}
      <section>
        <div className="lines">
          <button type="button" className="line is-button" aria-haspopup="dialog" onClick={onRules}>
            <span className="view-round" aria-hidden="true"><Icon icon={SlidersHorizontal} size={20} /></span>
            <span className="line-text"><b>{messages.rules.line}</b><small>{messages.rules.sum(r.writeoff_year, pct(inputs.interest_rate, 2), rate(fx))}</small></span>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
          </button>
        </div>
        <p className="sl-foot">{messages.foot}</p>
      </section>
    </>
  )
}
