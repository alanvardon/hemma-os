// What a door on the floor below is, beside its two measurements: its name
// (plan 212), the wall it is in, door or cupboard, and the way it opens, picked
// from four small pictures seen from the hallway.

import { TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import { useMessages } from '../../../../components/LanguageProvider'
import type { Geometry } from '../../../../lib/husplanen/attic'
import { moveDoorToWall, patchDoor } from '../../../../lib/husplanen/doorEdits'
import { cleanDoorName, DOOR_NAME_MAX, type DoorSwing, type PlanV2 } from '../../../../lib/husplanen/plan'
import { doorLabel } from '../../measureText'
import { mu } from '../../menuMessages'
import { mt } from '../../textMessages'
import { Segs, Tiles } from '../fields'
import type { DoorHit, EditPlan } from './measureView'

/** Kept on leaving the box or Enter. Empty takes the name away, and the door goes by its number and wall again. */
export function DoorName({ plan, index, onEdit }: { plan: PlanV2; index: number; onEdit: EditPlan }) {
  const t = useMessages(mu).measure
  const tt = useMessages(mt)
  const id = useId()
  const door = plan.options.below.doors[index]
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    if (cleanDoorName(draft) !== door.name) onEdit((p) => patchDoor(p, index, { name: draft }))
  }
  return (
    <div className="vp-num is-wide is-name">
      <label htmlFor={id}>{t.name}</label>
      <span className="vp-box">
        <input
          id={id}
          type="text"
          autoComplete="off"
          placeholder={doorLabel({ ...door, name: undefined }, index, tt)}
          value={draft ?? door.name ?? ''}
          onChange={(e) => setDraft([...e.target.value].slice(0, DOOR_NAME_MAX).join(''))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) commit()
          }}
        />
      </span>
    </div>
  )
}

/** One way a door can open: the room is over the wall, the hallway under it. */
function SwingPicture({ into, left }: { into: DoorSwing; left: boolean }) {
  const hinge = left ? 52 : 20
  const other = left ? 20 : 52
  const y = into === 'room' ? 2 : 66
  return (
    <svg viewBox="0 0 72 68" aria-hidden="true">
      <path className="is-sweep" d={`M${hinge} 34V${y}A32 32 0 0 ${(into === 'room') !== left ? 1 : 0} ${other} 34Z`} />
      <path className="is-wall" d="M2 34H20M52 34H70" />
      <path className="is-leaf" d={`M${hinge} 34V${y}`} />
    </svg>
  )
}

const WAYS = [['room', false], ['room', true], ['hall', false], ['hall', true]] as const
const WALLS = ['N', 'S', 'W'] as const

export default function DoorForm({ geo, plan, index, hit, onEdit }: { geo: Geometry; plan: PlanV2; index: number; hit?: DoorHit; onEdit: EditPlan }) {
  const t = useMessages(mu).measure
  const door = plan.options.below.doors[index]
  return (
    <>
      <div className="vp-pair">
        <Segs label={t.wall} value={door.wall} options={WALLS.map((w) => ({ value: w, text: t.walls[w], hint: t.wallName[w] }))} onChange={(wall) => onEdit((p) => moveDoorToWall(p, geo, index, wall))} />
        <Segs label={t.type} value={door.kind} options={[{ value: 'door', text: t.door }, { value: 'panel', text: t.cupboard }]} onChange={(kind) => onEdit((p) => patchDoor(p, index, { kind }))} />
      </div>
      <Tiles
        label={t.opens}
        sub={t.seen}
        tiles={WAYS.map(([swing, flip]) => ({
          key: `${swing}${flip}`,
          picture: <SwingPicture into={swing} left={flip} />,
          title: t.into[swing],
          text: flip ? t.handleLeft : t.handleRight,
          on: door.swing === swing && !!door.flip === flip,
          onPick: () => onEdit((p) => patchDoor(p, index, { swing, flip })),
        }))}
      />
      {hit && <p className="vp-badline" role="status"><TriangleAlert size={16} strokeWidth={1.8} aria-hidden />{t.hits[hit]}</p>}
    </>
  )
}
