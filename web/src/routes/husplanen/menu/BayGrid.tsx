// Knee walls and insulation (plan 212): the attic from above, bay by bay as
// wide as they are. A knee wall that is opened gives floor under the eaves; a
// ceiling bay that is insulated comes lower.

import type { CSSProperties, ReactNode } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { cm, type Geometry } from '../../../lib/husplanen/attic'
import type { PlanV2 } from '../../../lib/husplanen/plan'
import { mu } from '../menuMessages'
import { toggleBay } from '../planOps'

export default function BayGrid({ geo, plan, onChange }: { geo: Geometry; plan: PlanV2; onChange: (next: PlanV2) => void }) {
  const t = useMessages(mu).build
  const { knee, board } = plan.options
  const set = (patch: Partial<PlanV2['options']>) => onChange({ ...plan, options: { ...plan.options, ...patch } })
  const all = geo.BAYS.length > 0 && geo.BAYS.every((_, i) => board.includes(i))
  const cols = geo.EDGES.slice(1).map((e, i) => `minmax(0, ${(e - geo.EDGES[i]).toFixed(2)}fr)`).join(' ')

  const kneeRow = (side: 'N' | 'S', what: string) =>
    row(what, 'is-knee', (i) => knee[side].includes(i), [t.open, t.wall], t.doOpen, (i, on) => set({ knee: { ...knee, [side]: toggleBay(knee[side], i, on) } }))
  function row(what: string, cls: string, is: (i: number) => boolean, [on, off]: [string, string], verb: string, toggle: (i: number, on: boolean) => void): ReactNode {
    return (
      <div className={`vp-bayrow ${cls}`} role="group" aria-label={what}>
        <span className="vp-bay-name" aria-hidden="true">{what}</span>
        {geo.BAYS.map((_, i) => (
          <button key={i} type="button" aria-pressed={is(i)} aria-label={t.bay(what, i + 1, is(i) ? on : off)} onClick={() => toggle(i, !is(i))}>
            {is(i) ? on : <i>{verb}</i>}
          </button>
        ))}
      </div>
    )
  }

  return (
    <div className="vp-build">
      <div className="vp-bays" style={{ '--bays': cols } as CSSProperties}>
        <div className="vp-bay-ends" aria-hidden="true"><span>{t.west}</span><span>{t.east}</span></div>
        {kneeRow('N', t.north)}
        {row(t.ceiling, 'is-ceiling', (i) => board.includes(i), [t.insulated, t.bare], t.doInsulate, (i, on) => set({ board: toggleBay(board, i, on) }))}
        {kneeRow('S', t.south)}
      </div>
      <div className="vp-buildnote">
        <p>{t.note(cm(geo.BOARD_D), cm(geo.H - geo.BOARD_DY))}</p>
        <button
          type="button"
          className="vp-pill"
          onClick={() => set({ board: all ? [] : geo.BAYS.reduce<number[]>((list, _, i) => toggleBay(list, i, true), []) })}
        >
          {all ? t.none : t.all}
        </button>
      </div>
    </div>
  )
}
