// How far a piece of furniture stands from the walls round it (plan 212): the
// room seen from above with a box on each side. North is up. A partition wall
// counts when it is nearer than the gable. Typing a distance moves the thing.

import { useId } from 'react'
import { useMessages } from '../../../../components/LanguageProvider'
import type { Geometry } from '../../../../lib/husplanen/attic'
import { furnitureChecks } from '../../../../lib/husplanen/items'
import type { PlanV2 } from '../../../../lib/husplanen/plan'
import { distancesOf, footprintHalf, isFurniture, limitsOf, placeAtDistance, type Placeable, type PlaceSide } from '../../../../lib/husplanen/placement'
import { mu } from '../../menuMessages'
import { fitScale } from '../measure/fit'
import { toCm } from '../numbers'
import { useNumberInput } from '../useNumberInput'

function Distance({ side, wall, metres, onPlace }: { side: PlaceSide; wall: string; metres: number; onPlace: (metres: number) => void }) {
  const t = useMessages(mu)
  const id = useId()
  const { invalid, input } = useNumberInput({ value: toCm(metres), min: -9999, max: 9999, decimals: 1, onChange: (v) => onPlace(v / 100) })
  return (
    <>
      <div className={`vp-distance is-${side}`}>
        <input id={id} {...input} aria-describedby={invalid ? `${id}-err` : undefined} />
        <label htmlFor={id}>{wall}</label>
      </div>
      {invalid && <p id={`${id}-err`} role="alert">{t.fields.notNumber}</p>}
    </>
  )
}

export default function WallDistances({ geo, plan, item, onPatch }: { geo: Geometry; plan: PlanV2; item: Placeable; onPatch: (patch: { x: number } | { z: number }) => void }) {
  const t = useMessages(mu).adjust
  const far = distancesOf(geo, plan, item)
  const lim = limitsOf(geo, plan, item)
  const half = footprintHalf(item)
  const k = fitScale(lim.e - lim.w, lim.s - lim.n, 196, 124, 60)
  const w = (lim.e - lim.w) * k
  const h = (lim.s - lim.n) * k
  const X = (m: number) => (m - lim.w) * k
  const Z = (m: number) => (m - lim.n) * k
  const [x, z] = [X(item.x), Z(item.z)]
  const place = (side: PlaceSide) => (metres: number) => {
    const patch = placeAtDistance(geo, plan, item, side, metres)
    if (patch) onPatch(patch)
  }
  const shape = (it: Placeable, cls: string) => {
    const size = furnitureChecks(it)
    return (
      <rect key={it.id} className={cls} x={(-size.w * k) / 2} y={(-size.d * k) / 2} width={size.w * k} height={size.d * k} rx="2" transform={`translate(${X(it.x)} ${Z(it.z)}) rotate(${-it.rot})`} />
    )
  }
  const others = plan.items.filter(isFurniture).filter((o) => o.id !== item.id && o.x > lim.w && o.x < lim.e)
  return (
    <section aria-label={t.distance}>
      <div className="vp-sub"><h3>{t.distance}</h3><small>cm</small></div>
      <div className="vp-distances">
        <Distance side="n" wall={t.kneeNorth} metres={far.n} onPlace={place('n')} />
        <Distance side="w" wall={lim.westWall === 'partition' ? t.partition : t.gableWest} metres={far.w} onPlace={place('w')} />
        <svg className="vp-drawing" viewBox={`-3 -3 ${w + 6} ${h + 6}`} width={w + 6} height={h + 6} aria-hidden="true">
          <rect className="is-room" width={w} height={h} />
          {others.map((o) => shape(o, 'is-other'))}
          {shape(item, 'is-me')}
          <path
            className="is-gap"
            d={`M0 ${z}H${Math.max(0, x - half.x * k)}M${w} ${z}H${Math.min(w, x + half.x * k)}M${x} 0V${Math.max(0, z - half.z * k)}M${x} ${h}V${Math.min(h, z + half.z * k)}`}
          />
        </svg>
        <Distance side="e" wall={lim.eastWall === 'partition' ? t.partition : t.gableEast} metres={far.e} onPlace={place('e')} />
        <Distance side="s" wall={t.kneeSouth} metres={far.s} onPlace={place('s')} />
      </div>
    </section>
  )
}
