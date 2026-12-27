// The View tray (plan 212): where to look from, in which light, and what to
// show. How you look at the plan is kept per device and is not part of the
// plan; only "Floor below" is, since it belongs to the house.

import { useMemo, type ReactNode, type RefObject } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { Geometry } from '../../../lib/husplanen/attic'
import { SUN_IDS } from '../../../lib/husplanen/items'
import { cameraPresets } from '../../../lib/husplanen/measure'
import { BELOW_LAMP_DEF, type PlanV2, type ViewPrefs } from '../../../lib/husplanen/plan'
import { mu } from '../menuMessages'
import { m } from '../messages'
import { patchBelow } from '../planOps'
import type { CameraPresetId, SceneHandle } from '../scene/Scene'
import { todayMonthDay } from '../viewPrefs'
import { Switch, Tray } from './Surface'
import { useThumbnails } from './useThumbnails'

const CAMERA_IDS: readonly CameraPresetId[] = ['overview', 'plan', 'east', 'eye', 'below', 'section']

/** The light's id here: one of the presets, or the real sun. */
const REAL_SUN = 'real'
const LIGHTS: readonly { id: ViewPrefs['sun'] | typeof REAL_SUN; sky: string }[] = [
  ...SUN_IDS.map((id) => ({
    id,
    sky: {
      morning: 'linear-gradient(165deg, #9fc0d8, #f6d9ae 70%, #f3b878)',
      midday: 'linear-gradient(#5f9ed0, #cfe5f2)',
      evening: 'linear-gradient(165deg, #6d7fa6, #e59a6a 65%, #c9603f)',
      overcast: 'linear-gradient(#a9b0b3, #d8dad8)',
      night: 'radial-gradient(circle at 50% 75%, #f5c679, #4b3b33 45%, #151a26)',
    }[id],
  })),
  { id: REAL_SUN, sky: 'conic-gradient(from 200deg, #151a26, #e59a6a, #9fd0ee, #f6d9ae, #e59a6a, #151a26)' },
]

export default function ViewTray({ geo, plan, view, camera, sceneRef, onCamera, onView, onChange, onSite, sun }: {
  geo: Geometry
  plan: PlanV2
  view: ViewPrefs
  /** The camera the view was last sent to, while it is still there. */
  camera: CameraPresetId | null
  sceneRef: RefObject<SceneHandle | null>
  onCamera: (id: CameraPresetId) => void
  onView: (v: ViewPrefs) => void
  onChange: (next: PlanV2) => void
  onSite: () => void
  /** The real sun's date and time, while the light is the real sun. */
  sun?: ReactNode
}) {
  const t = useMessages(mu)
  const cameras = useMessages(m).cameras
  const poses = useMemo(() => {
    const all = cameraPresets(geo, plan)
    return CAMERA_IDS.map((id) => all[id])
  }, [geo, plan])
  const key = useMemo(() => ({ plan, view }), [plan, view])
  const canvas = useThumbnails(sceneRef, poses, key)
  const light = view.sunMode === 'real' ? REAL_SUN : view.sun
  const v = t.view
  const pref = (k: 'zones' | 'dims' | 'rafters' | 'cutaway' | 'doorSwings' | 'locked') => (
    <Switch on={view[k]} onChange={(on) => onView({ ...view, [k]: on })}>{v[k]}</Switch>
  )
  return (
    <Tray label={t.dock.view} className="vp-viewtray">
      <div className="vp-cams" role="group" aria-label={v.camera}>
        <h3>{v.camera}</h3>
        <div>
          {CAMERA_IDS.map((id, i) => (
            <button key={id} type="button" aria-pressed={camera === id} onClick={() => onCamera(id)}>
              <canvas ref={canvas(i)} width={216} height={135} aria-hidden="true" />
              {cameras[id as keyof typeof cameras]}
            </button>
          ))}
        </div>
      </div>
      <div className="vp-lights" role="group" aria-label={v.light}>
        <h3>
          {v.light}
          <button type="button" className="vp-text" onClick={onSite}>{t.drawers.site}</button>
        </h3>
        <div>
          {LIGHTS.map(({ id, sky }) => (
            <button
              key={id}
              type="button"
              aria-pressed={light === id}
              onClick={() => {
                if (light === id) return
                onView(id === REAL_SUN ? { ...view, sunMode: 'real', sunDate: todayMonthDay() } : { ...view, sunMode: 'preset', sun: id })
              }}
            >
              <i style={{ background: sky }} aria-hidden="true" />
              {v.lights[id]}
            </button>
          ))}
        </div>
        {sun}
      </div>
      <div className="vp-switches" role="group" aria-label={v.visible}>
        <h3>{v.visible}</h3>
        {pref('zones')}
        {pref('dims')}
        {pref('rafters')}
        {pref('cutaway')}
        {pref('doorSwings')}
        <Switch on={plan.options.below.show} onChange={(show) => onChange(patchBelow(plan, { show }))}>{v.below}</Switch>
        <Switch on={view.belowLamp > 0} onChange={(on) => onView({ ...view, belowLamp: on ? BELOW_LAMP_DEF : 0 })}>{v.hallLamp}</Switch>
        <Switch on={view.quality === 'nice'} onChange={(on) => onView({ ...view, quality: on ? 'nice' : 'fast' })}>{v.nice}</Switch>
        {pref('locked')}
      </div>
    </Tray>
  )
}
