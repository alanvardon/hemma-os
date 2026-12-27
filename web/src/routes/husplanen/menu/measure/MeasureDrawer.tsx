// Measure (plan 212): every number of the house, found on a drawing. Four
// pages, the attic, the floor below, the windows and the doors, each a drawing
// and the same measurements as a list. Picking one opens its form
// (StepForm.tsx) while the 3D view flies there; past the last one a card says
// what is left.

import { ChevronDown, Plus } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useMessages } from '../../../../components/LanguageProvider'
import type { Geometry } from '../../../../lib/husplanen/attic'
import { addDoor } from '../../../../lib/husplanen/doorEdits'
import { measureProgress, type MeasureGroup, type MeasureStep } from '../../../../lib/husplanen/measure'
import { DOORS_MAX, type Below, type PlanV2 } from '../../../../lib/husplanen/plan'
import { stepText, valueText, whenText } from '../../measureText'
import { mu } from '../../menuMessages'
import { m } from '../../messages'
import { patchBelow } from '../../planOps'
import { mt } from '../../textMessages'
import { useMedia } from '../../../../lib/useMedia'
import { arrowKey } from '../arrowKeys'
import { Segs } from '../fields'
import NumBox from '../NumBox'
import { toCm } from '../numbers'
import Drawing from './Drawing'
import { atticLayout, belowLayout, doorsLayout, windowsLayout } from './layouts'
import { briefValue, doorHits, groupOfStep, GROUPS, MEASURE_END, type EditPlan } from './measureView'
import StepForm from './StepForm'

/** The numbers by the stairwell that have no step: [key, least, most], in cm as the plan stores them. */
const MORE: readonly (readonly ['hw' | 'east' | 'off' | 'ret' | 'fill', number, number])[] = [['hw', 120, 240], ['east', 0, 600], ['off', 0, 200], ['ret', 0, 200], ['fill', 0, 50]]

