// One measurement (plan 212): the drawing with it picked out, how to measure
// it, and boxes for what the tape says. "Save and continue" marks it as
// measured and goes on; "Skip" goes on and changes nothing. What is typed is
// kept until then, whatever else is changed meanwhile. A door is also named,
// moved to another wall and hung here.

import { ChevronLeft, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useMessages } from '../../../../components/LanguageProvider'
import { todayISO } from '../../../../lib/date'
import type { Geometry } from '../../../../lib/husplanen/attic'
import { patchDoor } from '../../../../lib/husplanen/doorEdits'
import { gableWindowFit } from '../../../../lib/husplanen/items'
import { applyMeasureStep, fieldDisplay, validateInputs, type MeasureStep } from '../../../../lib/husplanen/measure'
import type { PlanV2 } from '../../../../lib/husplanen/plan'
import { stepText, whenText } from '../../measureText'
import { mu } from '../../menuMessages'
import { m } from '../../messages'
import { patchGable } from '../../planOps'
import { mt } from '../../textMessages'
import { numText, parseNumber } from '../numbers'
import { Switch } from '../Surface'
import DoorForm, { DoorName } from './DoorForm'
import { groupOfStep, type DoorHit, type EditPlan } from './measureView'

export default function StepForm({ geo, plan, step, index, total, hits, drawing, onBack, onNext, onEdit, onRemoveDoor }: {
  geo: Geometry
  plan: PlanV2
  step: MeasureStep
  index: number
  total: number
  hits: ReadonlyMap<number, DoorHit>
  /** The drawing of a plan: this one, or this one with what is being typed. */
  drawing: (p: PlanV2) => ReactNode
  onBack: () => void
  onNext: () => void
  onEdit: EditPlan
  onRemoveDoor: (index: number) => void
}) {
  const t = useMessages(mu).measure
  const tm = useMessages(m).measure
  const tt = useMessages(mt)
  const id = useId()
  /** What has been typed, by field; the other fields show the plan's own numbers. */
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [tried, setTried] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  // straight to the number with a mouse and a keyboard; on a touch screen that would cover the view with keys
  useEffect(() => {
    if (!matchMedia('(pointer: fine)').matches) return
    first.current?.focus({ preventScroll: true })
    first.current?.select()
  }, [])

  const words = stepText(step, plan.options.below.side, tt)
  const text = step.fields.map((f) => typed[f.key] ?? numText(fieldDisplay(f)))
  const nums = text.map(parseNumber)
  const ok = validateInputs(step, nums)
  const door = step.door && plan.options.below.doors[step.door.index]
  const when = plan.options.measured[step.code]
  const gable = plan.options.gable
  /** The attic window's step, with no window there: nothing to measure. */
  const nothing = step.code === 'W2' && !gable.on
  const preview = door && ok.every(Boolean) && Object.keys(typed).length
    ? patchDoor(plan, step.door!.index, { w: nums[1] / 100, at: (nums[0] + nums[1] / 2) / 100 })
    : plan

  function save() {
    if (nothing) return onNext()
    setTried(true)
    if (!ok.every(Boolean)) return
    onEdit((p) => applyMeasureStep(geo, p, step.code, nums, todayISO()) ?? p)
    onNext()
  }

  return (
    <>
      <div className="vp-body vp-step">
        <div className="vp-steptop">
          <button type="button" className="vp-text vp-withicon" onClick={onBack}><ChevronLeft size={16} strokeWidth={1.8} aria-hidden />{t.page[groupOfStep(step.code)]}</button>
          <span>{tm.indexOf(index + 1, total)}</span>
        </div>
        {drawing(preview)}
        <div className="vp-stepform">
          {door ? <DoorName plan={plan} index={step.door!.index} onEdit={onEdit} /> : <p className="vp-how">{words.how}</p>}
          {step.code === 'W2' && (
            <>
              <Switch on={gable.on} onChange={(on) => onEdit((p) => patchGable(p, { on }))}>{t.windowOn}</Switch>
              {!gable.on ? <p className="vp-quiet">{t.windowVent}</p> : !gableWindowFit(geo, gable).fits && <p className="vp-badline">{t.windowNoFit}</p>}
            </>
          )}
          {!nothing && (
            <div className={'vp-nums' + (step.fields.length === 1 ? ' is-one' : '')}>
              {step.fields.map((f, k) => {
                const bad = tried && !ok[k]
                return (
                  <div key={f.key} className={'vp-num' + (step.fields.length === 1 ? ' is-wide' : '')}>
                    <label htmlFor={`${id}-${f.key}`}>{words.fields[k] ?? f.key}</label>
                    <span className="vp-box">
                      <input
                        ref={k ? undefined : first}
                        id={`${id}-${f.key}`}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        value={text[k]}
                        aria-invalid={bad || undefined}
                        aria-describedby={bad ? `${id}-${f.key}-range` : undefined}
                        onChange={(e) => setTyped({ ...typed, [f.key]: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') save()
                        }}
                      />
                      <span className="vp-unit" aria-hidden="true">{f.raw ? tt.measure.pcs : 'cm'}</span>
                    </span>
                    {bad && <small id={`${id}-${f.key}-range`}>{f.min}–{f.max}</small>}
                  </div>
                )
              })}
            </div>
          )}
          {!nothing && tried && !ok.every(Boolean) && <p className="vp-badline" role="alert"><TriangleAlert size={16} strokeWidth={1.8} aria-hidden />{tm.rangeWarn}</p>}
          {door && (
            <>
              <DoorForm geo={geo} plan={plan} index={step.door!.index} hit={hits.get(step.door!.index)} onEdit={onEdit} />
              <p className="vp-how">{words.how}</p>
            </>
          )}
          {!nothing && (
            <p className="vp-quiet" role="status">
              {when ? (
                <>
                  ✓ {tm.measuredLine(whenText(when))}{' '}
                  <button
                    type="button"
                    className="vp-link"
                    onClick={() => onEdit((p) => {
                      const measured = { ...p.options.measured }
                      delete measured[step.code]
                      return { ...p, options: { ...p.options, measured } }
                    })}
                  >
                    {tm.markEstimate}
                  </button>
                </>
              ) : (
                <>≈ {step.attic ? tm.estimateAttic : tm.estimateOther}</>
              )}
            </p>
          )}
        </div>
      </div>
      <footer className="vp-foot">
        {door && <button type="button" className="vp-pill is-danger" onClick={() => onRemoveDoor(step.door!.index)}>{t.removeDoor}</button>}
        <button type="button" className="vp-pill" onClick={onNext}>{tm.skip}</button>
        <button type="button" className="vp-pill is-go" onClick={save}><span>{index === total - 1 ? tm.done : tm.saveContinue}</span></button>
      </footer>
    </>
  )
}
