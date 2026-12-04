// Labels, one-line descriptions and the info lines under an item's editor,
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

export function infoLines(geo: Geometry, plan: Slice, it: Item, holesOk: ReadonlySet<string>, t: TextMessages): string[] {
  const I = t.item
  if (it.type === 'closet') {
    const C = closetGeom(geo, plan, it)
    return [I.closetInside(cm(C.d - 0.1), cm(Math.abs(C.zb - C.zd) - 0.04), cm(C.hD)), I.closetDoor(cm(C.dw), cm(C.dh))]
  }
  if (it.type === 'storage') {
    const S = storageGeom(geo, plan, it)
    const eaves = Math.abs(S.zb) > geo.KZ + 0.01
    const floor = it.w * it.d + (S.ext ? (S.ext.x2 - S.x1) * Math.abs(S.ext.zn - S.zf) : 0)
    return [
      I.storageFloor(fmt(floor, 1), !!S.ext, eaves ? fmt(it.w * (geo.HALF - geo.KZ), 1) : null),
      I.storageFront(cm(S.hF), cm(S.dw), cm(S.dh)),
    ]
  }
  if (isUpStair(it)) {
    const c = curvedInfo(geo, plan, it, new Set())
    const P = c.P
    const out = [
      I.upStairSteps(P.n, fmt(P.r * 100, 1), fmt(P.g * 100, 0), !!P.spiral, fmt((2 * P.r + P.g) * 100, 0)),
      I.floorToFloor(cm(P.F)),
      I.tightestHead(cm(c.head)),
    ]
    if (Number.isFinite(c.downHead)) out.push(I.aboveExisting(cm(c.downHead)))
    out.push(I.narrowestWalkway(cm(c.minFree)))
    return out
  }
  if (it.type === 'stairs') {
    const s = stairInfo(geo, it, plan.options.board)
    return [
      I.stairSteps(s.n, fmt(s.rise * 100, 1), fmt(s.going * 100, 1)),
      I.blondel(fmt(s.blondel * 100, 0)),
      I.tightestFlight(cm(s.minHead)),
    ]
  }
  if (it.type === 'skylight') {
    const s = skyInfo(geo, it, holesOk)
    return [I.skyGap(fmt(s.bay.clear * 100, 1)), I.skyTop(cm(s.topY))]
  }
  return []
}
