// What can be set on each kind of thing (plan 212). Numbers and choices are
// one step back with Undo each (`onPatch`); a slider is one step for the whole
// drag (`onSlide`). Limits are the ones a stored plan is held to.

import { useMessages } from '../../../../components/LanguageProvider'
import type { Geometry } from '../../../../lib/husplanen/attic'
import { FF } from '../../../../lib/husplanen/below'
import { BED_SIZES, SKY_SIZES } from '../../../../lib/husplanen/items'
import { isFurniture, type Placeable } from '../../../../lib/husplanen/placement'
import type { ClosetItem, CurvedItem, Item, PlanV2, SkylightItem, SpiralItem, StairsItem, StorageItem, WallItem } from '../../../../lib/husplanen/plan'
import { curvedPlan } from '../../../../lib/husplanen/stairs'
import { fmt } from '../../fmt'
import { mu } from '../../menuMessages'
import { m } from '../../messages'
import { Pick, Segs, Slide, Stepper, Tiles } from '../fields'
import NumBox from '../NumBox'
import { cmText, nextRisers, numText, toCm } from '../numbers'
import { Switch } from '../Surface'
import WallDistances from './WallDistances'

export type Patch = Record<string, unknown>
interface FormProps<T extends Item> {
  geo: Geometry
  plan: PlanV2
  item: T
  onPatch: (patch: Patch) => void
  onSlide: (patch: Patch) => void
}

/** The fewest and the most steps that can be chosen for new stairs. */
const RISERS = [11, 16] as const

/** One dimension of the thing in a box, in cm. */
function Size<K extends string>({ item, k, label, min, max, wide, onPatch }: { item: Record<K, number>; k: K; label: string; min: number; max: number; wide?: boolean; onPatch: (patch: Patch) => void }) {
  return <NumBox wide={wide} label={label} unit="cm" value={toCm(item[k])} min={min} max={max} decimals={1} onChange={(v) => onPatch({ [k]: v / 100 })} />
}

function useAlong(geo: Geometry) {
  const t = useMessages(mu).adjust
  const across = (z: number) => {
    const n = Math.round(z * 100)
    return n === 0 ? t.middle : n < 0 ? t.northOfMiddle(-n) : t.southOfMiddle(n)
  }
  return {
    along: (x: number, onSlide: (patch: Patch) => void) => (
      <Slide label={t.along} value={x} min={0} max={geo.L} step={0.05} out={`${cmText(x)} cm`} ends={[t.west, t.east]} onChange={(v) => onSlide({ x: v })} />
    ),
    across: (label: string, z: number, reach: number, onChange: (v: number) => void) => (
      <Slide label={label} value={z} min={-reach} max={reach} step={0.05} out={across(z)} ends={[t.north, t.south]} onChange={onChange} />
    ),
  }
}

function FurnitureForm({ geo, plan, item, onPatch, onSlide }: FormProps<Placeable>) {
  const t = useMessages(mu).adjust
  const te = useMessages(m).editor
  return (
    <>
      <WallDistances geo={geo} plan={plan} item={item} onPatch={onPatch} />
      {item.type === 'bed' ? (
        <Pick label={te.bedSize} value={item.size} options={(Object.keys(BED_SIZES) as (keyof typeof BED_SIZES)[]).map((k) => ({ value: k, text: `${k} cm` }))} onChange={(size) => onPatch({ size })} />
      ) : (
        <>
          <div className="vp-sub"><h3>{t.size}</h3></div>
          <div className="vp-nums is-sizes">
            <Size item={item} k="w" label={te.width} min={10} max={400} onPatch={onPatch} />
            <Size item={item} k="d" label={te.depth} min={10} max={400} onPatch={onPatch} />
            {item.type !== 'rug' && <Size item={item} k="h" label={te.height} min={10} max={260} onPatch={onPatch} />}
          </div>
        </>
      )}
      <Slide label={te.rotation} value={item.rot} min={0} max={345} step={15} out={`${item.rot}°`} onChange={(rot) => onSlide({ rot })} />
    </>
  )
}

/** The door of a partition wall as on a map: north is up. */
function WallPicture({ to, hinge }: { to: 'E' | 'W'; hinge: 'N' | 'S' }) {
  const h = hinge === 'N' ? 18 : 50
  const o = hinge === 'N' ? 50 : 18
  const x = to === 'E' ? 68 : 4
  return (
    <svg viewBox="0 0 72 68" aria-hidden="true">
      <path className="is-sweep" d={`M36 ${h}H${x}A32 32 0 0 ${(to === 'E') === (hinge === 'N') ? 1 : 0} 36 ${o}Z`} />
      <path className="is-wall" d="M36 2V18M36 50V66" />
      <path className="is-leaf" d={`M36 ${h}H${x}`} />
    </svg>
  )
}
const WALL_WAYS = [['W', 'N'], ['W', 'S'], ['E', 'N'], ['E', 'S']] as const

