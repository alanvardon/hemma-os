// "Show where" (Owner 2026-11-29): clicking a warning, or a rules row that
// points at a place, selects its item, flies the 3D view to the spot and
// highlights it (lib/husplanen/warningFocus.ts). This hook is that state:
// what is shown, the highlight it resolves to against the current plan (so it
// follows edits, and disappears when an edit removes the warning), Esc to
// hide, and putting the 3D view on screen on a phone.

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Geometry } from '../../lib/husplanen/attic'
import type { PlanV2 } from '../../lib/husplanen/plan'
import type { RuleResult } from '../../lib/husplanen/rules'
import { ruleFocus, warningFocus, type Focus } from '../../lib/husplanen/warningFocus'
import type { Warning, WarningCode } from '../../lib/husplanen/warnings'
import { OPEN_ID } from './menu/useOpen'
import { ruleKey } from './rulesText'
import type { SceneHandle } from './scene/Scene'
import { useMessages } from '../../components/LanguageProvider'
import { mt } from './textMessages'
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
  /** Esc belongs to something else right now (walk mode, photo mode, a Measure step, the problems card). */
  escBusy: boolean
  /** Whoever asked stays with the problem: it is shown again if it comes back (an undo, the item dragged on). */
  keep?: boolean
}

export function useWarningFocus(o: WarningFocusOptions) {
  const { geo, plan, warnings, rules, escBusy, keep = false } = o
  const tt = useMessages(mt)
  const [req, setReq] = useState<FocusRequest | null>(null)
  /**
   * A suggested fix was applied to what is shown (plan 152): when the warning
   * then goes, the request is kept and the drawer says "Fixed" (so Undo brings
   * the warning, and its highlight, straight back) instead of hiding.
   */
  const [applied, setApplied] = useState<{ caption: string; gone: boolean } | null>(null)
  const origin = useRef<HTMLElement | null>(null)
  const focus = useMemo(() => (req && geo && plan ? resolve(req, geo, plan, warnings, rules) : null), [req, geo, plan, warnings, rules])
  // an edit that removes the warning (or its item) hides the focus for good, unless a fix did it or `keep`
  useEffect(() => {
    if (req && !focus && !applied && !keep) setReq(null)
  }, [req, focus, applied, keep])
  // after a fix: note when the warning has gone; if it comes back (undo, or an edit), it is shown as before
  useEffect(() => {
    if (!applied) return
    if (!focus && !applied.gone) setApplied({ ...applied, gone: true })
    else if (focus && applied.gone) setApplied(null)
  }, [focus, applied])

  const hide = useCallback((restoreFocus = false) => {
    setReq(null)
    setApplied(null)
    if (restoreFocus) (origin.current?.isConnected ? origin.current : document.getElementById(OPEN_ID))?.focus()
  }, [])

  const opts = useRef(o)
  useEffect(() => {
    opts.current = o
  })
  const show = useCallback(
    (next: FocusRequest, toggles = true) => {
      const { geo: g, plan: p, warnings: ws, rules: rs, sceneRef, stageRef, select, showBelow, beforeShow } = opts.current
      if (!g || !p) return
      if (toggles && req && same(req, next)) {
        hide()
        return
      }
      setApplied(null)
      // stepped to: nothing in particular to give focus back to
      origin.current = toggles && document.activeElement instanceof HTMLElement ? document.activeElement : null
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

  // Esc hides the highlight (or the "Fixed" line)
  const fixed = !!req && !focus && !!applied
  const on = !!focus || fixed
  useEffect(() => {
    if (!on || escBusy) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) hide(true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [on, escBusy, hide])

  const locateWarning = useCallback((itemId: string, w: Warning) => show({ itemId, code: w.code }), [show])
  /** The same without the second press that hides it, for stepping from one to the next. */
  const goToWarning = useCallback((itemId: string, w: Warning) => show({ itemId, code: w.code }, false), [show])
  const locateRule = useCallback((r: RuleResult) => show({ itemId: r.itemId, ruleKey: ruleKey(r) }), [show])

  const caption = focus ? focusCaption(focus.code, tt) : ''
  const noteApplied = useCallback(() => setApplied({ caption, gone: false }), [caption])
  return {
    /** The highlight to draw (null: nothing shown). */
    focus,
    /** A fix applied to what was shown removed it: the drawer says "Fixed" (with this caption). */
    fixed: fixed && applied ? applied.caption : null,
    /** Call right after applying a fix to the issue shown. */
    noteApplied,
    /** What the spot is, in a few words. */
    caption,
    /** For the panels: which warning or row is shown. */
    located: focus && req ? { itemId: req.itemId, code: req.code, ruleKey: req.ruleKey } : null,
    /** The item the shown warning or row belongs to. */
    itemId: focus && req ? req.itemId ?? null : null,
    locateWarning,
    goToWarning,
    locateRule,
    hide,
  }
}
