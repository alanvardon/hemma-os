// Pure plan edits used by the panels: add / duplicate / remove / patch an item
// and the option setters. No React, no storage; the controller records the
// result as one edit.

import { clamp, deriveGeometry, type Geometry } from '../../lib/husplanen/attic'
import { makeItem } from '../../lib/husplanen/items'
import { freeSpot, freeWall } from '../../lib/husplanen/moving'
import { isFurniture } from '../../lib/husplanen/placement'
import type { Below, Gable, Item, ItemType, PlanV2, Site } from '../../lib/husplanen/plan'

let counter = 1
/** A fresh item id (v41 `newId`). */
export const newItemId = (): string => 'i' + Date.now().toString(36) + counter++

/** The nearest place where a thing stands free; `fits` is false when there is none, and it stays where it was. */
function placeFree<T extends Item>(geo: Geometry, plan: PlanV2, item: T): { item: T; fits: boolean } {
  const spot = isFurniture(item) ? freeSpot(geo, plan, item) : item.type === 'wall' ? freeWall(geo, plan, item) : item
  return { item: (spot as T | null) ?? item, fits: !!spot }
}

/** A new thing where it fits: loose furniture and partition walls look for a free place, the rest have one of their own. */
export function addItem(plan: PlanV2, type: ItemType, id: string): { plan: PlanV2; item: Item; fits: boolean } {
  const geo = deriveGeometry(plan.options.attic)
  const placed = placeFree(geo, plan, makeItem(geo, plan, type, id))
  return { plan: { ...plan, items: [...plan.items, placed.item] }, ...placed }
}

export function duplicateItem(plan: PlanV2, id: string, newId: string): { plan: PlanV2; item: Item; fits: boolean } | null {
  const src = plan.items.find((i) => i.id === id)
  if (!src) return null
  const geo = deriveGeometry(plan.options.attic)
  const copy: Item = { ...src, id: newId }
  if (copy.type === 'skylight') copy.bay = (copy.bay + 1) % geo.BAYS.length
  else if ('x' in copy) copy.x = clamp(copy.x + 0.3, 0, geo.L)
  const placed = placeFree(geo, plan, copy)
  return { plan: { ...plan, items: [...plan.items, placed.item] }, ...placed }
}

export const removeItem = (plan: PlanV2, id: string): PlanV2 => ({ ...plan, items: plan.items.filter((i) => i.id !== id) })

export const patchItem = (plan: PlanV2, id: string, patch: Record<string, unknown>): PlanV2 => ({
  ...plan,
  items: plan.items.map((i) => (i.id === id ? ({ ...i, ...patch } as Item) : i)),
})

export const patchBelow = (plan: PlanV2, patch: Partial<Below>): PlanV2 => ({ ...plan, options: { ...plan.options, below: { ...plan.options.below, ...patch } } })
export const patchGable = (plan: PlanV2, patch: Partial<Gable>): PlanV2 => ({ ...plan, options: { ...plan.options, gable: { ...plan.options.gable, ...patch } } })

export const patchSite = (plan: PlanV2, patch: Partial<Site>): PlanV2 => ({ ...plan, options: { ...plan.options, site: { ...plan.options.site, ...patch } } })

/** Toggle bay `i` in a bay list, keeping it sorted as v41 does (default sort). */
export function toggleBay(list: readonly number[], i: number, on: boolean): number[] {
  const set = new Set(list)
  if (on) set.add(i)
  else set.delete(i)
  return [...set].sort()
}
