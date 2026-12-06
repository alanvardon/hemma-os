// Room tab: view options (per device), the attic's own measurements (A1–A8),
// the floor below with its doors, knee-wall and insulated-ceiling bays, and the
// east-gable window. v41 Room tab (1700–1771, 2043–2080).

import { useMemo } from 'react'
import { cm, type Geometry } from '../../lib/husplanen/attic'
import { FF } from '../../lib/husplanen/below'
import { doorSwingConflicts } from '../../lib/husplanen/doors'
import { gableWindowFit, SUN_IDS } from '../../lib/husplanen/items'
import { defaultSwing, type BelowDoor, type Below, type PlanV2, type ViewPrefs } from '../../lib/husplanen/plan'
import { CheckField, CmField, CmInput, NumField, Row, SelectField } from './controls'
import { patchAttic, patchBelow, patchGable, patchSite, toggleBay } from './planOps'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'
import { compassLabel } from './sunText'
import { mt } from './textMessages'
import { todayMonthDay } from './viewPrefs'

/** The lighting select's value for the real sun (the other values are the preset ids). */
const REAL_SUN = 'real'
const LIGHT_IDS: string[] = [...SUN_IDS, REAL_SUN]

// [key, min cm, max cm] for the floor-below numbers (v41 renderBelow rows); labels in messages.ts.
const BELOW_ROWS: [keyof Below, number, number][] = [
  ['ceil', 180, 320],
  ['slab', 10, 60],
  ['hallLen', 100, 850],
  ['hall', 60, 300],
  ['hw', 120, 240],
  ['len', 60, 500],
  ['sw', 60, 200],
  ['east', 0, 600],
  ['off', 0, 200],
  ['screen', 0, 500],
  ['fill', 0, 50],
  ['ret', 0, 200],
]

// A-measurements: [key, min, max, count?] in display units; labels in messages.ts.
const ATTIC_ROWS: [keyof Geometry['attic'], number, number, boolean?][] = [
  ['len', 400, 1500],
  ['knee', 100, 440],
  ['kneeH', 0, 160],
  ['ridge', 180, 400],
  ['r0', 5, 300],
  ['cc', 30, 200],
  ['rn', 1, 20, true],
  ['rd', 8, 35],
  ['rw', 3, 12],
]

