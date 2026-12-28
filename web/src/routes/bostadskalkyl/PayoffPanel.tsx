import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import AmountCell from '../../components/AmountCell'
import AnimatedRows from '../../components/AnimatedRows'
import { amortSeries, solveTargetLumpSum, type TargetSolution } from '../../components/charts/chartData'
import DialogShell from '../../components/DialogShell'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import type { Inputs } from '../../lib/calc'
import { m } from '../Bostadskalkyl.messages'
import type { Lump } from './OverTime'
import { kr } from './shared'

let made = 0
const newLump = (year: number, amount: number): Lump => ({ id: `lump-${made++}`, year, amount })

/** What an extra payment does to the new loan. Only tried: nothing here is saved. */
export default function PayoffPanel({ open, inputs, lumps, onLumps, onClose, toasts }: {
  open: boolean
  inputs: Inputs
  lumps: readonly Lump[]
  onLumps: (lumps: Lump[]) => void
  onClose: () => void
  toasts?: ReactNode
}) {
  const messages = useMessages(m)
  const t = messages.payoff
  const targetId = useId()
  const [target, setTarget] = useState('')
  const [answer, setAnswer] = useState<{ inputs: Inputs; solution: TargetSolution } | null>(null)
  // Worked out for the figures as they were: other figures, no answer.
  const solution = answer?.inputs === inputs ? answer.solution : null
  const change = (id: string, patch: Partial<Lump>) => onLumps(lumps.map((lump) => (lump.id === id ? { ...lump, ...patch } : lump)))
  const years = amortSeries(inputs, [...lumps]).nextPayoff
  const work = (event: FormEvent) => { event.preventDefault(); setAnswer({ inputs, solution: solveTargetLumpSum(inputs, parseInt(target, 10) || 0) }) }
  const said = !solution ? null
    : solution.reason === 'no-target' ? t.noTarget
      : solution.reason === 'already' ? t.already(solution.payoffYear ?? 0)
        : solution.reason === 'found' ? t.found(kr(solution.amount ?? 0), solution.targetYear ?? 0) : t.unreachable
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose}>
      <PanelHeader title={t.title} />
      <PanelBody>
        <div className="bo-panel">
          <p className="panel-note">{t.note}</p>
          <AnimatedRows rows={lumps} className="bo-items">
            {(lump, n) => (
              <div className="bo-item is-lump">
                <AmountCell label={t.yearAria(n + 1)} unit={messages.figures.years} whole min={1} max={100} value={lump.year} onChange={(year) => change(lump.id, { year })} />
                <AmountCell label={t.amountAria(n + 1)} value={lump.amount} onChange={(amount) => change(lump.id, { amount })} />
                <button type="button" className="icon-button" aria-label={t.remove(n + 1)} onClick={() => onLumps(lumps.filter((one) => one.id !== lump.id))}><Icon icon={X} size={18} /></button>
              </div>
            )}
          </AnimatedRows>
          <button type="button" className="link-btn" onClick={() => onLumps([...lumps, newLump(5, 100_000)])}><Icon icon={Plus} size={16} />{t.add}</button>
          <p className="bo-payoff" role="status">{t.paidIn} <b>{years === null ? '–' : t.years(years)}</b></p>
          <h4>{t.targetTitle}</h4>
          <p className="panel-note">{t.targetHint}</p>
          <form className="bo-target" onSubmit={work}>
            <label htmlFor={targetId}>{t.target}</label>
            <div>
              <div className="amount-field"><input id={targetId} type="text" inputMode="numeric" autoComplete="off" value={target} onChange={(event) => setTarget(event.target.value)} /><span aria-hidden="true">{messages.figures.years}</span></div>
              <button type="submit" className="btn-quiet">{t.calculate}</button>
            </div>
          </form>
          <div className="bo-answer" role="status">
            {said && <p className={solution?.kind === 'no-solution' ? 'is-warn' : undefined}>{said}</p>}
            {solution?.reason === 'found' && solution.amount !== null && (
              <button type="button" className="link-btn" onClick={() => { onLumps([...lumps, newLump(solution.paymentYear ?? 1, solution.amount!)]); setAnswer(null) }}>{t.use}</button>
            )}
          </div>
        </div>
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{messages.figures.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}
