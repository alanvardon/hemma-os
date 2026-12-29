import { useCallback, useState } from 'react'
import { ChevronRight, List } from 'lucide-react'
import AmountSlider from '../../components/AmountSlider'
import DragCurve from '../../components/DragCurve'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import Segmented from '../../components/Segmented'
import { usePointedPile } from '../../components/usePointedPile'
import { stressAt } from '../../lib/calc'
import { monthParts, type MonthPart } from '../../lib/home-purchase'
import { m } from '../Bostadskalkyl.messages'
import Deposit from './Deposit'
import House, { type HousePart } from './House'
import NowCompare from './NowCompare'
import OverTime, { type Lump } from './OverTime'
import { bankName, Key, kr, M, MonthBar, PART_COLOR, pct, type OpenFigures, type Shown } from './shared'
import type { TodaysCosts } from './useTodaysCosts'

/** The interest rates that can be tried. */
const RATE_MIN = 0.5
const RATE_MAX = 12

/** What the home costs each month, and what would change it. */
export default function MonthView({ shown, costs, lumps, explain, figure, onGuide, onRunning, onPayoff, onFigures, onRate }: {
  shown: Shown
  costs: TodaysCosts
  lumps: readonly Lump[]
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onGuide: () => void
  onRunning: () => void
  onPayoff: () => void
  onFigures: OpenFigures
  /** The rate that was tried becomes the home's own. */
  onRate: (bank: 'a' | 'b', rate: number) => void
}) {
  const messages = useMessages(m)
  const t = messages.month
  const r = messages.rate
  const { inputs, constants, figures: f, setField } = shown
  // Only for looking: the homes are always compared with the first bank.
  const [bank, setBank] = useState<'a' | 'b'>('a')
  const [tried, setTried] = useState<number | null>(null)
  const it = bank === 'a' ? f.bankA : f.bankB
  const rate = bank === 'a' ? inputs.interestRateA : inputs.interestRateB
  const name = bankName(inputs, bank)
  const parts = monthParts(it)
  const top = Math.max(1, parts.reduce((sum, part) => sum + Math.max(0, part.amount), 0))
  const pointedPart = usePointedPile<MonthPart>()
  const pointedHome = usePointedPile<HousePart>()
  const sayPart = (key: MonthPart, amount: number, share: number) => [messages.parts[key], messages.partOf(kr(amount), pct(share * 100, 0))] as const
  const required = f.requiredAmortRate
  const tooLittle = inputs.amortRate < required

  const cost = useCallback((one: number) => stressAt(inputs, one, constants).total, [inputs, constants])
  const at = tried ?? rate
  const then = stressAt(inputs, at, constants)
  const change = then.total - it.total
  const chooseBank = (one: 'a' | 'b') => { setBank(one); setTried(null) }
  const banks = <Segmented small ariaLabel={r.bank} value={bank} onChange={chooseBank} options={[{ v: 'a', label: bankName(inputs, 'a') }, { v: 'b', label: bankName(inputs, 'b') }]} />

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      <section>
        <div className="view-pair">
          <div className="view-sliders">
            <AmountSlider label={t.price} value={inputs.newPrice} onChange={(value) => setField('newPrice', value)} least={8_000_000} round={1_000_000} step={25_000}><p>{t.loan(kr(f.loanAmount))}</p></AmountSlider>
            <Deposit shown={shown} />
            <AmountSlider label={t.drift} value={inputs.driftkostnad} onChange={(value) => setField('driftkostnad', value)} least={10_000} round={2_000} step={100}>
              <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onRunning}><Icon icon={List} size={16} />{t.itemise}</button>
            </AmountSlider>
          </div>
          <div className="view-result">
            {banks}
            <h2 className="view-soft">{t.toPay}</h2>
            <p className="big bo-figure" ref={figure}>{M(it.total)}<FigureChange value={it.total} format={kr} /></p>
            <p className="view-soft">{t.after(kr(it.effective))}</p>
          </div>
          <div className="bo-drawn-home" {...pointedHome.names}>
            <House price={inputs.newPrice} own={f.equityShare / 100} drift={inputs.driftkostnad} label={t.house(pct(f.equityShare))}
              lit={pointedHome.lit} onAim={pointedHome.coins.onAim} say={(part) => part === 'own'
                ? [t.ownYou, `${kr(Math.max(0, inputs.newPrice - f.loanAmount))} · ${pct(f.equityShare)}`]
                : [t.ownBank, `${kr(f.loanAmount)} · ${pct(100 - f.equityShare)}`]} />
            <Key lit={pointedHome.lit} items={[{ id: 'own', label: t.ownYou, value: pct(f.equityShare), color: 'var(--accent)' }, { id: 'bank', label: t.ownBank, value: M(f.loanAmount), color: 'var(--accent-faint)' }]} />
          </div>
        </div>
        <div className="bo-parts">
          <div className="bo-parts-drawn" {...pointedPart.names}>
            <MonthBar parts={parts} most={top} lit={pointedPart.lit} say={sayPart} />
            <Key lit={pointedPart.lit} items={parts.map((part) => ({ id: part.key, label: messages.parts[part.key], value: M(part.amount), color: PART_COLOR[part.key] }))} />
          </div>
          <p className="bo-say">
            {t.borrow(kr(f.loanAmount), pct(f.ltv))} {required > 0 ? t.mustPay(pct(required)) : t.mustNot}
            {tooLittle && <> <span className="is-warn">{t.tooLittle(pct(inputs.amortRate))}</span> <button type="button" className="link-btn" onClick={() => setField('amortRate', required)}>{t.useMin(pct(required))}</button></>}
          </p>
          {bank === 'b' && <p className="view-soft view-small">{t.bankNote(bankName(inputs, 'a'))}</p>}
          {explain && (
            <Why text={t.whyText} rows={[
              { label: `${t.whyInterest}, ${pct(rate, 3)}`, value: M(it.interest) },
              { label: `${messages.parts.amort}, ${t.perYear(pct(inputs.amortRate, 3))}`, value: M(it.amort) },
              { label: messages.parts.drift, value: M(it.drift) },
              { label: messages.parts.fee, value: M(it.tax) },
              { label: t.whyTotal, value: M(it.total), total: true },
              { label: t.whyRelief, value: M(-it.relief / 12) },
              { label: r.after, value: M(it.effective) },
            ]} />
          )}
        </div>
      </section>

      <section>
        <div className="view-head"><div><h2>{r.title}</h2><p className="view-soft">{name} · {r.sub}</p></div>{banks}</div>
        <DragCurve value={at} min={RATE_MIN} max={RATE_MAX} step={0.01} arrow={0.1} page={1} pieces={46} amount={cost} format={kr} ends={[pct(RATE_MIN), pct(RATE_MAX)]}
          mark={{ at: rate, text: r.now(pct(rate, 2)) }} label={r.aria} valueText={r.value(pct(at, 2), kr(then.total))} onChange={setTried} />
        <div className="bo-tried">
          {/* Plain figures: rolling ones can't be read while the point is dragged. */}
          <dl className="bo-numbers">
            <div><dt>{r.rate}</dt><dd>{pct(at, 2)}</dd></div>
            <div><dt>{r.interest}</dt><dd>{kr(then.monthlyInterest)}</dd></div>
            <div><dt>{r.total}</dt><dd>{kr(then.total)}</dd></div>
            <div><dt>{r.after}</dt><dd>{kr(then.afterRelief)}</dd></div>
          </dl>
          <p>
            {Math.abs(change) < 0.5 ? r.same : change > 0 ? r.more(kr(change)) : r.less(kr(-change))}
            {at !== rate && <> <button type="button" className="link-btn" onClick={() => { onRate(bank, at); setTried(null) }}>{r.use(pct(at, 2))}</button></>}
          </p>
        </div>
      </section>

      <NowCompare shown={shown} costs={costs} />
      <OverTime shown={shown} lumps={lumps} onPayoff={onPayoff} />
      <Salary shown={shown} />

      <section>
        <div className="lines">
          <button type="button" className="line is-button" aria-haspopup="dialog" onClick={() => onFigures('month')}>
            <span className="line-text"><b>{messages.home.figures}</b><small>{messages.figures.amortRate}, {messages.figures.income.toLowerCase()}, {messages.figures.propertyTax.toLowerCase()}</small></span>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
          </button>
        </div>
      </section>
    </>
  )
}

/** What the household has to earn for the home to be a fair part of it. */
function Salary({ shown: { inputs, figures: f, setField } }: { shown: Shown }) {
  const t = useMessages(m).salary
  return (
    <section>
      <div className="view-head"><h2>{t.title}</h2></div>
      <div className="view-pair">
        <div className="view-sliders">
          <AmountSlider percent label={t.share} value={inputs.affordThreshold} onChange={(value) => setField('affordThreshold', value)} least={60} round={10} step={1} min={1} max={100} bad={t.bad} />
          <label className="bo-switch">
            <span><b>{t.relief}</b><small>{t.reliefHint}</small></span>
            <input type="checkbox" role="switch" checked={inputs.ranteavdrag} onChange={(event) => setField('ranteavdrag', event.target.checked)} />
          </label>
        </div>
        <div className="view-result">
          <h3 className="view-soft">{t.need}</h3>
          <p className="big is-middle">{inputs.affordThreshold > 0 ? M(f.reqSalaryMonthly) : '–'}</p>
          <p className="view-soft">{t.text(pct(inputs.affordThreshold))}</p>
        </div>
      </div>
    </section>
  )
}
