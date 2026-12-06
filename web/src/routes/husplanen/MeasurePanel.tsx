// Measure tab: the coded measuring steps as a list with their values and
// measured / estimate status, plus the step form (v41 Measure tab and its
// walkthrough card). Selecting a step makes the route fly the camera there and
// highlight where to put the tape; Back / Skip / Save and
// continue step through the list, and past the last step the end card says what
// is left (v41 `showWalk`). Changing an attic measurement redraws the attic in
// place and moves on to the next step — no reload, so nothing to resume.

import { useState } from 'react'
import type { Geometry } from '../../lib/husplanen/attic'
import { applyMeasureStep, fieldDisplay, measureProgress, validateInputs, type MeasureStep } from '../../lib/husplanen/measure'
import type { PlanV2 } from '../../lib/husplanen/plan'
import { todayISO } from '../../lib/date'
import { useMessages } from '../../components/LanguageProvider'
import { groups, stepText, valueText, whenText } from './measureText'
import { m } from './messages'
import { mt } from './textMessages'

/** `activeCode` past the last step: the end-of-list card. */
export const MEASURE_END = 'end'

export default function MeasurePanel({
  geo, plan, steps, activeCode, onOpen, onChange, onToast,
}: {
  geo: Geometry
  plan: PlanV2
  steps: MeasureStep[]
  activeCode: string | null
  onOpen: (code: string | null) => void
  onChange: (next: PlanV2) => void
  onToast: (msg: string) => void
}) {
  const t = useMessages(m).measure
  const tt = useMessages(mt)
  const M = plan.options.measured
  const side = plan.options.below.side
  const progress = measureProgress(steps, M)
  const idx = activeCode ? steps.findIndex((s) => s.code === activeCode) : -1
  const go = (i: number) => onOpen(i >= 0 && i < steps.length ? steps[i].code : i >= steps.length ? MEASURE_END : null)

  async function copyList() {
    const txt = steps
      .map((st) => {
        const x = stepText(st, side, tt)
        return t.listLine(st.code, x.title, valueText(st), M[st.code] ? t.measuredOn(whenText(M[st.code])) : t.estimate.toLowerCase(), x.how)
      })
      .join('\n\n')
    try {
      await navigator.clipboard.writeText(txt)
      onToast(t.copied)
    } catch {
      onToast(t.copyBlocked)
    }
  }

  if (idx >= 0) {
    const st = steps[idx]
    return (
      <StepForm
        key={st.code}
        geo={geo}
        plan={plan}
        step={st}
        index={idx}
        total={steps.length}
        onClose={() => onOpen(null)}
        onGo={go}
        onChange={onChange}
      />
    )
  }

  if (activeCode === MEASURE_END) {
    const left = progress.total - progress.done
    return (
      <div className="vp-pane">
        <section className="vp-card vp-stepform" aria-labelledby="vp-step-title">
          <div className="vp-step-top">
            <span className="vp-count">{t.endOfList}</span>
          </div>
          <h3 id="vp-step-title">{left ? t.left(left) : t.allMeasured}</h3>
          <p className="vp-note">
            {left ? t.leftNote : t.doneNote}{' '}
            {t.missingDoor}
          </p>
          <div className="vp-actions">
            <button type="button" className="btn btn-primary" onClick={() => onOpen(null)}>
              {t.close}
            </button>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="vp-pane">
      <div className="vp-group">
        <h2>{t.whatTitle}</h2>
        <div className="vp-progress">
          <b>
            {t.progress(progress.done, progress.total)}
          </b>
          <span className="vp-meter" aria-hidden="true">
            <i style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
          </span>
        </div>
        <p className="vp-note">
          {t.codes}
        </p>
        <div className="vp-actions">
          <button type="button" className="btn btn-primary" onClick={() => onOpen(steps[progress.next]?.code ?? null)}>
            {t.next}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void copyList()}>
            {t.copy}
          </button>
        </div>
      </div>
      {groups(tt).map((g) => {
        const list = steps.filter((s) => s.code[0] === g.code)
        if (!list.length) return null
        return (
          <div className="vp-group" key={g.code}>
            <h2>
              {g.title}
              <small>
                {list.filter((s) => M[s.code]).length}/{list.length}
              </small>
            </h2>
            <p className="vp-note">{g.note}</p>
            <div className="vp-steps">
              {list.map((st) => {
                const x = stepText(st, side, tt)
                const done = !!M[st.code]
                return (
                  <button
                    key={st.code}
                    type="button"
                    className="vp-step"
                    aria-label={t.stepAria(st.code, x.title, valueText(st), done)}
                    onClick={() => onOpen(st.code)}
                  >
                    <span className="vp-code">{st.code}</span>
                    <span className="vp-step-name">
                      <b>{x.title}</b>
                      <small>{x.sub}</small>
                    </span>
                    <span className="vp-step-val">{valueText(st)}</span>
                    <span className={'vp-status' + (done ? ' is-ok' : '')}>{done ? t.measured : t.estimate}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function StepForm({
  geo, plan, step, index, total, onClose, onGo, onChange,
}: {
  geo: Geometry
  plan: PlanV2
  step: MeasureStep
  index: number
  total: number
  onClose: () => void
  onGo: (i: number) => void
  onChange: (next: PlanV2) => void
}) {
  const M = useMessages(m).measure
  const tt = useMessages(mt)
  const side = plan.options.below.side
  const t = stepText(step, side, tt)
  const when = plan.options.measured[step.code]
  const [text, setText] = useState<string[]>(() => step.fields.map((f) => String(fieldDisplay(f))))
  const [bad, setBad] = useState<boolean[]>([])
  const last = index === total - 1

  function save() {
    const nums = text.map((s) => parseFloat(s.replace(',', '.')))
    const ok = validateInputs(step, nums)
    setBad(ok.map((v) => !v))
    if (ok.some((v) => !v)) return
    const next = applyMeasureStep(geo, plan, step.code, nums, todayISO())
    if (!next) return
    onChange(next)
    onGo(index + 1)
  }

  return (
    <div className="vp-pane">
      <section className="vp-card vp-stepform" aria-labelledby="vp-step-title">
        <div className="vp-step-top">
          <span className="vp-count">
            {M.indexOf(index + 1, total)}
          </span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {M.close}
          </button>
        </div>
        <h3 id="vp-step-title">
          <span className="vp-code">{step.code}</span> {t.title}
        </h3>
        <p className="vp-note">{t.how}</p>
        {bad.some(Boolean) && (
          <p className="vp-warn" role="alert">
            <span className="vp-sr">{M.warning}</span>{M.rangeWarn}
          </p>
        )}
        {step.fields.map((f, k) => (
          <div className="vp-row" key={f.key}>
            <label htmlFor={`vp-m-${k}`}>{t.fields[k] ?? f.key}</label>
            <input
              id={`vp-m-${k}`}
              type="number"
              inputMode="decimal"
              min={f.min}
              max={f.max}
              step={f.raw ? 1 : 0.5}
              value={text[k]}
              aria-invalid={bad[k] ? true : undefined}
              onChange={(e) => setText(text.map((v, i) => (i === k ? e.target.value : v)))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') save()
              }}
            />
            <span className="vp-unit">{f.raw ? tt.measure.pcs : 'cm'}</span>
            <span className="vp-range">
              {f.min}–{f.max}
            </span>
          </div>
        ))}
        <p className="vp-note" role="status">
          {when ? (
            <>
              {M.measuredLine(whenText(when))}{' '}
              <button
                type="button"
                className="vp-link"
                onClick={() => {
                  const measured = { ...plan.options.measured }
                  delete measured[step.code]
                  onChange({ ...plan, options: { ...plan.options, measured } })
                }}
              >
                {M.markEstimate}
              </button>
            </>
          ) : step.attic ? (
            M.estimateAttic
          ) : (
            M.estimateOther
          )}
        </p>
        <div className="vp-actions">
          <button type="button" className="btn btn-ghost" disabled={index === 0} onClick={() => onGo(index - 1)}>
            {M.back}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => onGo(index + 1)}>
            {M.skip}
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            {last ? M.done : M.saveContinue}
          </button>
        </div>
      </section>
    </div>
  )
}
