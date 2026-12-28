import { useState, type CSSProperties, type ReactNode } from 'react'
import DialogShell from '../../components/DialogShell'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import type { KonsultInputs, KonsultResult } from '../../lib/konsult'
import { pocketSteps, stepLines, STEPS, type PocketKey } from '../../lib/konsult-view'
import { kommunTax } from '../../lib/municipal-tax'
import type { SwedishFigures } from '../../lib/yearly-figures'
import { m } from '../Konsultkalkyl.messages'
import { COLOR, kr, M, num, pct } from './shared'
import type { Per } from './StepsView'

/** One step at a time: what it is, how much is cut off here, and how that is worked out. */
export default function StepPanel({ step, inputs, result: r, figures, taxYear, per, onStep, onClose, toasts }: {
  step: PocketKey | null
  inputs: KonsultInputs
  result: KonsultResult
  figures: SwedishFigures
  taxYear: number
  per: Per
  onStep: (step: PocketKey) => void
  onClose: () => void
  toasts?: ReactNode
}) {
  const t = useMessages(m).steps
  // While the panel slides away it still shows the step it had.
  const [shown, setShown] = useState<PocketKey>(step ?? 'revenue')
  if (step && step !== shown) setShown(step)
  const months = per === 'month' ? 12 : 1
  const at = STEPS.indexOf(shown)
  const steps = pocketSteps(r, months)
  const one = steps[at], lines = stepLines(r, months)[shown]
  const missing = r.retainedProfit < 0
  const allowance = kr(inputs.dividendAllowance), w = t.texts
  const text: Record<PocketKey, string> = {
    revenue: w.revenue(num(r.billableWeeks), num(inputs.hoursPerWeek), kr(inputs.rate)),
    costs: w.costs,
    fees: w.fees(pct(inputs.employerFeePct, 2), pct(inputs.sarskildLoneskattPct, 2)),
    corporate: r.profitBeforeTax > 0 ? w.corporate(pct(inputs.corporateTaxPct, 2)) : w.corporateNone,
    kept: missing ? w.missing : r.retainedProfit > 0 ? w.kept(allowance) : w.keptNone(allowance),
    pension: w.pension,
    dividend: w.dividend(pct(inputs.dividendTaxPct, 2)),
    salary: w.salary([kommunTax(inputs.kommun, taxYear)?.name, pct(inputs.municipalTaxPct, 2)].filter(Boolean).join(' '), kr(figures.skiktgrans)),
    pocket: w.pocket,
  }
  const whole = Math.max(1, ...steps.map((each) => Math.max(each.from, each.to)))
  const width = (amount: number) => `${Math.max(0, amount) / whole * 100}%`
  const low = Math.min(one.from, one.to), high = Math.max(one.from, one.to)
  const last = at === STEPS.length - 1
  return (
    <DialogShell variant="panel" modal={false} open={step !== null} onClose={onClose}>
      <PanelHeader title={shown === 'kept' && missing ? t.missing : t.names[shown]} />
      <PanelBody>
        <div className="kk-step" aria-live="polite" key={shown}>
          <p className="view-soft">{t.of(at + 1, STEPS.length)}</p>
          <p className={'big kk-step-amount' + (one.total ? '' : ' is-cut')} data-testid="step">{M(one.amount)}</p>
          <p>{text[shown]}</p>
          <div className="kk-cut" aria-hidden="true">
            <i style={{ width: width(one.total ? one.to : low), background: shown === 'revenue' ? COLOR.billed : COLOR.pocket } as CSSProperties} />
            {!one.total && <i className={'kk-piece' + (one.amount > 0 ? ' is-added' : '')} style={{ left: width(low), width: width(high - low), background: shown === 'kept' ? (missing ? COLOR.missing : COLOR.kept) : shown === 'pension' ? COLOR.pension : shown === 'costs' ? COLOR.costs : COLOR.tax } as CSSProperties} />}
          </div>
          <p className="kk-left">{shown === 'revenue' ? t.start : last ? t.end : missing && at >= 4 ? t.short : t.left}{!one.total && <b>{M(one.to)}</b>}</p>
        </div>
        {lines.length > 1 && (
          <dl className="sum" key={shown + 'sum'}>
            {lines.map((line, n) => <div key={line.key + n} className={'sum-row' + (line.total && n === lines.length - 1 ? ' is-total' : line.total ? ' is-part' : '')}><dt>{t.lines[line.key as keyof typeof t.lines]}</dt><dd>{M(line.amount)}</dd></div>)}
          </dl>
        )}
      </PanelBody>
      <PanelFooter start={at > 0 && <button type="button" className="btn btn-ghost" onClick={() => onStep(STEPS[at - 1])}>{t.back}</button>}>
        <button type="button" className="btn btn-primary" onClick={() => (last ? onClose() : onStep(STEPS[at + 1]))}>{last ? t.done : t.next}</button>
      </PanelFooter>
      {toasts}
    </DialogShell>
  )
}
