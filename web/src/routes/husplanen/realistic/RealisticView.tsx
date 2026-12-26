// The realistic room, over the 3D view. Shows one baked layout; editing stays
// in the ordinary view underneath.

import { useEffect, useRef, useState } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import type { PlanV2 } from '../../../lib/husplanen/plan'
import { resolvePlan } from '../../../lib/husplanen/resolve'
import { sameHallway, sameLanding, sameLayout, type RoomLayout } from '../../../lib/husplanen/roomWalk'
import { m } from '../messages'
import WalkStick from '../WalkStick'
import { createRoom, type Preset, type RealisticRoom } from './engine'
import type { RoomFiles } from './pack'

const KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'])

export default function RealisticView({ load, plan, back, onExit }: {
  load: () => Promise<RoomFiles>
  plan: PlanV2
  /** What leaving leads back to, on the button. */
  back: string
  onExit: () => void
}) {
  const t = useMessages(m).realistic
  const host = useRef<HTMLDivElement>(null)
  const room = useRef<RealisticRoom | null>(null)
  const exit = useRef<HTMLButtonElement>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'loadFailed' | 'failed'>('loading')
  const [presets, setPresets] = useState<Preset[]>([])
  const [light, setLight] = useState<Preset>('midday')
  const [other, setOther] = useState(false)
  const keys = useRef(new Set<string>())
  const stick = useRef({ f: 0, sd: 0, turn: 0 })
  const live = useRef({ plan, onExit })
  useEffect(() => { live.current = { plan, onExit } })

  function push() {
    if (!room.current) return
    const on = (...c: string[]) => (c.some((k) => keys.current.has(k)) ? 1 : 0)
    const k = stick.current
    Object.assign(room.current.steps, {
      f: on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown') + k.f,
      s: on('KeyD') - on('KeyA') + k.sd,
      turn: on('ArrowLeft') - on('ArrowRight') + k.turn,
      fast: !!on('ShiftLeft', 'ShiftRight'),
    })
  }

  useEffect(() => {
    let gone = false
    exit.current?.focus({ preventScroll: true })
    async function start() {
      let files: RoomFiles, baked: RoomLayout, landing: RoomLayout | undefined, hallway: RoomLayout | undefined
      try {
        files = await load()
        baked = await files.json<RoomLayout>('room.json')
        if (files.names.includes('landing/room.json')) landing = await files.json<RoomLayout>('landing/room.json')
        if (files.names.includes('hallway/room.json')) hallway = await files.json<RoomLayout>('hallway/room.json')
      } catch {
        if (!gone) setPhase('loadFailed')
        return
      }
      if (gone || !host.current) return
      try {
        const first = files.names.includes('midday/light.json') ? 'midday' : files.names.find((n) => n.endsWith('/light.json'))!.split('/')[0] as Preset
        const r = await createRoom(host.current, files, first)
        if (gone) { r.dispose(); return }
        room.current = r
        const now = resolvePlan(live.current.plan)
        setOther(!sameLayout(now, baked) || !!landing && !sameLanding(now, landing) || !!hallway && !sameHallway(now, hallway))
        setPresets(r.presets)
        setLight(first)
        setPhase('ready')
        if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__vpRoom = r
      } catch {
        if (!gone) setPhase('failed')
      }
    }
    void start()
    const el = host.current
    const size = new ResizeObserver(() => room.current?.resize())
    if (el) size.observe(el)
    return () => {
      gone = true
      size.disconnect()
      room.current?.dispose()
      room.current = null
    }
  }, [load])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { live.current.onExit(); return }
      if (e.metaKey || e.ctrlKey || e.altKey || !KEYS.has(e.code)) return
      // Arrows still move between the light choices when those have focus
      if (e.code.startsWith('Arrow') && (e.target as HTMLElement | null)?.closest?.('.vp-real-light')) return
      keys.current.add(e.code)
      push()
      e.preventDefault()
    }
    const up = (e: KeyboardEvent) => { keys.current.delete(e.code); push() }
    const blur = () => { keys.current.clear(); push() }
    document.addEventListener('keydown', down)
    document.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', down)
      document.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])

  const drag = useRef<{ id: number; x: number; y: number; far: number } | null>(null)
  return (
    <div className="vp-real" role="region" aria-label={t.aria}>
      <div
        ref={host}
        className="vp-real-host"
        onPointerDown={(e) => {
          if (drag.current) return
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 }
          e.currentTarget.setPointerCapture?.(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || d.id !== e.pointerId) return
          const dx = e.clientX - d.x, dy = e.clientY - d.y
          drag.current = { ...d, x: e.clientX, y: e.clientY, far: d.far + Math.abs(dx) + Math.abs(dy) }
          room.current?.look(dx, dy)
        }}
        onPointerUp={(e) => {
          if (drag.current?.id === e.pointerId && drag.current.far < 6) room.current?.tap(e.clientX, e.clientY)
          if (drag.current?.id === e.pointerId) drag.current = null
        }}
        onPointerCancel={() => { drag.current = null }}
      />
      {phase !== 'ready' && <p className="vp-real-state" role="status">{phase === 'loading' ? t.loading : t[phase]}</p>}
      <div className="vp-real-top">
        {presets.length > 1 && (
          <div className="vp-real-light">
            <Segmented
              value={light}
              options={presets.map((v) => ({ v, label: t.presets[v] }))}
              onChange={(v) => { setLight(v); room.current?.setLight(v).catch(() => setPhase('failed')) }}
              ariaLabel={t.light}
            />
          </div>
        )}
        <button ref={exit} type="button" className="btn btn-primary" onClick={onExit} title="Esc">{back}</button>
      </div>
      {phase === 'ready' && (
        <>
          <div className="vp-real-help">
            {other && <p>{t.otherLayout}</p>}
            <p>{t.help}</p>
          </div>
          <WalkStick onChange={(v) => { stick.current = v; push() }} />
        </>
      )}
    </div>
  )
}