export default function MeasureDrawer({ geo, plan, steps, activeCode, onOpen, onEdit, onRemoveDoor, onToast }: {
  geo: Geometry
  plan: PlanV2
  steps: readonly MeasureStep[]
  activeCode: string | null
  onOpen: (code: string | null) => void
  /** One change, one step back with Undo. */
  onEdit: EditPlan
  onRemoveDoor: (index: number) => void
  onToast: (msg: string) => void
}) {
  const t = useMessages(mu).measure
  const tm = useMessages(m).measure
  const tt = useMessages(mt)
  const id = useId()
  const [page, setPage] = useState<MeasureGroup>('A')
  const [more, setMore] = useState(false)
  const M = plan.options.measured
  const side = plan.options.below.side
  const index = steps.findIndex((s) => s.code === activeCode)
  const step = steps[index]
  const group = step ? groupOfStep(step.code) : page
  if (group !== page) setPage(group)
  // a phone shows the drawing smaller, but its codes must still be read
  const phone = useMedia('(max-width: 440px)')
  const small = useMedia('(max-width: 360px)')
  const size = small ? 1.4 : phone ? 1.15 : 1
  const hits = useMemo(() => doorHits(geo, plan), [geo, plan])

  // back from a step: the row it was opened from has the focus again
  const list = useRef<HTMLUListElement>(null)
  const cameFrom = useRef<string | null>(null)
  useEffect(() => {
    if (step) cameFrom.current = step.code
    else if (!activeCode && cameFrom.current) {
      list.current?.querySelector<HTMLElement>(`[data-row="${cameFrom.current}"]`)?.focus()
      cameFrom.current = null
    }
  }, [step, activeCode])

  const words = (st: MeasureStep) => stepText(st, side, tt)
  /** A measurement in words: "A1, Attic length: 850 cm, estimate". */
  const nameOf = (code: string) => {
    const st = steps.find((s) => s.code === code)
    return st ? tm.stepAria(code, words(st).title, briefValue(st, plan, t), !!M[code]) : code
  }
  const drawingOf = (p: PlanV2) => ({
    A: () => atticLayout(geo),
    B: () => belowLayout(geo, p),
    W: () => windowsLayout(geo, p),
    D: () => doorsLayout(geo, p, (i) => (p === plan ? hits : doorHits(geo, p)).has(i), { chosen: !!step, size }),
  })[group]()
  /** `p`: the plan as it is, or with what is being typed. */
  const drawing = (p: PlanV2) => (
    <Drawing key={group} layout={drawingOf(p)} size={size} label={t.drawing[group]} active={step?.code ?? null} measured={M} nameOf={nameOf} onOpen={onOpen} />
  )

  if (step) {
    return (
      <StepForm
        key={step.code}
        geo={geo}
        plan={plan}
        step={step}
        index={index}
        total={steps.length}
        hits={hits}
        drawing={drawing}
        onBack={() => onOpen(null)}
        onNext={() => onOpen(steps[index + 1]?.code ?? MEASURE_END)}
        onEdit={onEdit}
        onRemoveDoor={onRemoveDoor}
      />
    )
  }

  const { done, total } = measureProgress(steps, M)
  const here = steps.filter((s) => groupOfStep(s.code) === group)
  const next = here.find((s) => !M[s.code]) ?? steps.find((s) => !M[s.code])
  const nextName = next && (next.door?.name ?? words(next).title.replace(/^./u, (c) => c.toLowerCase()))
  const goNext = next && (
    <button type="button" className="vp-pill is-go" onClick={() => onOpen(next.code)}><span>{t.next(nextName!)}</span></button>
  )

  if (activeCode === MEASURE_END) {
    const left = total - done
    return (
      <>
        <div className="vp-body">
          <h3>{left ? tm.left(left) : tm.allMeasured}</h3>
          <p>{left ? tm.leftNote : tm.doneNote} {tm.missingDoor}</p>
        </div>
        <footer className="vp-foot">
          <button type="button" className="vp-pill" onClick={() => onOpen(null)}>{t.toList}</button>
          {goNext}
        </footer>
      </>
    )
  }

  async function copyList() {
    const text = steps
      .map((st) => {
        const w = words(st)
        return tm.listLine(st.code, w.title, valueText(st), M[st.code] ? tm.measuredOn(whenText(M[st.code])) : tm.estimate.toLowerCase(), w.how)
      })
      .join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      onToast(tm.copied)
    } catch {
      onToast(tm.copyBlocked)
    }
  }
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const to = arrowKey(e.key, GROUPS.indexOf(group), GROUPS.length)
    if (to === null) return
    e.preventDefault()
    setPage(GROUPS[to])
    e.currentTarget.querySelector<HTMLElement>(`[data-tab="${GROUPS[to]}"]`)?.focus()
  }

  const B = plan.options.below
  const full = B.doors.length >= DOORS_MAX
  return (
    <>
      <div className="vp-body">
        <div className="vp-progress">
          <span>{tm.progress(done, total)}</span>
          <span className="vp-meter" aria-hidden="true"><i style={{ width: `${(done / Math.max(1, total)) * 100}%` }} /></span>
        </div>
        <div className="vp-pages" role="tablist" aria-label={t.pages} onKeyDown={onTabKey}>
          {GROUPS.map((g) => {
            const all = steps.filter((s) => groupOfStep(s.code) === g)
            return (
              <button
                key={g} type="button" role="tab" data-tab={g} id={`${id}-${g}`}
                aria-selected={g === group} aria-controls={`${id}-page`} tabIndex={g === group ? 0 : -1}
                onClick={() => setPage(g)}
              >
                {t.page[g]}{' '}
                <small>{all.filter((s) => M[s.code]).length}/{all.length}</small>
              </button>
            )
          })}
        </div>
        <div role="tabpanel" id={`${id}-page`} aria-labelledby={`${id}-${group}`}>
          {drawing(plan)}
          <ul ref={list} className="vp-marks">
            {here.map((st) => {
              const d = st.door && B.doors[st.door.index]
              const hit = st.door && hits.get(st.door.index)
              const where = d && (d.kind === 'panel' ? t.cupboardIn(t.wallName[d.wall]) : t.wallName[d.wall])
              return (
                <li key={st.code}>
                  <button type="button" data-row={st.code} className="vp-markrow" aria-label={nameOf(st.code)} aria-describedby={hit ? `${id}-hit-${st.code}` : undefined} onClick={() => onOpen(st.code)}>
                    <code>{st.door ? st.door.index + 1 : st.code}</code>
                    <span>
                      {d ? d.name ?? where : words(st).title}
                      {d?.name && <small>{where}</small>}
                      {hit && <small className="is-bad" id={`${id}-hit-${st.code}`}>{t.hits[hit]}</small>}
                    </span>
                    <em className={M[st.code] ? 'is-done' : undefined}>{M[st.code] ? '✓' : '≈'} {briefValue(st, plan, t)}</em>
                  </button>
                </li>
              )
            })}
          </ul>
          {group === 'D' && (
            <>
              <button type="button" className="vp-text vp-withicon" disabled={full} aria-describedby={full ? `${id}-full` : undefined} onClick={() => { onEdit(addDoor); onOpen(`D${B.doors.length + 1}`) }}>
                <Plus size={16} strokeWidth={1.8} aria-hidden />{t.addDoor}
              </button>
              {full && <p className="vp-quiet" id={`${id}-full`}>{t.doorsFull(DOORS_MAX)}</p>}
            </>
          )}
          {group === 'B' && (
            <>
              <button type="button" className="vp-text vp-withicon vp-fold" aria-expanded={more} onClick={() => setMore(!more)}>
                {t.more}<ChevronDown size={16} strokeWidth={1.8} aria-hidden />
              </button>
              {more && (
                <div className="vp-more">
                  <Segs
                    label={t.side}
                    value={B.side}
                    options={[{ value: 'N', text: t.sides.N }, { value: 'S', text: t.sides.S }]}
                    onChange={(v) => onEdit((p) => patchBelow(p, { side: v }))}
                  />
                  {MORE.map(([k, min, max]) => (
                    <NumBox key={k} wide label={t.below[k]} unit="cm" value={toCm(B[k])} min={min} max={max} decimals={1} onChange={(v) => onEdit((p) => patchBelow(p, { [k]: v / 100 } as Partial<Below>))} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <p className="vp-quiet">{done < total ? t.approx : t.allDone}</p>
      </div>
      <footer className="vp-foot">
        <button type="button" className="vp-pill" onClick={() => void copyList()}>{tm.copy}</button>
        {goNext}
      </footer>
    </>
  )
}
