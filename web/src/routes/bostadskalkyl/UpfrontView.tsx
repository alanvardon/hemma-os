import { useEffect, useRef } from 'react'
import { ChevronRight, PiggyBank } from 'lucide-react'
import AmountSlider from '../../components/AmountSlider'
import DoneMark from '../../components/DoneMark'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import StepBars from '../../components/StepBars'
import { isBeforeTax } from '../../lib/calc'
import { upfrontSteps, type StepKey } from '../../lib/home-purchase'
import { boxOf, burst } from '../../lib/page-motion'
import { m } from '../Bostadskalkyl.messages'
import Deposit from './Deposit'
import { kr, M, pct, type FigurePart, type OpenFigures, type Shown } from './shared'

/** Where a step is changed. The savings have their own panel. */
const PLACE: Record<Exclude<StepKey, 'savings' | 'left'>, readonly [FigurePart, Parameters<OpenFigures>[1]]> = {
  sale: ['sale', 'salePrice'], mortgage: ['sale', 'currentMortgage'], moving: ['sale', 'agentCost'], tax: ['sale', 'purchasePrice'], proceeds: ['sale', undefined],
  deposit: ['buy', 'deposit'], lagfart: ['buy', 'newPrice'], pantbrev: ['buy', 'existingPantbrev'],
}

const COLOR: Partial<Record<StepKey, string>> = { sale: 'var(--accent)', proceeds: 'var(--accent)', left: 'var(--accent)', savings: 'var(--accent-light)', deposit: 'var(--cat-7)' }

/** Whether the money is enough when the old home is sold and the new one bought. */
export default function UpfrontView({ shown, savings, explain, figure, onGuide, onSavings, onFigures }: {
  shown: Shown
  savings: number
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onGuide: () => void
  onSavings: () => void
  onFigures: OpenFigures
}) {
  const messages = useMessages(m)
  const t = messages.upfront
  const { inputs, constants, figures: f, setField } = shown
  const left = f.cashBalance + savings
  const short = left < 0
  // Enough for a down payment that is too small is not enough.
  const low = inputs.newPrice > 0 && f.depositPct < constants.minDownPaymentPct
  const done = !short && !low
  const beforeTax = isBeforeTax(inputs, f.sale)

  // The first time it becomes enough while somebody is looking.
  const mark = useRef<HTMLDivElement>(null)
  const was = useRef(done)
  const cheered = useRef(false)
  useEffect(() => {
    if (!was.current && done && !cheered.current) { cheered.current = true; burst(boxOf(mark.current), 22) }
    was.current = done
  }, [done])

  const steps = upfrontSteps(inputs, f, savings).map((step) => {
    const { key } = step
    const minus = key === 'left' && step.amount < 0
    return {
      ...step,
      label: minus ? t.steps.short : t.steps[key],
      color: minus ? 'var(--warn)' : COLOR[key] ?? 'var(--copper)',
      onOpen: key === 'left' ? undefined : key === 'savings' ? onSavings : () => onFigures(...PLACE[key]),
    }
  })
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      <section>
        <div className="view-pair">
          <div className="view-sliders">
            <AmountSlider label={t.sale} value={inputs.salePrice} onChange={(value) => setField('salePrice', value)} least={8_000_000} round={1_000_000} step={25_000}><p>{t.inHand(kr(f.netProceeds))}</p></AmountSlider>
            <Deposit shown={shown} />
          </div>
          <div className="view-result" data-testid="upfront-result">
            <h2 className="view-soft">{short ? t.short : t.left}</h2>
            <p className={'big bo-figure' + (short ? ' is-short' : '')} ref={figure}>{M(Math.abs(left))}<FigureChange value={left} format={kr} /></p>
            {savings !== 0 && <p className="view-soft">{t.withSavings(kr(savings))}</p>}
            {beforeTax && <p className="bo-before-tax">{messages.beforeTax}</p>}
            <div className="bo-enough" ref={mark}>
              {done ? <><DoneMark /><p>{left < 0.5 ? t.even : t.enough}</p></>
                : !short ? <p>{t.enoughLow}</p>
                : <><p>{t.shortHint}</p><button type="button" className="link-btn" aria-haspopup="dialog" onClick={onSavings}>{t.addSavings}</button></>}
            </div>
          </div>
        </div>
      </section>
      <section>
        <div className="view-head"><h2>{t.stepsTitle}</h2></div>
        <StepBars steps={steps} />
        {beforeTax && (
          <p className="view-note bo-tax-note">{t.taxUnknown} <button type="button" className="link-btn" aria-haspopup="dialog" onClick={() => onFigures('sale', 'purchasePrice')}>{t.taxAction}</button></p>
        )}
        {explain && (
          <Why text={t.whyText} rows={[
            { label: t.whyProceeds, value: M(f.netProceeds) },
            { label: t.steps.deposit, value: M(-inputs.deposit) },
            { label: t.whyLagfart(pct(constants.lagfartPct, 2)), value: M(-f.lagfart) },
            { label: t.whyPantbrev(pct(constants.pantbrevPct, 2)), value: M(-f.pantbrevCost) },
            { label: t.savings, value: M(savings) },
            { label: short ? t.steps.short : t.steps.left, value: M(left), total: true },
          ]} />
        )}
      </section>
      <section>
        <div className="lines">
          <button type="button" className="line is-button" aria-haspopup="dialog" onClick={onSavings}>
            <span className="view-round" aria-hidden="true"><Icon icon={PiggyBank} size={20} /></span>
            <span className="line-text"><b>{t.savings}</b><small>{t.savingsHint}</small></span>
            <span className="line-number"><b>{M(savings)}</b></span>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
          </button>
          <div className="line"><span className="line-text"><b>{t.needed}</b></span><span className="line-number"><b>{M(f.totalUpfront)}</b></span></div>
          <div className="line"><span className="line-text"><b>{t.loan}</b><small>{t.loanHint(pct(f.ltv))}</small></span><span className="line-number"><b>{M(f.loanAmount)}</b></span></div>
        </div>
      </section>
    </>
  )
}
