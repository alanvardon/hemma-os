// Pure list operations for the scenarios dashboard — kept out of the component
// so the sort/filter logic is unit-testable under the node test env (the React
// layer has no jsdom/RTL). Both return a NEW array and never mutate the input.

import { derive, type Constants } from './calc'
import type { Scenario } from './storage'

export type SortKey = 'recent' | 'name' | 'price' | 'monthly'

// Display order of the sort dropdown. Labels live in the route's messages
// (`sortLabels`), so only the keys are defined here.
export const SORT_KEYS: readonly SortKey[] = ['monthly', 'recent', 'name', 'price']

/**
 * Case-insensitive filter by name. Blank query → every scenario (a fresh copy).
 * `untitled` is the label the card shows for an unnamed scenario in the current
 * language, so searching matches what the user sees.
 */
export function filterScenarios(scenarios: Scenario[], query: string, untitled: string): Scenario[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...scenarios]
  return scenarios.filter((s) => (s.name || untitled).toLowerCase().includes(q))
}

/**
 * Non-mutating sort. `recent` = newest `savedAt` first (the previous default),
 * `name` A→Z (sv collation), `price` high→low, `monthly` the cheapest month after
 * the interest deduction first. The last one derives
 * each scenario with its own constants, falling back to the global defaults for
 * scenarios saved before per-scenario constants existed. `untitled` is the
 * displayed label for unnamed scenarios (see filterScenarios).
 */
export function sortScenarios(scenarios: Scenario[], key: SortKey, fallback: Constants, untitled: string): Scenario[] {
  const out = [...scenarios]
  switch (key) {
    case 'name':
      return out.sort((a, b) => (a.name || untitled).localeCompare(b.name || untitled, 'sv'))
    case 'price':
      return out.sort((a, b) => (b.inputs.newPrice || 0) - (a.inputs.newPrice || 0))
    case 'monthly':
      return out.sort(
        (a, b) =>
          derive(a.inputs, a.constants ?? fallback).effectiveMonthly -
          derive(b.inputs, b.constants ?? fallback).effectiveMonthly,
      )
    case 'recent':
    default:
      return out.sort((a, b) => +new Date(b.savedAt) - +new Date(a.savedAt))
  }
}
