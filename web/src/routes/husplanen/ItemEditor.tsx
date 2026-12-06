// The editor card for the selected item: v41 `fieldsFor` (1593) + `infoHtml` +
// `warnBlock`, with sv/en labels (./messages.ts). Sliders edit continuously (the controller
// merges the burst into one undo step); number and select fields commit once.

import { Fragment, type ReactNode } from 'react'
import { LocateFixed } from 'lucide-react'
import { cm, type Geometry } from '../../lib/husplanen/attic'
import { FF } from '../../lib/husplanen/below'
import { SKY_SIZES, BED_SIZES } from '../../lib/husplanen/items'
import type { Item, PlanV2 } from '../../lib/husplanen/plan'
import { curvedPlan } from '../../lib/husplanen/stairs'
import { realWarnings, INFO_CODES, type Warning } from '../../lib/husplanen/warnings'
import { CheckField, CmField, RangeField, SelectField } from './controls'
import { fmt } from './fmt'
import { useMessages } from '../../components/LanguageProvider'
import { typeLabel, infoLines } from './itemText'
import { m } from './messages'
import { mt } from './textMessages'
import { warningText } from './warningText'

type Patch = Record<string, unknown>

const metres = (v: number) => `${fmt(v)} m`

export default function ItemEditor({
  geo, plan, item, warnings, holesOk, onPatch, onDone, onDuplicate, onDelete, onLocate, locatedCode, fixList,
}: {
  geo: Geometry
  plan: PlanV2
  item: Item
  warnings: readonly Warning[]
  holesOk: ReadonlySet<string>
  /** "Show where": point the 3D view at a warning's spot (each warning becomes a button). */
  onLocate?: (w: Warning) => void
  /** The warning whose spot is shown now. */
  locatedCode?: string | null
  /** Suggested fixes for the warning shown now (plan 152), under it. */
  fixList?: ReactNode
  onPatch: (patch: Patch) => void
  onDone: () => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  const t = useMessages(m).editor
  const tt = useMessages(mt)
  const id = (k: string) => `vp-f-${k}`
  const it = item
  const B = plan.options.below
  const set = (k: string) => (v: unknown) => onPatch({ [k]: v })
  const SIDES = [['N', t.north], ['S', t.south]] as const
  const compass = (rots: number[]) => rots.map((r) => [r, t.compass[r]] as [number, string])

  const pos = (xLabel = t.fromWest) => (
    <>
      <RangeField id={id('x')} label={xLabel} value={(it as { x: number }).x} min={0} max={geo.L} step={0.05} format={metres} onChange={set('x')} />
      <RangeField id={id('z')} label={t.across} value={(it as { z: number }).z} min={-geo.HALF} max={geo.HALF} step={0.05} format={metres} onChange={set('z')} />
    </>
  )
  const risersOptions = (per: number): [number, string][] => {
    const auto = Math.max(4, Math.round(FF(B) / per))
    return [
      [0, t.auto(auto, fmt((FF(B) / auto) * 100, 1))],
      ...[11, 12, 13, 14, 15, 16].map((n): [number, string] => [n, t.stepsEach(n, fmt((FF(B) / n) * 100, 1))]),
    ]
  }

  let fields: ReactNode = null
  switch (it.type) {
    case 'skylight':
      fields = (
        <>
          <SelectField id={id('slope')} label={t.roofSlope} value={it.slope} options={[['S', t.southSlope], ['N', t.northSlope]]} onChange={set('slope')} />
          <SelectField id={id('bay')} label={t.betweenRafters} value={it.bay} options={geo.BAYS.map((b, i) => [i, t.bay(i + 1, fmt(b.c))] as [number, string])} onChange={set('bay')} />
          <SelectField id={id('size')} label={t.sizeWH} value={it.size} options={Object.keys(SKY_SIZES).map((k) => [k, k] as [string, string])} onChange={set('size')} />
          <RangeField id={id('bottom')} label={t.bottomEdge} value={it.bottom} min={0.4} max={2} step={0.05} format={(v) => `${cm(v)} cm`} onChange={set('bottom')} />
        </>
      )
      break
    case 'wall':
      fields = (
        <>
          <RangeField id={id('x')} label={t.fromWest} value={it.x} min={0} max={geo.L} step={0.05} format={metres} onChange={set('x')} />
          <CheckField id={id('door')} label={t.doorOpening} checked={it.door} onChange={set('door')} />
          {it.door && (
            <>
              <RangeField id={id('doorZ')} label={t.doorPos} value={it.doorZ} min={-0.9} max={0.9} step={0.05} format={metres} onChange={set('doorZ')} />
              <SelectField id={id('swingTo')} label={t.opensToward} value={it.swingTo} options={[['E', t.east], ['W', t.west]]} onChange={set('swingTo')} />
              <SelectField id={id('hinge')} label={t.hingeOn} value={it.hinge} options={[['N', t.north], ['S', t.south]]} onChange={set('hinge')} />
            </>
          )}
        </>
      )
      break
    case 'closet':
      fields = (
        <>
          <SelectField id={id('wall')} label={t.against} value={it.wall} options={[['E', t.eastGable], ['W', t.westGable]]} onChange={set('wall')} />
          <SelectField id={id('side')} label={t.side} value={it.side} options={SIDES} onChange={set('side')} />
          <CheckField id={id('fit')} label={t.fitAround} checked={it.fit} onChange={set('fit')} />
          {!it.fit && (
            <>
              <CmField id={id('d')} label={t.gableDepth} value={it.d} min={30} max={150} onChange={set('d')} />
              <CmField id={id('len')} label={t.lenFromEaves} value={it.len} min={40} max={250} onChange={set('len')} />
            </>
          )}
        </>
      )
      break
    case 'storage':
      fields = (
        <>
          <RangeField id={id('x')} label={t.centreFromWest} value={it.x} min={0} max={geo.L} step={0.05} format={metres} onChange={set('x')} />
          <CmField id={id('w')} label={t.lenAlongWall} value={it.w} min={60} max={300} onChange={set('w')} />
          <CmField id={id('d')} label={t.depthFromKnee} value={it.d} min={50} max={160} onChange={set('d')} />
          <SelectField id={id('side')} label={t.against} value={it.side} options={[['N', t.northKnee], ['S', t.southKnee]]} onChange={set('side')} />
          <SelectField id={id('door')} label={t.door} value={it.door} options={[['slide', t.slide], ['hinge', t.hinge], ['none', t.none]]} onChange={set('door')} />
          <CheckField id={id('wrap')} label={t.wrap} checked={it.wrap} onChange={set('wrap')} />
        </>
      )
      break
    case 'spiral':
      fields = (
        <>
          <RangeField id={id('x')} label={t.centreFromWest} value={it.x} min={0} max={geo.L} step={0.05} format={metres} onChange={set('x')} />
          <RangeField id={id('z')} label={t.across} value={it.z} min={-geo.HALF} max={geo.HALF} step={0.05} format={metres} onChange={set('z')} />
          <SelectField id={id('rot')} label={t.bottomStepFacing} value={it.rot} onChange={set('rot')}
            options={compass([0, 45, 90, 135, 180, 225, 270, 315])} />
          <SelectField id={id('dir')} label={t.goesUp} value={it.dir} options={[['cw', t.clockwise], ['ccw', t.anticlockwise]]} onChange={set('dir')} />
          <CmField id={id('d')} label={t.diameter} value={it.d} min={110} max={240} onChange={set('d')} />
          <SelectField id={id('deg')} label={t.totalTurn} value={it.deg} onChange={set('deg')}
            options={[[270, t.turn270], [315, '315°'], [360, t.turn360], [405, '405°'], [450, '450°']]} />
          <SelectField id={id('risers')} label={t.numSteps} value={it.risers} options={risersOptions(0.19)} onChange={set('risers')} />
        </>
      )
      break
    case 'curved': {
      const P = curvedPlan(B, it)
      fields = (
        <>
          <RangeField id={id('x')} label={t.bottomStepFromWest} value={it.x} min={0} max={geo.L} step={0.05} format={metres} onChange={set('x')} />
          <RangeField id={id('z')} label={t.across} value={it.z} min={-geo.HALF} max={geo.HALF} step={0.05} format={metres} onChange={set('z')} />
          <SelectField id={id('rot')} label={t.startClimbing} value={it.rot} options={compass([0, 180, 90, 270])} onChange={set('rot')} />
          <SelectField id={id('turn')} label={t.turn} value={it.turn} options={[['L', t.turnLeft], ['R', t.turnRight], ['N', t.straight]]} onChange={set('turn')} />
          <SelectField id={id('risers')} label={t.numSteps} value={it.risers} options={risersOptions(0.185)} onChange={set('risers')} />
          {it.turn !== 'N' && <RangeField id={id('a')} label={t.stepsBeforeTurn} value={it.a} min={0} max={Math.max(0, P.n - 4)} step={1} format={(v) => t.steps(v)} onChange={set('a')} />}
          <CmField id={id('w')} label={t.width} value={it.w} min={60} max={140} onChange={set('w')} />
        </>
      )
      break
    }
    case 'stairs':
      fields = (
        <>
          {pos()}
          <SelectField id={id('rot')} label={t.direction} value={it.rot} onChange={set('rot')}
            options={[[0, t.arriveEast], [180, t.arriveWest], [90, t.arriveNorth], [270, t.arriveSouth]]} />
          <CmField id={id('w')} label={t.width} value={it.w} min={60} max={150} onChange={set('w')} />
          <CmField id={id('run')} label={t.openingLen} value={it.run} min={120} max={450} onChange={set('run')} />
          <CmField id={id('drop')} label={t.floorToFloor} value={it.drop} min={180} max={350} onChange={set('drop')} />
        </>
      )
      break
    default:
      fields = (
        <>
          {pos()}
          <RangeField id={id('rot')} label={t.rotation} value={it.rot} min={0} max={345} step={15} format={(v) => `${v}°`} onChange={set('rot')} />
          {it.type === 'bed' ? (
            <SelectField id={id('size')} label={t.bedSize} value={it.size} options={Object.keys(BED_SIZES).map((k) => [k, `${k} cm`] as [string, string])} onChange={set('size')} />
          ) : (
            <>
              <CmField id={id('w')} label={t.width} value={it.w} min={10} max={400} onChange={set('w')} />
              <CmField id={id('d')} label={t.depth} value={it.d} min={10} max={400} onChange={set('d')} />
              {it.type !== 'rug' && <CmField id={id('h')} label={t.height} value={it.h} min={10} max={260} onChange={set('h')} />}
            </>
          )}
        </>
      )
  }

  const info = infoLines(geo, plan, it, holesOk, tt)
  const real = realWarnings(warnings)
  return (
    <section className="vp-card" aria-label={t.edit(typeLabel(it.type, tt).toLowerCase())}>
      <h3>{typeLabel(it.type, tt)}</h3>
      {fields}
      {info.length > 0 && (
        <div className="vp-info">
          {info.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </div>
      )}
      <div className="vp-warns" aria-live="polite">
        {warnings.map((w, i) => {
          const info = INFO_CODES.has(w.code)
          const text = warningText(w, tt)
          // the whole warning is a "Show where" button: it points the 3D view at the spot
          return onLocate ? (
            <Fragment key={i}>
            <button
              type="button"
              className={(info ? 'vp-ok' : 'vp-warn') + ' vp-locate'}
              aria-label={t.showWhere(text)}
              aria-pressed={locatedCode === w.code}
              title={t.showWhereTitle}
              onClick={() => onLocate(w)}
            >
              <span className="vp-locate-text">{text}</span>
              <LocateFixed className="vp-locate-icon" size={16} strokeWidth={1.75} aria-hidden />
            </button>
            {locatedCode === w.code && fixList}
            </Fragment>
          ) : (
            <p key={i} className={info ? 'vp-ok' : 'vp-warn'}>
              {!info && <span className="vp-sr">{t.warning}</span>}
              {text}
            </p>
          )
        })}
        {real.length === 0 && <p className="vp-ok">{t.fits}</p>}
      </div>
      <div className="vp-actions">
        <button type="button" className="btn btn-ghost" onClick={onDone}>{t.done}</button>
        <button type="button" className="btn btn-ghost" onClick={onDuplicate}>{t.duplicate}</button>
        <button type="button" className="btn btn-ghost vp-danger" onClick={onDelete}>{t.delete}</button>
      </div>
    </section>
  )
}
