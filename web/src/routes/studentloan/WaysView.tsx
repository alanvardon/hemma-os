import { Check } from 'lucide-react'
import ChartLegend from '../../components/charts/ChartLegend'
import StudentLoanChart from '../../components/charts/StudentLoanChart'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { PLAN1_REPAYMENT_RATE } from '../../lib/studentloan'
import { m } from '../StudentLoan.messages'
import { gbp, kr, P, wayText } from './shared'
import type { ViewProps } from './types'

/** Further from the letter than this is worth a look at the figures. */
const FAR = 0.15

/** What is paid each month as it is, and the ways to be rid of the loan beside each other. */
export default function WaysView({ inputs, result: r, years, best, at, explain, figure, onGuide }: ViewProps) {
  const messages = useMessages(m)
  const t = messages.monthly
  // Nothing is due on a loan that is paid or written off.
  const passed = years.length === 0, due = !passed && inputs.balance_gbp > 0
  const month = due ? r.monthly_repayment_gbp : 0, over = Math.max(0, r.income_gbp - inputs.se_threshold_gbp), letter = r.slc_monthly_gbp
  const last = years.length - 1
  const chosen = at > 0 && at < last
  // A year between now and the end: the one that was chosen, or one halfway.
  const between = chosen ? at : best.way === 'later' ? best.at : Math.round(last / 2)
  const rows = inputs.balance_gbp > 0 && last > 0 ? [
    { at: last, name: messages.names.run, hint: r.outcome === 'written_off' ? messages.calc.scale.writtenOff(r.writeoff_year) : messages.calc.scale.cleared(years[last].year - 1) },
    { at: 0, name: messages.names.now, hint: messages.calc.scale.now },
    ...(between > 0 && between < last ? [{ at: between, name: messages.names.later(years[between].year), hint: chosen ? t.chosen : t.forExample }] : []),
  ] : []
  const most = Math.max(1, ...rows.map((row) => Math.max(years[row.at].nominal, years[row.at].pv)))
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      <section>
        <h2 className="view-soft">{t.heading}</h2>
        <p className="big sl-figure" ref={figure} data-testid="month">{P(month)}<FigureChange value={month} format={gbp} /></p>
        <p className="sl-says">{month > 0 ? t.kr(kr(month * inputs.fx_sek_per_gbp)) : passed ? messages.calc.passedText(inputs.first_due_year, r.writeoff_year) : due ? t.none : messages.calc.nothingText}</p>
        {due && letter !== null && <p className="view-note sl-letter">{t.letter(gbp(letter))} {Math.abs(month - letter) > letter * FAR ? <b>{t.letterFar}</b> : t.letterClose}</p>}
        {explain && due && (
          <Why text={t.whyText} rows={[
            { label: t.whyIncome, value: P(r.income_gbp) },
            { label: t.whyLimit, value: P(inputs.se_threshold_gbp) },
            { label: t.whyOver, value: P(over) },
            { label: t.whyYear, value: P(over * PLAN1_REPAYMENT_RATE) },
            { label: t.whyMonth, value: P(month), total: true },
          ]} />
        )}
      </section>
      {rows.length > 0 && (<>
        <section>
          <div className="view-head"><h2>{t.title}</h2></div>
          <ul className="sl-ways">
            {rows.map((row) => {
              const { pv, nominal } = years[row.at], cheapest = row.at === best.at
              return (
                <li key={row.at === last ? 'run' : row.at === 0 ? 'now' : 'later'} className={cheapest ? 'is-best' : undefined}>
                  <p><b>{row.name}</b><small>{row.hint}</small>{cheapest && <em><Icon icon={Check} size={15} />{messages.calc.scale.cheapest}</em>}</p>
                  <div aria-hidden="true"><i style={{ width: `${pv / most * 100}%` }} /><i style={{ width: `${nominal / most * 100}%` }} /></div>
                  <p className="sl-way-sum"><b>{P(pv)}</b><small>{t.inAll(gbp(nominal))}</small></p>
                </li>
              )
            })}
          </ul>
          <p className="sl-key" aria-hidden="true"><span><i />{t.today}</span><span><i />{t.all}</span></p>
          {r.nominal_winner !== r.recommendation && (
            <p className="view-note">{t.insight(wayText(messages.ways, r.nominal_winner === 'never' ? 'run' : 'now', years[0].year), wayText(messages.ways, best.way, years[best.at].year))}</p>
          )}
        </section>
        <section>
          <div className="view-head"><h2>{t.chart}</h2></div>
          <div className="sl-chart"><StudentLoanChart inputs={inputs} result={r} later={between > 0 && between < last ? { month: between * 12, label: messages.names.later(years[between].year) } : null} /></div>
          <ChartLegend items={[
            { label: messages.names.run, token: 'accent' },
            ...(between > 0 && between < last ? [{ label: messages.names.later(years[between].year), token: 'warn' as const, dashed: true }] : []),
          ]} />
        </section>
      </>)}
    </>
  )
}
