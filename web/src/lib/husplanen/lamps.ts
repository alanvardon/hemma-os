// Where the lamps go in the "Evening, lamps on" mood (plan 141): a pure
// placement the scene turns into warm point lights. No three.js here.
//
// Coordinates as in attic.ts: x from the west gable, y up from the attic
// floor, z from north (−) to south (+), metres.

import { ceilAt, clamp, roofY, type Geometry } from './attic'
import type { FurnitureItem, Item } from './plan'
import { toWorld } from './stairs'

export type LampKind = 'pendant' | 'table' | 'floor'

export interface LampSpot {
  kind: LampKind
  /** The light's position (the bulb), metres. */
  at: [number, number, number]
  fixtureScale?: number
}

/** At most this many lamps are lit (each is a point light in the scene). */
export const MAX_LAMPS = 6
/** A pendant hangs this far below the ridge, and never lower than PENDANT_MAX_Y. */
export const PENDANT_DROP = 0.45
export const PENDANT_MAX_Y = 2.2
/** A bedside lamp's bulb sits this far above the nightstand top. */
export const TABLE_LAMP_RISE = 0.35
export const TABLE_LAMP_RADIUS = .132
export const TABLE_LAMP_HEIGHT = TABLE_LAMP_RISE + .088
const STANDARD_LAMP = { height: TABLE_LAMP_HEIGHT, radius: TABLE_LAMP_RADIUS, rise: TABLE_LAMP_RISE, scales: [1, .65] }
// Measured export in metres. The light sits in the middle of the pleated shade.
export const BEDROOM_LAMP = { height: .30, radius: .12, rise: .227, scales: [1, .9, .8, .65] }

/** Check the entire shade against the finished slope, including rafters
 * straddled by the rim. Use a smaller matching lamp under low eaves. */
export function bedsideScale(geo: Geometry, board: readonly number[], it: FurnitureItem, lamp = STANDARD_LAMP) {
  const { x, z, h } = it
  const space = Math.min(it.w / 2, it.d / 2, x, geo.L - x, geo.KZ - Math.abs(z))
  for (const scale of lamp.scales) {
    const radius = lamp.radius * scale
    if (space < radius) continue
    const edge = Math.abs(z) + radius
    const ceiling = geo.RAFT_X.some(r => Math.abs(r - x) < radius + geo.RAFT_W / 2)
      ? roofY(geo, edge) - geo.BOARD_DY
      : ceilAt(geo, board, x, edge)
    if (ceiling >= h + lamp.height * scale + .01) return scale
  }
  return 0
}

/** A desk lamp's bulb sits this far above the desk top. */
export const DESK_LAMP_RISE = 0.45
/** A floor lamp's bulb height, and where it stands beside a sofa (past its right arm, near the back). */
export const FLOOR_LAMP_Y = 1.45
const FLOOR_LAMP_SIDE = 0.25
const FLOOR_LAMP_BACK = 0.25
/** Keep every bulb at least this far below the roof slope above it. */
const ROOF_CLEAR = 0.15
/** Keep a floor lamp this far inside the knee walls and gables. */
const WALL_CLEAR = 0.15

const below = (geo: Geometry, y: number, z: number) => Math.min(y, roofY(geo, z) - ROOF_CLEAR)

/**
 * The lamps to light: first one ceiling pendant per room (the segments
 * between partition walls, west to east, at the room's middle on the ridge
 * line), then, in plan order, a table lamp on each nightstand, a desk lamp
 * over each desk and a floor lamp beside each sofa. Capped at MAX_LAMPS, so
 * the room lights win over the small lamps when there are too many.
 */
export function lampSpots(geo: Geometry, items: readonly Item[], board: readonly number[] = [], lamp = STANDARD_LAMP): LampSpot[] {
  const out: LampSpot[] = []
  const walls = items.flatMap((i) => (i.type === 'wall' ? [i.x] : [])).sort((a, b) => a - b)
  const bounds = [0, ...walls, geo.L]
  const py = Math.min(geo.H - PENDANT_DROP, PENDANT_MAX_Y)
  for (let i = 0; i < bounds.length - 1; i++) {
    if (bounds[i + 1] - bounds[i] < 1e-6) continue // two walls at the same x: no room between them
    out.push({ kind: 'pendant', at: [(bounds[i] + bounds[i + 1]) / 2, py, 0] })
  }
  for (const it of items) {
    if (it.type === 'nightstand') {
      // Preserve the original point light when no decorative fixture fits.
      const scale = bedsideScale(geo, board, it, lamp) || 1
      const fixtureScale = scale * (lamp.rise / TABLE_LAMP_RISE)
      const y = below(geo, it.h + lamp.rise * scale, it.z)
      out.push({ kind: 'table', at: [it.x, y, it.z], fixtureScale })
    } else if (it.type === 'desk') out.push({ kind: 'table', at: [it.x, below(geo, it.h + DESK_LAMP_RISE, it.z), it.z] })
    else if (it.type === 'sofa') {
      const [wx, wz] = toWorld(it, it.w / 2 + FLOOR_LAMP_SIDE, -it.d / 2 + FLOOR_LAMP_BACK)
      const x = clamp(wx, WALL_CLEAR, geo.L - WALL_CLEAR)
      const z = clamp(wz, -geo.KZ + WALL_CLEAR, geo.KZ - WALL_CLEAR)
      out.push({ kind: 'floor', at: [x, below(geo, FLOOR_LAMP_Y, z), z] })
    }
  }
  return out.slice(0, MAX_LAMPS)
}
