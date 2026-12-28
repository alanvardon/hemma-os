import { useMemo, useState, type CSSProperties } from 'react'
import { HeartPulse, PiggyBank, Scale } from 'lucide-react'
import BestButton from '../../components/BestButton'
import DragCurve from '../../components/DragCurve'
import { Lead } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { useGlide } from '../../components/useGlide'
import { computeContracting, type KonsultInputs, type KonsultResult } from '../../lib/konsult'
import { highestSalary, pocketAt, salaryEnd } from '../../lib/konsult-view'
import type { SwedishFigures } from '../../lib/yearly-figures'
import { m } from '../Konsultkalkyl.messages'
import { COLOR, kr, M } from './shared'
import type { ViewProps } from './types'

/** How the salary and the dividend share the money, and which salary leaves the most. */
export default function PayView({ inputs, others, result: r, best, figures, jump, explain, figure, onEdit, onUse, onRates, onGuide }: ViewProps & {
  /** The same inputs with no salary: stays the same object while only the salary changes. */
  others: KonsultInputs
  figures: SwedishFigures
}) {
  const messages = useMessages(m)
  const t = messages.pay
  const gross = inputs.grossSalaryMonthly
  const highest = useMemo(() => highestSalary(others, figures), [others, figures])
  const pocket = useMemo(() => pocketAt(others, figures), [others, figures])
  // A salary from before that lies past the end has its place on the line.
  const [start] = useState(gross)
  const end = Math.max(salaryEnd(highest), Math.ceil(start / 10_000) * 10_000)
  const grossAt = useGlide(gross, jump)
  const bestResult = useMemo(() => best && computeContracting({ ...others, grossSalaryMonthly: best.amount }, figures), [others, best, figures])

  const mine = r.totalNetIncome / 12, missing = -r.retainedProfit / 12
  const over = missing >= 0.5
  const chosen = best !== null && gross === best.amount
  const less = best ? best.pocket - mine : 0
  const most = Math.max(1, r.totalNetIncome, bestResult?.totalNetIncome ?? 0)
  const bars: [name: string, salary: number, of: KonsultResult][] = [[t.yours, gross, r]]
  if (best && bestResult) bars.push([t.bestOne, best.amount, bestResult])
  const staying = (of: KonsultResult) => {
    const amount = of.retainedProfit / 12
    return amount <= -0.5 ? t.lacks(kr(-amount)) : amount < 0.5 ? t.staysNone : t.stays(kr(amount))
  }
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      <section className="kk-top">
        <div>
          <h2 className="view-soft">{t.heading(kr(gross))}</h2>
          <p className="big kk-figure" ref={figure} data-testid="pocket">{M(mine)}<FigureChange value={mine} format={kr} /></p>
          <p className={'kk-says' + (over ? ' is-warn' : '')}>{over ? `${t.over}${best ? ' ' + messages.best.afford(kr(best.pocket)) : ''}` : !best ? messages.best.none : less < 0.5 ? t.isBest : t.more(kr(less), kr(best.amount))}</p>
        </div>
        {best && <BestButton choose={messages.best.choose(kr(best.amount))} chosenText={messages.best.chosen} chosen={chosen} onUse={() => onUse(best.amount)} />}
      </section>
      <section>
        <div className="view-head"><div><h2>{t.title}</h2><p className="view-soft">{t.sub}</p></div></div>
        <DragCurve value={gross} drawn={grossAt} min={0} max={end} step={end > 200_000 ? 1_000 : 500} arrow={100} page={5_000} pieces={110} amount={pocket} zero format={kr} ends={[kr(0), kr(end)]}
          mark={highest === null ? undefined : { at: highest, text: t.mark, beyond: true }} star={best ? { at: best.amount, text: messages.best.star } : undefined}
          label={t.aria} valueText={t.value(kr(gross), kr(mine))} onChange={(grossSalaryMonthly) => onEdit({ grossSalaryMonthly })} />
        <p className="kk-says" data-testid="says">{over ? t.saysOver(kr(gross), kr(missing)) : t.says(kr(gross), kr(mine))}</p>
      </section>
      <section>
        <div className="view-head"><h2>{t.compare}</h2></div>
        <ul className="kk-bars">
          {bars.map(([name, salary, of]) => (
            <li key={name}>
              <p><b>{name}</b><small>{kr(salary)}</small></p>
              <div className="kk-bar" aria-hidden="true">
                <i style={{ width: `${of.netSalary / most * 100}%`, background: COLOR.pocket } as CSSProperties} />
                <i style={{ width: `${of.netDividend / most * 100}%`, background: COLOR.dividend } as CSSProperties} />
              </div>
              <p className="kk-bar-sum"><b>{M(of.totalNetIncome / 12)}</b></p>
              <dl>
                <div><dt><i style={{ background: COLOR.pocket }} aria-hidden="true" />{t.salary}</dt><dd>{M(of.netSalary / 12)}</dd></div>
                <div><dt><i style={{ background: COLOR.dividend }} aria-hidden="true" />{t.dividend}</dt><dd>{M(of.netDividend / 12)}</dd></div>
                <div className={of.retainedProfit <= -6 ? 'is-warn' : undefined}><dt>{staying(of)}</dt></div>
              </dl>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <div className="view-head"><h2>{t.notes}</h2></div>
        <ul className="lines kk-notes">
          {best && <li className="line"><span className="view-round" aria-hidden="true"><Icon icon={PiggyBank} size={20} /></span><span className="line-text">{t.noteKept}</span></li>}
          <li className="line"><span className="view-round" aria-hidden="true"><Icon icon={HeartPulse} size={20} /></span><span className="line-text">{t.noteSocial}</span></li>
          <li className="line"><span className="view-round" aria-hidden="true"><Icon icon={Scale} size={20} /></span>
            <span className="line-text">{t.noteAllowance(kr(inputs.dividendAllowance))} <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onRates}>{t.change}</button></span></li>
        </ul>
      </section>
    </>
  )
}