export default function RoomPanel({
  geo, plan, view, onView, onChange, onMeasure,
}: {
  geo: Geometry
  plan: PlanV2
  view: ViewPrefs
  onView: (v: ViewPrefs) => void
  onChange: (next: PlanV2) => void
  onMeasure: (code: string) => void
}) {
  const t = useMessages(m).room
  const e = useMessages(m).editor
  const w = useMessages(m).measure.warning
  const tt = useMessages(mt)
  const B = plan.options.below
  const g = plan.options.gable
  const K = plan.options.knee
  const board = plan.options.board
  const setDoor = (i: number, patch: Partial<BelowDoor>) =>
    onChange(patchBelow(plan, { doors: B.doors.map((d, k) => (k === i ? { ...d, ...patch } : d)) }))
  const site = plan.options.site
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
        <h2>{t.lightView}</h2>
        <p className="vp-note">{t.deviceOnly}</p>
        <SelectField
          id="vp-sun"
          label={t.lighting}
          value={view.sunMode === 'real' ? REAL_SUN : view.sun}
          options={LIGHT_IDS.map((s) => [s, t.sun[s]] as [string, string])}
          onChange={(v) => {
            if (v === REAL_SUN) {
              if (view.sunMode !== 'real') onView({ ...view, sunMode: 'real', sunDate: todayMonthDay() })
            } else onView({ ...view, sunMode: 'preset', sun: v as ViewPrefs['sun'] })
          }}
        />
        {view.sunMode === 'real' && <p className="vp-note">{t.realSunNote}</p>}
        <SelectField id="vp-quality" label={t.quality} value={view.quality} options={[['nice', t.qualityHigh], ['fast', t.qualityFast]]} onChange={(quality) => onView({ ...view, quality })} />
        <Row id="vp-below-lamp" label={t.hallLight} out={view.belowLamp > 0 ? `${Math.round(view.belowLamp * 100)} %` : t.off}>
          <input
            id="vp-below-lamp"
            className="vp-dimmer"
            type="range"
            min={0}
            max={100}
            step={10}
            value={Math.round(view.belowLamp * 100)}
            aria-valuetext={view.belowLamp > 0 ? `${Math.round(view.belowLamp * 100)} %` : t.off}
            onChange={(e) => onView({ ...view, belowLamp: Number(e.target.value) / 100 })}
          />
        </Row>
        <CheckField id="vp-zones" label={t.zones} checked={view.zones} onChange={(zones) => onView({ ...view, zones })} />
        <CheckField id="vp-rafters" label={t.rafters} checked={view.rafters} onChange={(rafters) => onView({ ...view, rafters })} />
        <CheckField id="vp-cutaway" label={t.cutaway} checked={view.cutaway} onChange={(cutaway) => onView({ ...view, cutaway })} />
        <CheckField id="vp-dims" label={t.dims} checked={view.dims} onChange={(dims) => onView({ ...view, dims })} />
        <CheckField id="vp-door-swings" label={t.doorSwings} checked={view.doorSwings} onChange={(doorSwings) => onView({ ...view, doorSwings })} />
        {view.doorSwings && <p className="vp-note">{t.doorSwingsNote}</p>}
      </div>

      <div className="vp-group">
        <h2>{t.sunSite}</h2>
        <p className="vp-note">{t.sunSiteNote}</p>
        <div className="vp-card">
          <div className="vp-orient">
            <NumField
              id="vp-site-bearing"
              label={t.orientation}
              value={site.ridgeBearing}
              min={0}
              max={359}
              unit="°"
              onChange={(ridgeBearing) => onChange(patchSite(plan, { ridgeBearing }))}
            />
            <div className="vp-compass-box">
              <svg className="vp-compass" viewBox="-24 -24 48 48" role="img" aria-label={t.ridgePoints(compassLabel(site.ridgeBearing, tt))}>
                <circle r="21" className="vp-compass-ring" />
                <text y="-12" className="vp-compass-n" textAnchor="middle" aria-hidden="true">N</text>
                <g transform={`rotate(${site.ridgeBearing})`}>
                  <path d="M0 -12 L5 -1 L1.6 -1 L1.6 12 L-1.6 12 L-1.6 -1 L-5 -1 Z" className="vp-compass-arrow" transform="translate(0 3)" />
                </g>
              </svg>
              <span className="vp-compass-label" aria-hidden="true">{compassLabel(site.ridgeBearing, tt)}</span>
            </div>
          </div>
          <p className="vp-note">{t.orientNote}</p>
          <NumField id="vp-site-lat" label={t.lat} value={site.lat} min={55} max={69} decimals={1} unit="°N" onChange={(lat) => onChange(patchSite(plan, { lat }))} />
          <NumField id="vp-site-lon" label={t.lon} value={site.lon} min={10} max={25} decimals={1} unit="°E" onChange={(lon) => onChange(patchSite(plan, { lon }))} />
          <p className="vp-note">{t.siteNote}</p>
        </div>
      </div>

      <div className="vp-group">
        <h2>{t.atticMeasurements}</h2>
        <p className="vp-note">{t.atticNote}</p>
        <div className="vp-card">
          {ATTIC_ROWS.map(([k, min, max, count]) => (
            <CmField
              key={k}
              id={`vp-a-${k}`}
              label={t.attic[k]}
              value={plan.options.attic[k]}
              min={min}
              max={max}
              count={count}
              onChange={(v) => onChange(patchAttic(plan, { [k]: v }))}
            />
          ))}
        </div>
      </div>

      <div className="vp-group">
        <h2>{t.floorBelow}</h2>
        <div className="vp-card">
          <button type="button" className="btn btn-primary" onClick={() => onMeasure('B1')}>
            {t.measureBelow}
          </button>
          <CheckField id="vp-b-show" label={t.showBelow} checked={B.show} onChange={(show) => onChange(patchBelow(plan, { show }))} />
          <SelectField id="vp-b-side" label={t.stairwellSide} value={B.side} options={[['S', t.southName], ['N', t.northName]]} onChange={(side) => onChange(patchBelow(plan, { side }))} />
          {BELOW_ROWS.map(([k, min, max]) => (
            <CmField key={k} id={`vp-b-${k}`} label={t.below[k]} value={B[k] as number} min={min} max={max} onChange={(v) => onChange(patchBelow(plan, { [k]: v }))} />
          ))}

          <h3 className="vp-sub">{t.doorsBelow}</h3>
          {B.doors.length > 0 && (
            <div className="vp-doors">
              <div className="vp-door vp-door-head" aria-hidden="true">
                {t.doorHead.split('\n').map((h, i) => (
                  <span key={i}>{h}</span>
                ))}
              </div>
              {B.doors.map((d, i) => {
                const at = d.wall === 'W' ? t.doorAtN : t.doorAtE
                const hit = swingHits.get(i)
                return (
                  <div className="vp-door" key={i}>
                    <select aria-label={t.doorWall(i + 1)} value={d.wall} onChange={(e) => setDoor(i, { wall: e.target.value as BelowDoor['wall'] })}>
                      <option value="S">{t.wallSouth}</option>
                      <option value="N">{t.wallNorth}</option>
                      <option value="W">{t.wallWest}</option>
                    </select>
                    <select
                      aria-label={t.doorType(i + 1)}
                      value={d.kind}
                      onChange={(e) => {
                        const kind = e.target.value as BelowDoor['kind']
                        setDoor(i, { kind, swing: defaultSwing(kind) }) // a new type starts with its usual swing
                      }}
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
                    <button type="button" className="btn btn-ghost" aria-label={t.removeDoor(i + 1)} onClick={() => onChange(patchBelow(plan, { doors: B.doors.filter((_, k) => k !== i) }))}>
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
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => onChange(patchBelow(plan, { doors: [...B.doors, { wall: 'S', at: 1.5, w: 0.82, kind: 'door', flip: false, swing: 'room' }] }))}
          >
            {t.addDoor}
          </button>
          <p className="vp-note">{t.floorToFloorNote(cm(FF(B)))}</p>
        </div>
      </div>

      <div className="vp-group">
        <h2>{t.kneeWalls}</h2>
        <div className="vp-card">
          <p className="vp-note">{t.kneeNote}</p>
          {([['N', e.north], ['S', e.south]] as const).map(([side, label]) => (
            <fieldset className="vp-bays" key={side}>
              <legend>{label}</legend>
              {geo.BAYS.map((_, i) => (
                <label key={i}>
                  <input
                    type="checkbox"
                    aria-label={t.bayOpen(label, i + 1)}
                    checked={K[side].includes(i)}
                    onChange={(e) => onChange({ ...plan, options: { ...plan.options, knee: { ...K, [side]: toggleBay(K[side], i, e.target.checked) } } })}
                  />
                  <span>{i + 1}</span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </div>

      <div className="vp-group">
        <h2>{t.insulated}</h2>
        <div className="vp-card">
          <p className="vp-note">{t.insulatedNote(cm(geo.RAFT_D), cm(geo.BOARD_D), cm(geo.BOARD_DY), cm(geo.H - geo.BOARD_DY))}</p>
          <fieldset className="vp-bays">
            <legend>{t.baysFromWest}</legend>
            {geo.BAYS.map((_, i) => (
              <label key={i}>
                <input
                  type="checkbox"
                  aria-label={t.bayInsulated(i + 1)}
                  checked={board.includes(i)}
                  onChange={(e) => onChange({ ...plan, options: { ...plan.options, board: toggleBay(board, i, e.target.checked) } })}
                />
                <span>{i + 1}</span>
              </label>
            ))}
          </fieldset>
        </div>
      </div>

      <div className="vp-group">
        <h2>{t.gable}</h2>
        <div className="vp-card">
          <CheckField id="vp-g-on" label={t.gableOn} checked={g.on} onChange={(on) => onChange(patchGable(plan, { on }))} />
          <CmField id="vp-g-w" label={t.gableW} value={g.w} min={30} max={250} disabled={!g.on} onChange={(w) => onChange(patchGable(plan, { w }))} />
          <CmField id="vp-g-h" label={t.gableH} value={g.h} min={30} max={220} disabled={!g.on} onChange={(h) => onChange(patchGable(plan, { h }))} />
          <CmField id="vp-g-sill" label={t.gableSill} value={g.sill} min={0} max={200} disabled={!g.on} onChange={(sill) => onChange(patchGable(plan, { sill }))} />
          <CmField id="vp-g-off" label={t.gableOff} value={g.off} min={-150} max={150} disabled={!g.on} onChange={(off) => onChange(patchGable(plan, { off }))} />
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
    </div>
  )
}
