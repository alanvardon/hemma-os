// The bar beside the selected item (plan 212): does it fit, turn it, change
// its size, and the way to Adjust. It follows the item on screen without
// rendering again: one transform per frame, straight on the element. On a
// phone it stands over the dock instead (husplanen.css).

import { Check, Copy, RotateCcw, RotateCw, Trash2 } from 'lucide-react'
import { useEffect, useRef, type Ref, type RefObject } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { BED_SIZES, SKY_SIZES } from '../../../lib/husplanen/items'
import { isFurniture } from '../../../lib/husplanen/placement'
import type { Item } from '../../../lib/husplanen/plan'
import { typeLabel } from '../itemText'
import { mu } from '../menuMessages'
import { m } from '../messages'
import type { SceneHandle } from '../scene/Scene'
import { mt } from '../textMessages'
import { quarterFrom } from '../../../lib/husplanen/moving'
import { keyNames } from '../useItemKeys'
import { placeBar, type BarPlace } from './placeBar'

const ICON = { size: 18, strokeWidth: 1.6, 'aria-hidden': true } as const
const STEP = 15
/** A drawer and the space around it. */
const DRAWER_W = 450
/** How much of the way to its place the bar moves per frame. */
const EASE = 0.35

/** The sizes to pick from, for the things that come in sizes. */
const sizesOf = (it: Item): { value: string; all: string[] } | null =>
  it.type === 'bed' ? { value: it.size, all: Object.keys(BED_SIZES) } : it.type === 'skylight' ? { value: it.size, all: Object.keys(SKY_SIZES) } : null

export default function ItemBar({ item, problems, locked, besideDrawer, hidden, sceneRef, viewRef, problemsRef, onPatch, onProblems, onUnlock, onAdjust, onDuplicate, onDelete }: {
  item: Item
  problems: number
  locked: boolean
  besideDrawer: boolean
  /** Out of the way for now (a spot is shown): kept on the page, so focus can come back to it. */
  hidden: boolean
  sceneRef: RefObject<SceneHandle | null>
  /** The 3D view: the bar fades while it is dragged. */
  viewRef: RefObject<HTMLElement | null>
  problemsRef: Ref<HTMLButtonElement>
  onPatch: (patch: Record<string, unknown>) => void
  onProblems: () => void
  onUnlock: () => void
  onAdjust: (by: HTMLElement) => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  const t = useMessages(mu)
  const te = useMessages(m).editor
  const name = typeLabel(item.type, useMessages(mt))
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let at: BarPlace | null = null
    let frame = requestAnimationFrame(function follow() {
      frame = requestAnimationFrame(follow)
      const el = ref.current
      if (!el || el.hidden) {
        at = null
        return
      }
      const to = placeBar(
        sceneRef.current?.itemScreenBox(item.id) ?? null,
        { w: el.offsetWidth, h: el.offsetHeight },
        { w: window.innerWidth, h: window.innerHeight },
        besideDrawer ? DRAWER_W : 0,
      )
      at = at ? { x: at.x + (to.x - at.x) * EASE, y: at.y + (to.y - at.y) * EASE } : to
      el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`
      el.classList.add('is-placed')
    })
    return () => cancelAnimationFrame(frame)
  }, [item.id, besideDrawer, sceneRef])

  useEffect(() => {
    const view = viewRef.current
    const fade = (on: boolean) => () => ref.current?.classList.toggle('is-dragged', on)
    const [down, up] = [fade(true), fade(false)]
    view?.addEventListener('pointerdown', down)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      view?.removeEventListener('pointerdown', down)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [viewRef])

  const size = sizesOf(item)
  const rot = isFurniture(item) ? item.rot : null
  const keys = keyNames()
  const withKey = (words: string, key: string) => `${words} (${key})`
  const turn = (by: number) => onPatch({ rot: ((rot ?? 0) + by + 360) % 360 })
  return (
    <div ref={ref} className="vp-itembar vp-glass" hidden={hidden} role="toolbar" aria-label={t.item.aria(name)}>
      <div className="vp-itembar-who">
        <b>{name}</b>
        {locked ? (
          <button type="button" onClick={onUnlock}>{t.item.locked}</button>
        ) : problems ? (
          <button ref={problemsRef} type="button" onClick={onProblems}>{t.bar.problems(problems)}</button>
        ) : (
          <small><Check size={14} strokeWidth={2} aria-hidden />{t.item.fits}</small>
        )}
      </div>
      <i className="vp-sep" aria-hidden="true" />
      {rot !== null && (
        <>
          <button type="button" className="vp-ic" aria-label={t.item.turnLeft} title={t.item.turnLeft} onClick={() => turn(-STEP)}><RotateCcw {...ICON} /></button>
          <button type="button" className="vp-deg" aria-label={t.item.turnQuarter(rot)} title={withKey(t.item.turnQuarter(rot), keys.turn)} onClick={() => onPatch({ rot: quarterFrom(rot, false) })}>{rot}°</button>
          <button type="button" className="vp-ic" aria-label={t.item.turnRight} title={t.item.turnRight} onClick={() => turn(STEP)}><RotateCw {...ICON} /></button>
          <i className="vp-sep" aria-hidden="true" />
        </>
      )}
      {size && (
        <>
          <select aria-label={item.type === 'bed' ? te.bedSize : te.sizeWH} value={size.value} onChange={(e) => onPatch({ size: e.target.value })}>
            {size.all.map((s) => <option key={s} value={s}>{s.replace('×', ' × ')}</option>)}
          </select>
          <i className="vp-sep" aria-hidden="true" />
        </>
      )}
      <button type="button" className="vp-lbl" onClick={(e) => onAdjust(e.currentTarget)}>{t.item.adjust}</button>
      <button type="button" className="vp-ic" aria-label={t.item.duplicate} title={withKey(t.item.duplicate, keys.duplicate)} onClick={onDuplicate}><Copy {...ICON} /></button>
      <button type="button" className="vp-ic" aria-label={t.item.delete} title={withKey(t.item.delete, keys.delete)} onClick={onDelete}><Trash2 {...ICON} /></button>
    </div>
  )
}
