// Labels, one-line descriptions and what is good to know about an item,
// from v41 `TYPES`, `describe` (1578) and `infoHtml` (1636). The numbers come
// from the pure core; only the words are here (./textMessages.ts, sv + en).

import { cm, type Geometry } from '../../lib/husplanen/attic'
import { closetGeom, storageGeom } from '../../lib/husplanen/items'
import { isUpStair } from '../../lib/husplanen/stairs'
import { curvedInfo, skyInfo, stairInfo } from '../../lib/husplanen/warnings'
import type { Item, ItemType, PlanV2 } from '../../lib/husplanen/plan'
import { fmt } from './fmt'
import type { TextMessages } from './textMessages'

export const typeLabel = (type: ItemType, t: TextMessages): string => t.item.type[type]

type Slice = Pick<PlanV2, 'items' | 'options'>

export function describeItem(geo: Geometry, plan: Slice, it: Item, t: TextMessages): string {
  const I = t.item
  switch (it.type) {
    case 'closet': {
      const C = closetGeom(geo, plan, it)
      return I.closet(String(cm(C.d)), String(cm(Math.abs(C.zb - C.zd))), I.closetWall[it.wall === 'E' ? 'E' : 'W'], I.closetSide[it.side === 'N' ? 'N' : 'S'])
    }
    case 'skylight':
      return I.skylight(it.size, I.slope[it.slope === 'S' ? 'S' : 'N'], it.bay + 1)
    case 'wall':
      return I.wall(fmt(it.x), !!it.door)
    case 'storage':
      return I.storage(cm(it.w), cm(it.d), I.storageSide[it.side === 'N' ? 'N' : 'S'])
    case 'bed':
      return `${it.size} · ${fmt(it.x)} m`
    case 'stairs':
      return I.opening(cm(it.w), cm(it.run))
    case 'spiral':
      return I.spiral(cm(it.d), it.deg, I.spiralDir[it.dir === 'ccw' ? 'ccw' : 'cw'])
    case 'curved':
      return it.turn === 'N' ? I.curvedStraight : I.curvedTurns(I.turnWord[it.turn === 'L' ? 'L' : 'R'], it.a)
    default:
      return `${cm(it.w)}×${cm(it.d)} cm · ${fmt(it.x)} m`
  }
}

/** One thing that is good to know about an item, and the number for it. */
export interface Fact { name: string; value: string }

export function itemFacts(geo: Geometry, plan: Slice, it: Item, holesOk: ReadonlySet<string>, t: TextMessages): Fact[] {
  const F = t.item.facts
  const cms = (metres: number) => `${cm(metres)} cm`
  if (it.type === 'closet') {
    const C = closetGeom(geo, plan, it)
    return [
      { name: F.inside, value: `${cm(C.d - 0.1)} × ${cm(Math.abs(C.zb - C.zd) - 0.04)} cm` },
      { name: F.atDoor, value: cms(C.hD) },
      { name: F.endDoor, value: `${cm(C.dw)} × ${cm(C.dh)} cm` },
    ]
  }
  if (it.type === 'storage') {
    const S = storageGeom(geo, plan, it)
    const floor = it.w * it.d + (S.ext ? (S.ext.x2 - S.x1) * Math.abs(S.ext.zn - S.zf) : 0)
    return [
      { name: S.ext ? F.floorCorner : F.floor, value: `${fmt(floor, 1)} m²` },
      ...(Math.abs(S.zb) > geo.KZ + 0.01 ? [{ name: F.eaves, value: `${fmt(it.w * (geo.HALF - geo.KZ), 1)} m²` }] : []),
      { name: F.front, value: cms(S.hF) },
      { name: F.door, value: `${cm(S.dw)} × ${cm(S.dh)} cm` },
    ]
  }
  if (isUpStair(it)) {
    const c = curvedInfo(geo, plan, it, new Set())
    const P = c.P
    return [
      { name: F.rise, value: `${fmt(P.r * 100, 1)} cm` },
      { name: P.spiral ? F.goingWalk : F.going, value: `${fmt(P.g * 100, 0)} cm` },
      { name: F.twoRise, value: `${fmt((2 * P.r + P.g) * 100, 0)} cm` },
      { name: F.floorToFloor, value: cms(P.F) },
      { name: F.headCeiling, value: cms(c.head) },
      ...(Number.isFinite(c.downHead) ? [{ name: F.aboveOld, value: cms(c.downHead) }] : []),
      { name: F.walkway, value: cms(c.minFree) },
    ]
  }
  if (it.type === 'stairs') {
    const s = stairInfo(geo, it, plan.options.board)
    return [
      { name: F.steps, value: String(s.n) },
      { name: F.rise, value: `${fmt(s.rise * 100, 1)} cm` },
      { name: F.going, value: `${fmt(s.going * 100, 1)} cm` },
      { name: F.twoRiseComfort, value: `${fmt(s.blondel * 100, 0)} cm` },
      { name: F.headFlight, value: cms(s.minHead) },
    ]
  }
  if (it.type === 'skylight') {
    const s = skyInfo(geo, it, holesOk)
    return [{ name: F.skyGap, value: `${fmt(s.bay.clear * 100, 1)} cm` }, { name: F.skyTop, value: cms(s.topY) }]
  }
  return []
}