function WallForm({ geo, item, onPatch, onSlide }: FormProps<WallItem>) {
  const t = useMessages(mu)
  const pos = useAlong(geo)
  return (
    <>
      {pos.along(item.x, onSlide)}
      <Switch on={item.door} onChange={(door) => onPatch({ door })}>{t.adjust.doorway}</Switch>
      {item.door && (
        <>
          <Tiles
            label={t.measure.opens}
            tiles={WALL_WAYS.map(([swingTo, hinge]) => ({
              key: swingTo + hinge,
              picture: <WallPicture to={swingTo} hinge={hinge} />,
              title: t.adjust.opensTo[swingTo],
              text: t.adjust.hinge[hinge],
              on: item.swingTo === swingTo && item.hinge === hinge,
              onPick: () => onPatch({ swingTo, hinge }),
            }))}
          />
          {pos.across(t.adjust.doorAcross, item.doorZ, 0.9, (doorZ) => onSlide({ doorZ }))}
        </>
      )}
    </>
  )
}

function SkylightForm({ geo, item, onPatch, onSlide }: FormProps<SkylightItem>) {
  const t = useMessages(mu).adjust
  const te = useMessages(m).editor
  const bays = geo.BAYS.map((b, i) => ({ value: i, text: String(i + 1), hint: te.bay(i + 1, fmt(b.c)) }))
  return (
    <>
      <Segs label={t.slope} value={item.slope} options={[{ value: 'S', text: t.south }, { value: 'N', text: t.north }]} onChange={(slope) => onPatch({ slope })} />
      {bays.length <= 9
        ? <Segs label={t.bay} value={item.bay} options={bays} onChange={(bay) => onPatch({ bay })} />
        : <Pick label={t.bay} value={item.bay} options={bays.map((b) => ({ value: b.value, text: b.hint }))} onChange={(bay) => onPatch({ bay })} />}
      <Pick label={t.skySize} value={item.size} options={(Object.keys(SKY_SIZES) as (keyof typeof SKY_SIZES)[]).map((k) => ({ value: k, text: k.replace('×', ' × ') }))} onChange={(size) => onPatch({ size })} />
      <Slide label={te.bottomEdge} value={item.bottom} min={0.4} max={2} step={0.05} out={`${cmText(item.bottom)} cm`} onChange={(bottom) => onSlide({ bottom })} />
    </>
  )
}

function ClosetForm({ item, onPatch }: FormProps<ClosetItem>) {
  const t = useMessages(mu).adjust
  const te = useMessages(m).editor
  return (
    <>
      <Segs label={te.against} value={item.wall} options={[{ value: 'W', text: t.gableWest }, { value: 'E', text: t.gableEast }]} onChange={(wall) => onPatch({ wall })} />
      <Segs label={te.side} value={item.side} options={[{ value: 'N', text: t.north }, { value: 'S', text: t.south }]} onChange={(side) => onPatch({ side })} />
      <Switch on={item.fit} onChange={(fit) => onPatch({ fit })}>{te.fitAround}</Switch>
      {!item.fit && (
        <>
          <Size wide item={item} k="d" label={te.gableDepth} min={30} max={150} onPatch={onPatch} />
          <Size wide item={item} k="len" label={te.lenFromEaves} min={40} max={250} onPatch={onPatch} />
        </>
      )}
    </>
  )
}

function StorageForm({ geo, item, onPatch, onSlide }: FormProps<StorageItem>) {
  const t = useMessages(mu).adjust
  const te = useMessages(m).editor
  return (
    <>
      {useAlong(geo).along(item.x, onSlide)}
      <Segs label={te.against} value={item.side} options={[{ value: 'N', text: t.kneeNorth }, { value: 'S', text: t.kneeSouth }]} onChange={(side) => onPatch({ side })} />
      <Size wide item={item} k="w" label={te.lenAlongWall} min={60} max={300} onPatch={onPatch} />
      <Size wide item={item} k="d" label={te.depthFromKnee} min={50} max={160} onPatch={onPatch} />
      <Segs label={te.door} value={item.door} options={[{ value: 'slide', text: te.slide }, { value: 'hinge', text: te.hinge }, { value: 'none', text: te.none }]} onChange={(door) => onPatch({ door })} />
      <Switch on={item.wrap} onChange={(wrap) => onPatch({ wrap })}>{te.wrap}</Switch>
    </>
  )
}

