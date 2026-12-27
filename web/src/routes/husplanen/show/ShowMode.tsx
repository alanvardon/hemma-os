// "Show" (plan 212): the tour of the plan, for whoever the plan is shown to.
// Everything else on the page is gone; there is the picture, a few words, and
// a bar that leaves when nobody reaches for it. Nothing here can change the
// plan or how the 3D view is set up: the page draws the view with its own
// light while this is on (`onLight`) and has its settings back when it goes.

import { Camera as CameraIcon, CircleAlert, Footprints, House, Maximize, Minimize, Pause, Play, SkipBack, SkipForward, SunMoon, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { Geometry } from '../../../lib/husplanen/attic'
import { SUN_IDS, type SunId } from '../../../lib/husplanen/items'
import type { Camera } from '../../../lib/husplanen/measure'
import type { PlanV2 } from '../../../lib/husplanen/plan'
import { tour, type Shot } from '../../../lib/husplanen/tour'
import type { Zones } from '../../../lib/husplanen/zones'
import { mu } from '../menuMessages'
import { m } from '../messages'
import type { SceneHandle } from '../scene/Scene'
import { mt } from '../textMessages'
import { useMedia } from '../../../lib/useMedia'
import { shotText } from './shotText'
import { useTour, type Away } from './useTour'

const ICON = { size: 20, strokeWidth: 1.6, 'aria-hidden': true } as const
/** The bar and the pointer leave after this long without a sign of anybody. */
const QUIET_MS = 3200

/** Daylight shots keep the light the view has, unless that is too dark to show a room by. */
const dayLight = (sun: SunId): SunId => (sun === 'night' || sun === 'overcast' ? 'morning' : sun)

export interface ShowModeProps {
  geo: Geometry
  plan: PlanV2
  planName: string
  zones: Zones
  sceneRef: RefObject<SceneHandle | null>
  /** The 3D view's box: a press or the wheel on it takes the camera over. */
  viewRef: RefObject<HTMLElement | null>
  sceneUp: boolean
  away: Away
  home: Camera | null
  /** The light the view has outside the show. */
  ownLight: SunId
  /** The light it has now. */
  light: SunId
  onLight: (sun: SunId) => void
  /** The plan is not saved: what is wrong, in full. */
  trouble: string | null
  fullScreen?: { on: boolean; toggle: () => void }
  onWalk: () => void
  /** The realistic room, for whoever has its file in this browser. */
  onRealistic?: () => void
  onPhoto: () => void
  onLeave: () => void
}

export default function ShowMode(p: ShowModeProps) {
  const { geo, plan, zones, sceneRef, viewRef, sceneUp, away, home, ownLight, light, onLight, trouble, onLeave } = p
  const tu = useMessages(mu)
  const t = tu.show
  const tt = useMessages(mt)
  const tools = useMessages(m).viewTools
  const tall = useMedia('(max-aspect-ratio: 1/1)')
  const shots = useMemo(() => tour(geo, plan, { tall, zones }), [geo, plan, tall, zones])
  /** Picked in the bar: from then on instead of daylight. */
  const [picked, setPicked] = useState<SunId | null>(null)
  const setFor = (kind: Shot['light']): boolean => {
    const want = kind === 'night' ? 'night' : picked ?? dayLight(ownLight)
    if (want !== light) onLight(want)
    return want !== light
  }
  const { state, go, step, play, pause, letGo, whenStill } = useTour({ shots, sceneRef, ready: sceneUp, away, home, onLight: setFor })
  const { at, playing, cut, moving, ended, run } = state
  const shot = shots[Math.min(at, shots.length - 1)]
  const text = shotText(shot, p.planName, geo, plan, tu, tt)

  const bar = useRef<HTMLDivElement>(null)
  const playBtn = useRef<HTMLButtonElement>(null)
  const againBtn = useRef<HTMLButtonElement>(null)
  /** What the walk, the photo or the room was opened with: focus comes back to it. */
  const from = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (away) return
    ;(from.current ?? playBtn.current)?.focus({ preventScroll: true })
    from.current = null
  }, [away])
  const wasEnded = useRef(false)
  useEffect(() => {
    if (ended) againBtn.current?.focus({ preventScroll: true })
    else if (wasEnded.current && document.activeElement === document.body) playBtn.current?.focus({ preventScroll: true })
    wasEnded.current = ended
  }, [ended])
  const leaveFor = (go: () => void) => (e: MouseEvent<HTMLElement>) => {
    from.current = e.currentTarget
    go()
  }

  // a press on the view, or its wheel, is the person taking the camera
  useEffect(() => {
    const view = viewRef.current
    if (away || !view) return
    view.addEventListener('pointerdown', letGo)
    view.addEventListener('wheel', letGo, { passive: true })
    return () => {
      view.removeEventListener('pointerdown', letGo)
      view.removeEventListener('wheel', letGo)
    }
  }, [viewRef, away, sceneUp, letGo])

  const toggle = playing ? pause : play
  useEffect(() => {
    // the walk, the photo and the room have their own keys
    if (away) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') onLeave()
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        if (!e.repeat) step(e.key === 'ArrowLeft' ? -1 : 1)
      } else if (e.key === ' ') {
        // a button reached with Tab is pressed with it, as anywhere else
        if ((e.target as Element | null)?.closest?.('button')?.matches(':focus-visible')) return
        e.preventDefault()
        if (!e.repeat) toggle()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [away, onLeave, step, toggle])

  const [quiet, setQuiet] = useState(false)
  const stays = !playing || !!away || !!trouble
  useEffect(() => {
    if (stays) return
    let timer: ReturnType<typeof setTimeout>
    const wake = () => {
      setQuiet(false)
      clearTimeout(timer)
      timer = setTimeout(() => { if (!bar.current?.querySelector(':focus-visible')) setQuiet(true) }, QUIET_MS)
    }
    wake()
    const signs = ['pointermove', 'pointerdown', 'keydown'] as const
    signs.forEach((s) => window.addEventListener(s, wake))
    return () => {
      clearTimeout(timer)
      setQuiet(false)
      signs.forEach((s) => window.removeEventListener(s, wake))
    }
  }, [stays])

  const nextLight = () => {
    const next = SUN_IDS[(SUN_IDS.indexOf(light) + 1) % SUN_IDS.length]
    setPicked(next)
    onLight(next)
  }
  const lightName = t.light(tu.view.lights[light])
  return (
    <div className={'vp-show' + (cut ? ' is-cut' : '') + (quiet ? ' is-quiet' : '')} role="region" aria-label={t.aria} hidden={!!away}>
      <i className="vp-show-edge is-top" aria-hidden="true" />
      <i className="vp-show-shade" aria-hidden="true" />
      <i className="vp-show-black" aria-hidden="true" />
      <i className="vp-show-edge" aria-hidden="true" />
      {/* said once per shot, when its picture is up */}
      <p className="vp-sr" role="status">{ended ? t.ended : run > 0 && !cut ? `${text.title}. ${text.sub}` : ''}</p>
      {run > 0 && (
        <div key={ended ? 'end' : at} className={'vp-show-words' + (cut ? ' is-away' : '')}>
          <b aria-hidden="true">{ended ? p.planName : text.title}</b>
          {ended ? (
            <div className="vp-show-end">
              <button ref={againBtn} type="button" className="is-main" onClick={play}>{t.again}</button>
              <button type="button" onClick={onLeave}>{t.leave}</button>
            </div>
          ) : (
            <span aria-hidden="true">{text.sub}</span>
          )}
        </div>
      )}
      <div ref={bar} className="vp-show-bar" role="group" aria-label={t.controls}>
        <div className="vp-show-play">
          <button type="button" aria-label={t.prev} title={t.prev} onClick={() => step(-1)}><SkipBack {...ICON} /></button>
          <button ref={playBtn} type="button" aria-label={playing ? t.pause : t.play} title={playing ? t.pause : t.play} onClick={toggle}>
            {playing ? <Pause {...ICON} fill="currentColor" /> : <Play {...ICON} fill="currentColor" />}
          </button>
          <button type="button" aria-label={t.next} title={t.next} onClick={() => step(1)}><SkipForward {...ICON} /></button>
          <ol className="vp-show-dots">
            {shots.map((s, i) => {
              const name = t.shot(i + 1, shots.length, shotText(s, p.planName, geo, plan, tu, tt).title)
              const now = i === at
              return (
                <li key={s.id + i}>
                  <button type="button" aria-label={name} title={name} aria-current={now ? 'step' : undefined} onClick={() => go(i)}>
                    <i className={i < at || ended ? 'is-done' : now && run > 0 && !cut ? 'is-now' : ''}>
                      {now && !cut && !ended && <i key={run} style={{ animationDuration: `${s.ms}ms`, animationPlayState: moving ? 'running' : 'paused' }} />}
                    </i>
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
        <div className="vp-show-look">
          <button type="button" onClick={leaveFor(p.onWalk)}><Footprints {...ICON} /><span>{t.walk}</span></button>
          {p.onRealistic && <button type="button" onClick={leaveFor(p.onRealistic)}><House {...ICON} /><span>{t.realistic}</span></button>}
          <button type="button" onClick={leaveFor(() => whenStill(p.onPhoto))}><CameraIcon {...ICON} /><span>{t.photo}</span></button>
          <button type="button" aria-label={lightName} title={lightName} onClick={nextLight}><SunMoon {...ICON} /><span>{tu.view.lights[light]}</span></button>
        </div>
        <div className="vp-show-out">
          <span className="vp-show-trouble" role="status" title={trouble ?? undefined}>
            {trouble && <><CircleAlert size={16} strokeWidth={1.8} aria-hidden />{t.unsaved}</>}
          </span>
          {p.fullScreen && (
            <button type="button" className="vp-show-full" aria-pressed={p.fullScreen.on} aria-label={tools.fullScreen} title={p.fullScreen.on ? tools.leaveFullScreen : tools.fullScreen} onClick={p.fullScreen.toggle}>
              {p.fullScreen.on ? <Minimize {...ICON} /> : <Maximize {...ICON} />}
            </button>
          )}
          <button type="button" title={t.leaveTitle} onClick={onLeave}><X {...ICON} /><span>{t.leave}</span></button>
        </div>
      </div>
    </div>
  )
}
