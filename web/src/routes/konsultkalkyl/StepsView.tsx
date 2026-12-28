import { useId, useState } from 'react'
import { ChevronDown, Play } from 'lucide-react'
import Collapse from '../../components/Collapse'
import { Lead } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import Segmented from '../../components/Segmented'
import StepBars from '../../components/StepBars'
import type { KonsultResult } from '../../lib/konsult'
import { pocketSteps, stepLines, STEPS, type PocketKey } from '../../lib/konsult-view'
import { m } from '../Konsultkalkyl.messages'
import { COLOR, kr, M } from './shared'

const COLORS: Record<PocketKey, string> = {
  revenue: COLOR.billed, costs: COLOR.costs, fees: COLOR.tax, corporate: COLOR.tax, kept: COLOR.kept, pension: COLOR.pension, dividend: COLOR.tax, salary: COLOR.tax, pocket: COLOR.pocket,
}
export type Per = 'month' | 'year'

/** The money from the invoice to the pocket. Every step can be opened. */
export default function StepsView({ result: r, per, onPer, open, explain, figure, onOpen, onGuide }: {
  result: KonsultResult
  per: Per
  onPer: (per: Per) => void
  /** The step that is open in the panel. */
  open: PocketKey | null
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onOpen: (step: PocketKey) => void
  onGuide: () => void
}) {
  const t = useMessages(m).steps
  const [all, setAll] = useState(false)
  const id = useId()
  const months = per === 'month' ? 12 : 1
  const missing = r.retainedProfit < 0
  const monthly = stepLines(r, 12), yearly = stepLines(r)
  const name = (key: PocketKey) => (key === 'kept' && missing ? t.missing : t.names[key])
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead}</Lead>}
      <section className="kk-top">
        <div>
          <h2 className="view-soft">{t.heading[per]}</h2>
          <p className="big kk-figure" ref={figure} data-testid="pocket">{M(r.totalNetIncome / months)}<FigureChange key={per} value={r.totalNetIncome / months} format={kr} /></p>
        </div>
        <Segmented ariaLabel={t.per} options={[{ v: 'month', label: t.month }, { v: 'year', label: t.year }]} value={per} onChange={onPer} />
      </section>
      <section>
        <StepBars label={t.list} current={open} steps={pocketSteps(r, months).map((step) => ({
          ...step, label: name(step.key), color: step.key === 'kept' && missing ? COLOR.missing : COLORS[step.key], onOpen: () => onOpen(step.key),
        }))} />
        <button type="button" className="btn-go is-tall kk-begin" aria-haspopup="dialog" onClick={() => onOpen('revenue')}><Icon icon={Play} size={18} />{t.begin}</button>
      </section>
      <section>
        <div className="lines">
          <button type="button" className="line is-button" aria-expanded={all} aria-controls={all ? id : undefined} onClick={() => setAll(!all)}>
            <span className="line-text"><b>{t.all}</b><small>{t.allText}</small></span>
            <Icon icon={ChevronDown} size={18} className="line-chevron kk-turn" />
          </button>
        </div>
        <Collapse open={all}>
          <table className="kk-table" id={id}>
            <thead><tr><th scope="col">{t.item}</th><th scope="col">{t.month}</th><th scope="col">{t.year}</th></tr></thead>
            {STEPS.map((key) => (
              <tbody key={key}>
                <tr className="is-group"><th colSpan={3} scope="rowgroup">{name(key)}</th></tr>
                {yearly[key].map((line, n) => (
                  <tr key={line.key + n} className={line.total && 'is-total'}><th scope="row">{t.lines[line.key as keyof typeof t.lines]}</th><td>{M(monthly[key][n].amount)}</td><td>{M(line.amount)}</td></tr>
                ))}
              </tbody>
            ))}
          </table>
        </Collapse>
      </section>
    </>
  )
}
