import { useState, type CSSProperties } from 'react'
import { Lead } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import { useMessages } from '../../components/LanguageProvider'
import Segmented from '../../components/Segmented'
import StepBars from '../../components/StepBars'
import type { LonevaxlingInputs, LonevaxlingResult } from '../../lib/lonevaxling'
import { getSteps, giveSteps, taxDifference, taxIsMost, type GetKey, type GiveKey } from '../../lib/lonevaxling-view'
import { m } from '../Lonevaxling.messages'
import { COLOR, kr, M, pct } from './shared'

const COLORS: Record<GiveKey | GetKey, string> = {
  sacrificed: COLOR.salary, taxSaved: COLOR.added, givenUp: COLOR.pocket, uplift: COLOR.added, taxLater: COLOR.later, pension: COLOR.pension,
}

/** The same money followed two ways, for a month or a year. */
export default function StepsView({ inputs, result: r, explain, figure, onCalc, onGuide }: {
  inputs: LonevaxlingInputs
  result: LonevaxlingResult
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onCalc: () => void
  onGuide: () => void
}) {
  const t = useMessages(m).steps
  const [per, setPer] = useState<'month' | 'year'>('month')
  const months = per === 'month' ? 12 : 1
  if (r.sacrifice === 0) return (
    <section><div className="view-empty"><p>{t.none}</p><button type="button" className="btn-go" onClick={onCalc}>{t.toCalc}</button></div></section>
  )
  const won = r.netBenefit / months
  const now = r.marginalRateNow * 100, later = r.withdrawalRate * 100, apart = taxDifference(r)
  const pays = !r.flags.withdrawalNotBelowMarginal
  const hints: Partial<Record<GiveKey | GetKey, string>> = {
    taxSaved: t.taxSavedHint(pct(now)), uplift: t.upliftHint(pct(inputs.upliftPct, 2)), taxLater: t.taxLaterHint(pct(later)),
  }
  const bars = <K extends GiveKey | GetKey>(steps: ReturnType<typeof giveSteps> | ReturnType<typeof getSteps>) =>
    steps.map((step) => ({ ...step, label: t[step.key as K], hint: explain ? hints[step.key] : undefined, color: COLORS[step.key] }))
  const widest = Math.max(60, now, later)
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      <section className="lv-won">
        <div>
          <h2 className="view-soft">{(won < 0 ? t.lose : t.win)[per]}</h2>
          <p className={'big lv-figure' + (won < 0 ? ' is-less' : '')} ref={figure} data-testid="gain">{M(Math.abs(won))}<FigureChange key={per} value={won} format={kr} /></p>
          <p className="view-soft">{t.today}</p>
        </div>
        <Segmented ariaLabel={t.per} options={[{ v: 'month', label: t.month }, { v: 'year', label: t.year }]} value={per} onChange={setPer} />
      </section>
      <section>
        <div className="view-head"><h2>{t.give}</h2></div>
        <StepBars label={t.give} steps={bars(giveSteps(r, months))} />
      </section>
      <section>
        <div className="view-head"><h2>{t.get}</h2></div>
        <StepBars label={t.get} steps={bars(getSteps(r, months))} />
        <p className="lv-says">{t.premium(kr(r.premiumToPension / months))}</p>
      </section>
      <section>
        <div className="view-head"><div><h2>{pays ? t.why : t.whyNot}</h2>{explain && <p className="view-soft">{!pays ? t.whyNotText : taxIsMost(r) ? t.whyText : t.whySomeText}</p>}</div></div>
        <dl className="lv-taxes">
          {([['now', t.now, now, COLOR.pocket], ['later', t.later, later, COLOR.pension]] as const).map(([key, label, rate, color]) => (
            <div key={key}><dt>{label}</dt><dd><span className="lv-tax" aria-hidden="true"><i style={{ width: `${rate / widest * 100}%`, background: color } as CSSProperties} /></span><b>{pct(rate)}</b></dd></div>
          ))}
          <div className="is-total"><dt>{t.difference}</dt><dd><b>{(apart >= 0 ? '+' : '−') + t.points(Math.abs(apart).toFixed(1).replace('.', ',').replace(',0', ''))}</b></dd></div>
        </dl>
      </section>
    </>
  )
}
