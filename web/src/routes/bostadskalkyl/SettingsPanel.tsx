import type { ReactNode } from 'react'
import AmountCell from '../../components/AmountCell'
import DialogShell from '../../components/DialogShell'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import { constantsFor, type Constants } from '../../lib/calc'
import { stockholmYear } from '../../lib/date'
import { swedishFigures } from '../../lib/yearly-figures'
import { m } from '../Bostadskalkyl.messages'

/** The rules a home is worked out with: its own, or those new homes start with. */
export default function SettingsPanel({ open, about, value: c, onChange, onReset, onClose, notice, toasts }: {
  open: boolean
  /** Whose settings they are. */
  about: 'home' | 'draft' | 'new'
  value: Constants
  onChange: (value: Constants) => void
  onReset: (value: Constants) => void
  onClose: () => void
  notice?: ReactNode
  toasts?: ReactNode
}) {
  const t = useMessages(m).settings
  // What the button brings back, and the year it belongs to.
  const { figures, year } = swedishFigures(stockholmYear())
  const row = (label: string, value: number, set: (value: number) => Constants, { hint, unit = '%' }: { hint?: string; unit?: string } = {}) => (
    <div className="setting-row">
      <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <AmountCell label={label} unit={unit} decimals={unit !== 'kr'} max={unit === '%' ? 100 : undefined} value={value} onChange={(next) => onChange(set(next))} />
    </div>
  )
  const relief = (patch: Partial<Constants['ranteavdrag']>): Constants => ({ ...c, ranteavdrag: { ...c.ranteavdrag, ...patch } })
  const amort = (patch: Partial<Constants['amort']>): Constants => ({ ...c, amort: { ...c.amort, ...patch } })
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose}>
      <PanelHeader title={t.title} />
      <PanelBody>
        <div className="bo-panel">
          <p className="panel-note">{{ home: t.forHome, draft: t.forDraft, new: t.forNew }[about]}</p>
          {notice}
          <h4>{t.upfrontGroup}</h4>
          {row(t.lagfart, c.lagfartPct, (lagfartPct) => ({ ...c, lagfartPct }))}
          {row(t.pantbrev, c.pantbrevPct, (pantbrevPct) => ({ ...c, pantbrevPct }))}
          {row(t.minDownPayment, c.minDownPaymentPct, (minDownPaymentPct) => ({ ...c, minDownPaymentPct }))}
          <h4>{t.propertyFeeGroup}</h4>
          {row(t.smahusCap, c.fastighetsavgiftCap, (fastighetsavgiftCap) => ({ ...c, fastighetsavgiftCap }), { hint: t.smahusCapHint(year), unit: 'kr' })}
          <h4>{t.ranteavdragGroup}</h4>
          {row(t.rateUpTo, c.ranteavdrag.lowPct, (lowPct) => relief({ lowPct }))}
          {row(t.rateAbove, c.ranteavdrag.highPct, (highPct) => relief({ highPct }))}
          {row(t.threshold, c.ranteavdrag.thresholdKr, (thresholdKr) => relief({ thresholdKr }), { unit: 'kr' })}
          <h4>{t.amortGroup}</h4>
          {row(t.highLtv, c.amort.highLtvPct, (highLtvPct) => amort({ highLtvPct }))}
          {row(t.highLtvRate, c.amort.highLtvRatePct, (highLtvRatePct) => amort({ highLtvRatePct }))}
          {row(t.midLtv, c.amort.midLtvPct, (midLtvPct) => amort({ midLtvPct }))}
          {row(t.midLtvRate, c.amort.midLtvRatePct, (midLtvRatePct) => amort({ midLtvRatePct }))}
          {row(t.incomeMultiple, c.amort.incomeMultiple, (incomeMultiple) => amort({ incomeMultiple }), { hint: t.incomeMultipleHint, unit: '×' })}
          {row(t.incomeSurcharge, c.amort.incomeSurchargePct, (incomeSurchargePct) => amort({ incomeSurchargePct }), { hint: t.incomeSurchargeHint })}
        </div>
      </PanelBody>
      <PanelFooter start={<button type="button" className="btn btn-ghost" onClick={() => onReset(constantsFor(figures))}>{t.reset(year)}</button>}>
        <button type="button" className="btn btn-primary" onClick={onClose}>{t.done}</button>
      </PanelFooter>
      {toasts}
    </DialogShell>
  )
}
