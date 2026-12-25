import type { ReactNode } from 'react'
import { Dialog } from 'radix-ui'
import { constantsFor, type Constants } from '../lib/calc'
import { stockholmYear } from '../lib/date'
import { swedishFigures } from '../lib/yearly-figures'
import AnimatedDialog from './AnimatedDialog'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

// Editor for the tunable statutory constants. Same component backs the global
// defaults (from the dashboard) and a single scenario's override (from the
// calculator) — the parent passes the value + an onChange that writes to the
// right place. Edits apply live; the reset button restores this year's defaults.

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: Constants
  onChange: (c: Constants) => void
  title: string
  subtitle?: string
  /** Shown above the settings. */
  notice?: ReactNode
}

function NumRow({
  label,
  hint,
  value,
  onChange,
  suffix,
  step = 0.1,
}: {
  label: string
  hint?: string
  value: number
  onChange: (n: number) => void
  suffix: string
  step?: number
}) {
  return (
    <label className="const-row">
      <span className="const-label">
        {label}
        {hint && <span className="const-hint">{hint}</span>}
      </span>
      <span className="const-input-wrap">
        <input
          type="number"
          value={value}
          step={step}
          onChange={(e) => onChange(e.target.value === '' ? 0 : parseFloat(e.target.value))}
          aria-label={label}
        />
        <span className="const-suffix">{suffix}</span>
      </span>
    </label>
  )
}

export default function ConstantsModal({ open, onOpenChange, value: c, onChange, title, subtitle, notice }: Props) {
  const tm = useMessages(m)
  const t = tm.constants
  // The amounts the reset button restores, and the year they belong to.
  const { figures, year } = swedishFigures(stockholmYear())
  return (
    <AnimatedDialog open={open} onOpenChange={onOpenChange} contentClassName="modal">
      <div className="modal-header">
        <div>
          <Dialog.Title className="modal-title">{title}</Dialog.Title>
          {subtitle && <div className="modal-subtitle">{subtitle}</div>}
        </div>
        <Dialog.Close className="modal-close" aria-label={tm.common.close}>
          ×
        </Dialog.Close>
      </div>
      <div className="modal-body">
        {notice}
        <div className="const-group">
          <div className="const-group-title">{t.upfrontGroup}</div>
          <NumRow label={t.lagfart} value={c.lagfartPct} suffix="%" onChange={(v) => onChange({ ...c, lagfartPct: v })} />
          <NumRow label={t.pantbrev} value={c.pantbrevPct} suffix="%" onChange={(v) => onChange({ ...c, pantbrevPct: v })} />
          <NumRow label={t.minDownPayment} hint={t.minDownPaymentHint} value={c.minDownPaymentPct} suffix="%" onChange={(v) => onChange({ ...c, minDownPaymentPct: v })} />
        </div>

        <div className="const-group">
          <div className="const-group-title">{t.propertyFeeGroup}</div>
          <NumRow label={t.smahusCap} hint={t.smahusCapHint(year)} value={c.fastighetsavgiftCap} suffix="kr" step={1} onChange={(v) => onChange({ ...c, fastighetsavgiftCap: v })} />
        </div>

        <div className="const-group">
          <div className="const-group-title">{t.ranteavdragGroup}</div>
          <NumRow label={t.rateUpTo} value={c.ranteavdrag.lowPct} suffix="%" onChange={(v) => onChange({ ...c, ranteavdrag: { ...c.ranteavdrag, lowPct: v } })} />
          <NumRow label={t.rateAbove} value={c.ranteavdrag.highPct} suffix="%" onChange={(v) => onChange({ ...c, ranteavdrag: { ...c.ranteavdrag, highPct: v } })} />
          <NumRow label={t.threshold} value={c.ranteavdrag.thresholdKr} suffix="kr" step={1000} onChange={(v) => onChange({ ...c, ranteavdrag: { ...c.ranteavdrag, thresholdKr: v } })} />
        </div>

        <div className="const-group">
          <div className="const-group-title">{t.amortGroup}</div>
          <NumRow label={t.highLtvRate} value={c.amort.highLtvRatePct} suffix="%" onChange={(v) => onChange({ ...c, amort: { ...c.amort, highLtvRatePct: v } })} />
          <NumRow label={t.highLtv} value={c.amort.highLtvPct} suffix="%" onChange={(v) => onChange({ ...c, amort: { ...c.amort, highLtvPct: v } })} />
          <NumRow label={t.midLtvRate} value={c.amort.midLtvRatePct} suffix="%" onChange={(v) => onChange({ ...c, amort: { ...c.amort, midLtvRatePct: v } })} />
          <NumRow label={t.midLtv} value={c.amort.midLtvPct} suffix="%" onChange={(v) => onChange({ ...c, amort: { ...c.amort, midLtvPct: v } })} />
          <NumRow label={t.incomeMultiple} hint={t.incomeMultipleHint} value={c.amort.incomeMultiple} suffix="×" onChange={(v) => onChange({ ...c, amort: { ...c.amort, incomeMultiple: v } })} />
          <NumRow label={t.incomeSurcharge} hint={t.incomeSurchargeHint} value={c.amort.incomeSurchargePct} suffix="%" onChange={(v) => onChange({ ...c, amort: { ...c.amort, incomeSurchargePct: v } })} />
        </div>

        <button type="button" className="btn btn-ghost const-reset" onClick={() => onChange(constantsFor(figures))}>
          {t.reset(year)}
        </button>
      </div>
    </AnimatedDialog>
  )
}
