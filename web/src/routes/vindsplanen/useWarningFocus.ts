// "Show where" (Owner 2026-11-29): clicking a warning, or a rules row that
// points at a place, selects its item, flies the 3D view to the spot and
// highlights it (lib/vindsplanen/warningFocus.ts). This hook is that state:
// what is shown, the highlight it resolves to against the current plan (so it
// follows edits, and disappears when an edit removes the warning), Esc to
// hide, and putting the 3D view on screen on a phone.

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Geometry } from '../../lib/vindsplanen/attic'
import type { PlanV2 } from '../../lib/vindsplanen/plan'
import type { RuleResult } from '../../lib/vindsplanen/rules'
import { ruleFocus, warningFocus, type Focus } from '../../lib/vindsplanen/warningFocus'
import type { Warning, WarningCode } from '../../lib/vindsplanen/warnings'
import { ruleKey } from './rulesText'
import type { SceneHandle } from './scene/Scene'
import { focusCaption } from './warningText'

/** What is being shown: a warning (by code) on an item, or a rules row (by `ruleKey`). */
export type FocusRequest = { itemId: string; code: WarningCode; ruleKey?: undefined } | { itemId?: string; code?: undefined; ruleKey: string }

const same = (a: FocusRequest, b: FocusRequest) => a.itemId === b.itemId && a.code === b.code && a.ruleKey === b.ruleKey

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function resolve(req: FocusRequest, geo: Geometry, plan: PlanV2, warnings: Record<string, Warning[]>, rules: readonly RuleResult[]): Focus | null {
  if (req.code) {
    const w = warnings[req.itemId]?.find((x) => x.code === req.code)
    return w ? warningFocus(geo, plan, req.itemId, w) : null
  }
  const r = rules.find((x) => ruleKey(x) === req.ruleKey)
  return r ? ruleFocus(geo, plan, r) : null
}

export interface WarningFocusOptions {
  geo: Geometry | null
  plan: PlanV2 | null
  /** The warnings and rules rows the panels show (the same plan as `geo`/`plan`). */
  warnings: Record<string, Warning[]>
  rules: readonly RuleResult[]
  sceneRef: RefObject<SceneHandle | null>
  /** The 3D view's box: scrolled into view when it is off screen (the panel is below it on a phone). */
  stageRef: RefObject<HTMLElement | null>
  /** Select an item (without hiding the focus). */
  select(id: string): void
  /** The spot is on the floor below and it is hidden: show it. */
  showBelow(): void
  /** About to show a spot: close what cannot be open with it (a Measure step, walk mode). */
  beforeShow(): void
  /** Esc belongs to something else right now (walk mode, photo mode, a Measure step). */
  escBusy: boolean
}

export function useWarningFocus(o: WarningFocusOptions) {
  const { geo, plan, warnings, rules, escBusy } = o
  const [req, setReq] = useState<FocusRequest | null>(null)
  const origin = useRef<HTMLElement | null>(null)
  const focus = useMemo(() => (req && geo && plan ? resolve(req, geo, plan, warnings, rules) : null), [req, geo, plan, warnings, rules])
  // an edit that removes the warning (or its item) hides the focus for good
  useEffect(() => {
    if (req && !focus) setReq(null)
  }, [req, focus])

  const hide = useCallback((restoreFocus = false) => {
    setReq(null)
    if (restoreFocus && origin.current?.isConnected) origin.current.focus()
  }, [])

  const opts = useRef(o)
  useEffect(() => {
    opts.current = o
  })
  const show = useCallback(
    (next: FocusRequest) => {
      const { geo: g, plan: p, warnings: ws, rules: rs, sceneRef, stageRef, select, showBelow, beforeShow } = opts.current
      if (!g || !p) return
      if (req && same(req, next)) {
        hide()
        return
      }
      origin.current = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null
      if (next.itemId) select(next.itemId)
      const f = resolve(next, g, p, ws, rs)
      if (!f) {
        // nothing to point at: selecting the item is all there is
        setReq(null)
        return
      }
      beforeShow()
      setReq(next)
      sceneRef.current?.flyTo(f.cam)
      if (f.below && !p.options.below.show) showBelow()
      const el = stageRef.current
      if (el && typeof window !== 'undefined') {
        const r = el.getBoundingClientRect()
        if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView?.({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
      }
    },
    [req, hide],
  )

  // Esc hides the highlight
  const on = !!focus
  useEffect(() => {
    if (!on || escBusy) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide(true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [on, escBusy, hide])

  const locateWarning = useCallback((itemId: string, w: Warning) => show({ itemId, code: w.code }), [show])
  const locateRule = useCallback((r: RuleResult) => show({ itemId: r.itemId, ruleKey: ruleKey(r) }), [show])

  return {
    /** The highlight to draw (null: nothing shown). */
    focus,
    /** The caption for the pill over the 3D view. */
    caption: focus ? focusCaption(focus.code) : '',
    /** For the panels: which warning or row is shown. */
    located: focus && req ? { itemId: req.itemId, code: req.code, ruleKey: req.ruleKey } : null,
    /** The item the shown warning or row belongs to. */
    itemId: focus && req ? req.itemId ?? null : null,
    locateWarning,
    locateRule,
    hide,
  }
}
