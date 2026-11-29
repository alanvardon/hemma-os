// Suggested fixes for the warning (or rules row) shown with "Show where"
// (plan 152). The search runs on demand, only while an issue is shown, on the
// main thread (no workers under the CSP) but bounded (lib/vindsplanen/fixes.ts)
// and memoised per plan and issue; it starts after a paint so the click shows
// at once ("Looking for a fix…"), and an answer for a plan that has since
// changed is never shown.

import { useEffect, useState } from 'react'
import type { Geometry } from '../../lib/vindsplanen/attic'
import { fixesCached, suggestFixesCached, targetKey, type Fix, type FixRule, type FixTarget } from '../../lib/vindsplanen/fixes'
import type { PlanV2 } from '../../lib/vindsplanen/plan'
import type { RuleResult } from '../../lib/vindsplanen/rules'
import type { WarningCode } from '../../lib/vindsplanen/warnings'
import { ruleKey } from './rulesText'

export type FixState =
  | { status: 'idle' }
  | { status: 'searching' }
  | { status: 'done'; present: boolean; fixes: Fix[] }

const FIX_RULES: ReadonlySet<string> = new Set<FixRule>(['stair-free-height', 'escape-window-sill'])

/** The fix target for what "Show where" shows: a warning, or a failed rules row about one item that a fix can turn. */
export function fixTarget(located: { itemId?: string; code?: string; ruleKey?: string } | null, rules: readonly RuleResult[]): FixTarget | null {
  if (!located?.itemId) return null
  if (located.code) return { itemId: located.itemId, code: located.code as WarningCode }
  const r = located.ruleKey ? rules.find((x) => ruleKey(x) === located.ruleKey) : undefined
  if (!r || r.status !== 'fail' || !r.itemId || !FIX_RULES.has(r.id)) return null
  return { itemId: r.itemId, rule: r.id as FixRule }
}

export function useFixes(geo: Geometry | null, plan: PlanV2 | null, target: FixTarget | null): FixState {
  const [state, setState] = useState<FixState>({ status: 'idle' })
  const tKey = target ? targetKey(target) : null
  useEffect(() => {
    if (!geo || !plan || !target) {
      setState({ status: 'idle' })
      return
    }
    const run = () => {
      const r = suggestFixesCached(geo, plan, target)
      setState({ status: 'done', present: r.present, fixes: r.fixes })
    }
    if (fixesCached(plan, target)) {
      run()
      return
    }
    setState({ status: 'searching' })
    // after the next paint, so "Looking for a fix…" (and the camera's first frame) shows before the search blocks
    let t: ReturnType<typeof setTimeout> | undefined
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => (t = setTimeout(run, 0))) : undefined
    if (raf === undefined) t = setTimeout(run, 0)
    return () => {
      if (raf !== undefined) cancelAnimationFrame(raf)
      clearTimeout(t)
    }
    // `target` is a fresh object each render: its key stands for it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, plan, tKey])
  return state
}