/** How many steps up: chosen, or worked out from the height between the floors. */
function Risers({ plan, item, per, onPatch }: { plan: PlanV2; item: SpiralItem | CurvedItem; per: number; onPatch: (patch: Patch) => void }) {
  const t = useMessages(mu).adjust
  const te = useMessages(m).editor
  const height = FF(plan.options.below)
  const auto = Math.max(4, Math.round(height / per))
  const n = item.risers || auto
  const [min, max] = RISERS
  const go = (by: 1 | -1) => () => onPatch({ risers: nextRisers(n, by, min, max) })
  return (
    <Stepper label={te.numSteps} value={te.steps(n)} sub={t.each(numText((height / n) * 100))} fewer={t.fewer} more={t.more} onFewer={n > min ? go(-1) : undefined} onMore={n < max ? go(1) : undefined}>
      <button type="button" className="vp-text" aria-pressed={!item.risers} disabled={!item.risers} onClick={() => onPatch({ risers: 0 })}>{t.choose}</button>
    </Stepper>
  )
}

function SpiralForm({ geo, plan, item, onPatch, onSlide }: FormProps<SpiralItem>) {
  const t = useMessages(mu).adjust
  const te = useMessages(m).editor
  const pos = useAlong(geo)
  return (
    <>
      {pos.along(item.x, onSlide)}
      {pos.across(t.across, item.z, geo.HALF, (z) => onSlide({ z }))}
      <Pick label={te.bottomStepFacing} value={item.rot} options={[0, 45, 90, 135, 180, 225, 270, 315].map((r) => ({ value: r, text: te.compass[r] }))} onChange={(rot) => onPatch({ rot })} />
      <Segs label={te.goesUp} value={item.dir} options={[{ value: 'cw', text: t.clockwise, hint: te.clockwise }, { value: 'ccw', text: t.anticlockwise, hint: te.anticlockwise }]} onChange={(dir) => onPatch({ dir })} />
      <Pick label={te.totalTurn} value={item.deg} options={[{ value: 270, text: te.turn270 }, { value: 315, text: '315°' }, { value: 360, text: te.turn360 }, { value: 405, text: '405°' }, { value: 450, text: '450°' }]} onChange={(deg) => onPatch({ deg })} />
      <Risers plan={plan} item={item} per={0.19} onPatch={onPatch} />
      <Size wide item={item} k="d" label={te.diameter} min={110} max={240} onPatch={onPatch} />
    </>
  )
}

function CurvedForm({ geo, plan, item, onPatch, onSlide }: FormProps<CurvedItem>) {
  const t = useMessages(mu).adjust
  const te = useMessages(m).editor
  const pos = useAlong(geo)
  const most = Math.max(0, curvedPlan(plan.options.below, item).n - 4)
  return (
    <>
      {pos.along(item.x, onSlide)}
      {pos.across(t.across, item.z, geo.HALF, (z) => onSlide({ z }))}
      <Segs label={t.climbs} value={item.rot} options={[0, 180, 90, 270].map((r) => ({ value: r, text: te.compass[r] }))} onChange={(rot) => onPatch({ rot })} />
      <Segs label={te.turn} value={item.turn} options={[{ value: 'L', text: t.left, hint: te.turnLeft }, { value: 'R', text: t.right, hint: te.turnRight }, { value: 'N', text: t.notAtAll, hint: te.straight }]} onChange={(turn) => onPatch({ turn })} />
      <Risers plan={plan} item={item} per={0.185} onPatch={onPatch} />
      {item.turn !== 'N' && <Slide label={te.stepsBeforeTurn} value={item.a} min={0} max={most} step={1} out={te.steps(item.a)} onChange={(a) => onSlide({ a })} />}
      <Size wide item={item} k="w" label={te.width} min={60} max={140} onPatch={onPatch} />
    </>
  )
}

function StairsForm({ geo, item, onPatch, onSlide }: FormProps<StairsItem>) {
  const t = useMessages(mu).adjust
  const te = useMessages(m).editor
  const pos = useAlong(geo)
  return (
    <>
      {pos.along(item.x, onSlide)}
      {pos.across(t.across, item.z, geo.HALF, (z) => onSlide({ z }))}
      <Segs label={t.arrives} value={item.rot} options={[0, 180, 90, 270].map((r) => ({ value: r, text: te.compass[r] }))} onChange={(rot) => onPatch({ rot })} />
      <Size wide item={item} k="w" label={te.width} min={60} max={150} onPatch={onPatch} />
      <Size wide item={item} k="run" label={te.openingLen} min={120} max={450} onPatch={onPatch} />
      <Size wide item={item} k="drop" label={te.floorToFloor} min={180} max={350} onPatch={onPatch} />
    </>
  )
}

export default function ItemForm({ item, ...rest }: FormProps<Item>) {
  if (isFurniture(item)) return <FurnitureForm item={item} {...rest} />
  switch (item.type) {
    case 'wall': return <WallForm item={item} {...rest} />
    case 'skylight': return <SkylightForm item={item} {...rest} />
    case 'closet': return <ClosetForm item={item} {...rest} />
    case 'storage': return <StorageForm item={item} {...rest} />
    case 'spiral': return <SpiralForm item={item} {...rest} />
    case 'curved': return <CurvedForm item={item} {...rest} />
    case 'stairs': return <StairsForm item={item} {...rest} />
  }
}
