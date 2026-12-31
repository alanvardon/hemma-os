import { useMemo, useState } from 'react'
import { Check, ChevronRight, Info, Percent, TriangleAlert } from 'lucide-react'
import AmountSlider from '../../components/AmountSlider'
import BestButton from '../../components/BestButton'
import { Num } from '../../components/AnimatedNumber'
import DragCurve from '../../components/DragCurve'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { useGlide } from '../../components/useGlide'
import { sliderEnd } from '../../lib/drawn-figures'
import type { LonevaxlingInputs, LonevaxlingResult } from '../../lib/lonevaxling'
import { bestSacrifice, monthlyGain, sacrificeEnd } from '../../lib/lonevaxling-view'
import { churchFee } from '../../lib/municipal-fees'
import { kommunTax } from '../../lib/municipal-tax'
import { higherDeductionAge, type TaxFigures } from '../../lib/swedish-tax'
import { m } from '../Lonevaxling.messages'
import PurseAndJar from './PurseAndJar'
import { kr, M, pct } from './shared'
import { notesFor } from './warnings'

const ICONS = { good: Check, warn: TriangleAlert, info: Info }

/** What a swap gives, and what other amounts, salaries and taxes would. */
export default function CalcView({ inputs, result: r, figures, year, taxYear, example, jump, explain, figure, onEdit, onUse, onLater, onRates, onGuide }: {
  inputs: LonevaxlingInputs
  result: LonevaxlingResult
  figures: TaxFigures
  /** The income year of `figures`. */
  year: number
  taxYear: number
  example: boolean
  /** Changes when a button set the values, and the handles glide. */
  jump: number
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onEdit: (change: Partial<LonevaxlingInputs>) => void
  /** The best amount is taken. */
  onUse: (amount: number) => void
  /** The tax of the kommun is taken as the tax later. */
  onLater: (ratePct: number) => void
  onRates: () => void
  onGuide: () => void
}) {
  const messages = useMessages(m)
  const t = messages.calc, c = messages.curve
  const { sacrificeMonthly: swap, grossSalaryMonthly: gross } = inputs
  const swapped = r.sacrifice / 12
  const gives = r.netGivenUp > 0
  const over = gross - r.ceilingMonthly
  const most = r.suggestedSacrifice
  const tooMuch = r.eligible && r.flags.overSacrificed

  // How far the amounts go. What is swapped when the page opens has room above it.
  const [start] = useState(() => sliderEnd(swapped, 1_000, 500))
  const end = Math.max(sacrificeEnd(r), Math.min(start, gross), swapped)
  const { grossSalaryMonthly, upliftPct, withdrawalTaxPct, municipalTaxPct } = inputs
  const gain = useMemo(
    () => monthlyGain({ grossSalaryMonthly, upliftPct, withdrawalTaxPct, municipalTaxPct, sacrificeMonthly: 0 }, figures),
    [grossSalaryMonthly, upliftPct, withdrawalTaxPct, municipalTaxPct, figures])
  const won = r.netBenefit / 12
  const share = Math.round(r.leveragePct)

  const best = useMemo(
    () => bestSacrifice({ grossSalaryMonthly, upliftPct, withdrawalTaxPct, municipalTaxPct, sacrificeMonthly: 0 }, figures),
    [grossSalaryMonthly, upliftPct, withdrawalTaxPct, municipalTaxPct, figures])
  const kommun = kommunTax(inputs.kommun, taxYear)
  // The fees are paid on a pension too. In whole hundredths, as the rate is written.
  const laterRate = kommun && Math.round((kommun.ratePct + figures.burialPct + figures.churchPct) * 100) / 100
  const takeBest = best && <BestButton choose={messages.best.choose(kr(best.amount))} chosenText={messages.best.chosen} chosen={swap === best.amount} onUse={() => onUse(best.amount)} />
  const grossAt = useGlide(gross, jump), swapAt = useGlide(swap, jump), laterAt = useGlide(withdrawalTaxPct, jump)
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      {example && <section><p className="view-note">{messages.example}</p></section>}
      <section>
        <div className="view-pair lv-pair">
          <div className="view-result">
            <h2 className="view-soft">{t.heading}</h2>
            <p className={'big lv-figure' + (gives && share < 0 ? ' is-less' : '')} ref={figure} data-testid="per-hundred">
              {gives ? <><Num value={r.leverage * 100} suffix={'\u00a0kr'} /><FigureChange value={r.leverage * 100} format={kr} /></> : '–'}
            </p>
            <p className="lv-share">{!gives ? t.none : share > 0 ? t.more(pct(share)) : share < 0 ? t.less(pct(-share)) : t.same}</p>
          </div>
          <div className="lv-drawing">
            <PurseAndJar leverage={r.leverage} amount={swapped} empty={!gives} />
            <div className="lv-trade">
              <p data-testid="pocket"><b>{M(r.netGivenUp / 12)}</b><small>{t.pocket}</small></p>
              <p data-testid="jar"><b>{M(r.netPensionValue / 12)}</b><small>{t.jar}</small></p>
            </div>
            {explain && (
              <ul className="lv-key">
                <li><i className="is-own" aria-hidden="true" />{t.keyOwn}</li>
                <li>{gives && r.leverage < 1 ? <><i className="is-gone" aria-hidden="true" />{t.keyMissing}</> : <><i className="is-gain" aria-hidden="true" />{t.keyGain}</>}</li>
                <li>{t.jarText}</li>
              </ul>
            )}
          </div>
          <div className="view-sliders">
            <AmountSlider label={t.gross} value={gross} drawn={grossAt} onChange={(grossSalaryMonthly) => onEdit({ grossSalaryMonthly })} least={120_000} round={10_000} step={500}>
              <p>{(over >= 1 ? t.grossOver : over < 0 ? t.grossUnder : (_: string, ceiling: string) => t.grossAt(ceiling))(kr(over > 0 ? Math.floor(over) : Math.ceil(-over)), kr(r.ceilingMonthly))}</p>
            </AmountSlider>
            <AmountSlider label={t.swap} value={swap} drawn={swapAt} onChange={(sacrificeMonthly) => onEdit({ sacrificeMonthly })} least={end} round={500} step={100}>
              <p className={!r.eligible || tooMuch ? 'is-warn' : undefined}>
                {swap > gross ? t.swapAll(kr(gross)) : !r.eligible ? t.swapNoRoom : tooMuch ? t.swapOver(kr(most)) : t.swapRoom(kr(most))}
              </p>
              <div className="best-row">
                {takeBest}
                <p>{best ? messages.best.gives(kr(best.gain)) : r.eligible && most > 0 ? messages.best.noGain : messages.best.noRoom}</p>
              </div>
            </AmountSlider>
            <AmountSlider percent label={t.later} value={withdrawalTaxPct} drawn={laterAt} onChange={(withdrawalTaxPct) => onEdit({ withdrawalTaxPct })} least={60} round={10} step={1} max={100}>
              <p>{t.laterText}</p>
              {kommun && laterRate !== null && (
                <p className="lv-later">
                  {laterRate === withdrawalTaxPct ? t.laterIs(kommun.name) : <button type="button" className="link-btn" onClick={() => onLater(laterRate)}>{t.laterUse(pct(laterRate, 2), kommun.name)}</button>}
                </p>
              )}
            </AmountSlider>
            {explain && gives && (
              <Why text={t.whyText} rows={[
                { label: t.whySwap, value: M(swapped) },
                { label: t.whyTax, value: M(-r.taxSavedNow / 12) },
                { label: t.whyLess, value: M(r.netGivenUp / 12) },
                { label: t.whyMore, value: M(r.netPensionValue / 12) },
                { label: won < 0 ? t.whyLose : t.whyWin, value: M(Math.abs(won)), total: true },
              ]} />
            )}
          </div>
        </div>
      </section>
      <section>
        <div className="view-head"><div><h2>{c.title}</h2><p className="view-soft">{c.sub}</p></div>{takeBest}</div>
        <DragCurve value={swapped} drawn={Math.min(swapAt, gross)} min={0} max={end} step={end > 40_000 ? 500 : 100} arrow={100} page={1000} pieces={60} amount={gain} zero format={kr} ends={[kr(0), kr(end)]}
          mark={{ at: r.maxSafeSacrifice, text: c.mark, beyond: true }} star={best ? { at: best.amount, text: messages.best.star } : undefined} label={c.aria} valueText={c.value(kr(swapped), kr(won))} onChange={(sacrificeMonthly) => onEdit({ sacrificeMonthly })} />
        <p className="lv-says">{(won < 0 ? c.saysLoss : c.says)(kr(swapped), kr(Math.abs(won)))} {(!r.eligible || tooMuch) && swapped > 0 && c.beyond}</p>
      </section>
      <section>
        <div className="view-head"><h2>{messages.notes}</h2></div>
        <ul className="lines lv-notes">
          {notesFor(r, messages.warnings).map(({ id, kind, text }) => (
            <li key={id + kind} className="line" data-kind={kind}><span className="lv-note-icon" aria-hidden="true"><Icon icon={ICONS[kind]} size={18} /></span><span className="line-text">{text}</span></li>
          ))}
        </ul>
      </section>
      <section>
        <div className="lines">
          <button type="button" className="line is-button" aria-haspopup="dialog" onClick={onRates}>
            <span className="view-round" aria-hidden="true"><Icon icon={Percent} size={20} /></span>
            <span className="line-text"><b>{messages.rates.line}</b><small>{kommun?.name ?? messages.rates.municipal} {pct(municipalTaxPct, 2)} · {messages.rates.uplift} {pct(upliftPct, 2)}{!kommun ? ` · ${messages.rates.choose}` : churchFee(inputs, taxYear)?.pct === null && ` · ${messages.rates.chooseParish}`}</small></span>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
          </button>
        </div>
        <p className="lv-foot">{messages.foot(year, higherDeductionAge(year), kr(r.ceilingMonthly))}</p>
      </section>
    </>
  )
}
