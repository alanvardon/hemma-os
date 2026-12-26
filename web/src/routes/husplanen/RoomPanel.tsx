// The numbers of the house the measuring steps do not cover: more about the
// stairwell, the doors on the floor below, and whether the attic gable has a
// window. Under Measure, until the drawings there take over (plan 212, stage 4).

import { useMemo } from 'react'
import { cm, type Geometry } from '../../lib/husplanen/attic'
import { FF } from '../../lib/husplanen/below'
import { addDoor, moveDoorToWall, patchDoor, removeDoor } from '../../lib/husplanen/doorEdits'
import { doorSwingConflicts } from '../../lib/husplanen/doors'
import { gableWindowFit } from '../../lib/husplanen/items'
import type { BelowDoor, Below, PlanV2 } from '../../lib/husplanen/plan'
import { CheckField, CmField, CmInput, SelectField } from './controls'
import { mu } from './menuMessages'
import { patchBelow, patchGable } from './planOps'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'

// [key, min cm, max cm]; the other floor-below numbers are measuring steps. Labels in messages.ts.
const BELOW_ROWS: [keyof Below, number, number][] = [
  ['hw', 120, 240],
  ['east', 0, 600],
  ['off', 0, 200],
  ['ret', 0, 200],
  ['fill', 0, 50],
]

export default function RoomPanel({ geo, plan, onChange }: { geo: Geometry; plan: PlanV2; onChange: (next: PlanV2) => void }) {
  const t = useMessages(m).room
  const w = useMessages(m).measure.warning
  const tm = useMessages(mu).measure
  const B = plan.options.below
  const g = plan.options.gable
  const setDoor = (i: number, patch: Partial<BelowDoor>) => onChange(patchDoor(plan, i, patch))
  const fit = gableWindowFit(geo, g).fits
  // what each floor-below door's leaf would hit as it opens (by door index)
  const swingHits = useMemo(() => {
    const out = new Map<number, { stairwell: boolean; items: number }>()
    for (const c of doorSwingConflicts(geo, plan)) {
      if (c.door.ref.kind !== 'below' || !c.hits.length) continue
      out.set(c.door.ref.index, { stairwell: c.hits.some((h) => h.kind === 'stairwell'), items: c.hits.filter((h) => h.kind === 'item').length })
    }
    return out
  }, [geo, plan])

  return (
    <div className="vp-pane">
      <div className="vp-group">
        <h3>{tm.more}</h3>
        <SelectField id="vp-b-side" label={t.stairwellSide} value={B.side} options={[['S', t.southName], ['N', t.northName]]} onChange={(side) => onChange(patchBelow(plan, { side }))} />
        {BELOW_ROWS.map(([k, min, max]) => (
          <CmField key={k} id={`vp-b-${k}`} label={t.below[k]} value={B[k] as number} min={min} max={max} onChange={(v) => onChange(patchBelow(plan, { [k]: v }))} />
        ))}
        <p className="vp-note">{t.floorToFloorNote(cm(FF(B)))}</p>
      </div>

      <div className="vp-group">
        <h3>{t.doorsBelow}</h3>
        {B.doors.length > 0 && (
          <div className="vp-doors">
            {B.doors.map((d, i) => {
              const at = d.wall === 'W' ? t.doorAtN : t.doorAtE
              const hit = swingHits.get(i)
              return (
                <div className="vp-door" key={i}>
                  <select aria-label={t.doorWall(i + 1)} value={d.wall} onChange={(e) => onChange(moveDoorToWall(plan, geo, i, e.target.value as BelowDoor['wall']))}>
                    <option value="S">{t.wallSouth}</option>
                    <option value="N">{t.wallNorth}</option>
                    <option value="W">{t.wallWest}</option>
                  </select>
                  <select
                    aria-label={t.doorType(i + 1)}
                    value={d.kind}
                    onChange={(e) => setDoor(i, { kind: e.target.value as BelowDoor['kind'] })}
                  >
                    <option value="door">{t.typeDoor}</option>
                    <option value="panel">{t.typeCupboard}</option>
                  </select>
                  <CmInput ariaLabel={t.doorAt(i + 1, at)} title={at} value={d.at} min={0} max={850} onChange={(v) => setDoor(i, { at: v })} />
                  <CmInput ariaLabel={t.doorWidthAria(i + 1)} title={t.doorWidthTitle} value={d.w} min={30} max={200} onChange={(v) => setDoor(i, { w: v })} />
                  <select aria-label={t.doorHandle(i + 1)} value={d.flip ? 'L' : 'R'} onChange={(e) => setDoor(i, { flip: e.target.value === 'L' })}>
                    <option value="R">{t.handleRight}</option>
                    <option value="L">{t.handleLeft}</option>
                  </select>
                  <select aria-label={t.doorOpens(i + 1)} value={d.swing} onChange={(e) => setDoor(i, { swing: e.target.value as BelowDoor['swing'] })}>
                    <option value="room">{t.opensRoom}</option>
                    <option value="hall">{t.opensHall}</option>
                  </select>
                  <button type="button" className="btn btn-ghost" aria-label={t.removeDoor(i + 1)} onClick={() => onChange(removeDoor(plan, i))}>
                    ✕
                  </button>
                  {hit && (
                    <p className="vp-warn vp-door-warn">
                      <span className="vp-sr">{w}</span>
                      {hit.stairwell && hit.items ? t.swingBoth : hit.stairwell ? t.swingWell : t.swingStairs}{' '}
                      {t.swingFix}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
        <p className="vp-note">{t.doorsNote}</p>
        <button type="button" className="btn btn-ghost" onClick={() => onChange(addDoor(plan))}>{t.addDoor}</button>
      </div>

      <div className="vp-group">
        <h3>{tm.window}</h3>
        <CheckField id="vp-g-on" label={t.gableOn} checked={g.on} onChange={(on) => onChange(patchGable(plan, { on }))} />
        {!g.on ? (
          <p className="vp-note">{t.gableVent}</p>
        ) : fit ? (
          <p className="vp-ok">{t.gableFits}</p>
        ) : (
          <p className="vp-warn">
            <span className="vp-sr">{w}</span>{t.gableNoFit}
          </p>
        )}
      </div>
    </div>
  )
}
