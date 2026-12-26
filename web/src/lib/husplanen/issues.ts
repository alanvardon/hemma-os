// The plan's problems as one list, to step through one at a time (plan 212).
// The same warnings as the item list's badges count: `realWarnings`, so what
// is only information (a wall on a rafter line) is not a problem.

import type { Item } from './plan'
import { INFO_CODES, type Warning, type WarningCode } from './warnings'

export interface Issue {
  itemId: string
  code: WarningCode
  /** Its place in `warnings[itemId]`, information included. */
  warningIndex: number
  warning: Warning
}

/** Every problem: in the order of the items, then of each item's warnings. */
export const issuesOf = (items: readonly Pick<Item, 'id'>[], warnings: Readonly<Record<string, readonly Warning[]>>): Issue[] =>
  items.flatMap(({ id }) =>
    (warnings[id] ?? []).flatMap((warning, warningIndex) => (INFO_CODES.has(warning.code) ? [] : [{ itemId: id, code: warning.code, warningIndex, warning }])),
  )

/** What makes a problem the same one after a change: its item and code (and which of them, if there are several), not its numbers. */
function keysOf(list: readonly Issue[]): string[] {
  const seen = new Map<string, number>()
  return list.map(({ itemId, code }) => {
    const key = JSON.stringify([itemId, code])
    const nth = seen.get(key) ?? 0
    seen.set(key, nth + 1)
    return `${key}#${nth}`
  })
}

/** Where the problem at `at` in the old list is in the new one; −1 once it is solved. */
export function indexOfSame(oldList: readonly Issue[], newList: readonly Issue[], at: number): number {
  const key = keysOf(oldList)[at]
  return key === undefined ? -1 : keysOf(newList).indexOf(key)
}

/**
 * Where to be in the new list after the plan changed, having been at `at` in
 * the old one: the same problem while it is there, else the next one that is
 * left, else the one before. −1 when there are none.
 */
export function nextIndexAfter(oldList: readonly Issue[], newList: readonly Issue[], at: number): number {
  if (!newList.length) return -1
  const before = keysOf(oldList)
  const now = new Map(keysOf(newList).map((key, i) => [key, i]))
  if (before[at] !== undefined) {
    for (const key of [...before.slice(at), ...before.slice(0, at).reverse()]) {
      const i = now.get(key)
      if (i !== undefined) return i
    }
  }
  return Math.min(Math.max(0, Math.trunc(at) || 0), newList.length - 1)
}
