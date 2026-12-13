import { MathUtils, Vector3, Vector4 } from 'three'
import { slopePoint, type Geometry } from '../../../lib/husplanen/attic'
import { skyHolesOk, skyRect } from '../../../lib/husplanen/items'
import type { PlanV2 } from '../../../lib/husplanen/plan'
import { pip, stairHoles } from '../../../lib/husplanen/stairs'

export const ROOF_SASH = .06
export const PANE_INSET = .03
export const MAX_PATCHES = 6

export interface SunPatch {
  /** Centre of the clear light shaft at the inner opening and its projected area. */
  aperture: Vector4
  /** Room limits along the ridge (x) and travel distance to the floor. */
  bounds: Vector3
}

/** The unobstructed part of each skylight, projected down the lining.
 * Cache the geometry with the plan. The shadow map finds the first sunlit
 * surface along each ray at draw time, including moving furniture. */
export function sunPatches(geo: Geometry, plan: Pick<PlanV2, 'items' | 'options'>, offset: Vector3) {
  const rays: SunPatch[] = []
  const sun = offset.clone().normalize()
  if (sun.y <= 0) return rays
  const windows = skyHolesOk(geo, plan.items)
  if (!windows.size) return rays
  const walls = plan.items.filter(i => i.type === 'wall')
  const { holes } = stairHoles(geo, plan, geo.KZ)
  for (const it of plan.items) {
    if (it.type !== 'skylight' || !windows.has(it.id)) continue
    const sign = it.slope === 'S' ? 1 : -1
    const facing = sun.y * geo.COS + sign * sun.z * geo.SIN
    if (facing <= 0) continue
    const board = plan.options.board.includes(it.bay) ? geo.BOARD_D : 0
    const travel = (board + geo.ROOF_T - PANE_INSET) / facing
    const dx = sun.x * travel
    const ds = (sun.y * geo.SIN - sign * sun.z * geo.COS) * travel
    const { x0, x1, s0, s1 } = skyRect(geo, it)
    // Intersect the projected clear pane with the larger room-side opening.
    const left = Math.max(x0, x0 + ROOF_SASH - dx)
    const right = Math.min(x1, x1 - ROOF_SASH - dx)
    const bottom = Math.max(s0, s0 + ROOF_SASH - ds)
    const top = Math.min(s1, s1 - ROOF_SASH - ds)
    if (left >= right || bottom >= top) continue
    const [x, y, z] = slopePoint(geo, it.slope, (left + right) / 2, (bottom + top) / 2, board + .02)
    // Keep the secondary light in this room, including when a wall moves.
    let lo = 0
    let hi = geo.L
    for (const wall of walls) {
      if (wall.x < x) lo = Math.max(lo, wall.x)
      else hi = Math.min(hi, wall.x)
    }
    // Only model the bounce above solid attic floor. For shallow sun
    // ending on a wall or in a stair opening, retain the usual fill.
    const distance = y / sun.y
    const floorX = x - sun.x * distance
    const floorZ = z - sun.z * distance
    let clearance = Math.min(floorX - lo, hi - floorX, geo.KZ - Math.abs(floorZ))
    if (y <= 0 || clearance <= 0 || holes.some(h => pip(h, floorX, floorZ))) continue
    // Fade near the floor perimeter and stair edges. A hard switch here
    // makes the whole room flicker when scrubbing through solar time.
    for (const hole of holes) {
      for (let i = 0; i < hole.length; i++) {
        const [ax, az] = hole[i]
        const [bx, bz] = hole[(i + 1) % hole.length]
        const vx = bx - ax, vz = bz - az
        const u = MathUtils.clamp(((floorX - ax) * vx + (floorZ - az) * vz) / (vx * vx + vz * vz || 1), 0, 1)
        clearance = Math.min(clearance, Math.hypot(floorX - ax - u * vx, floorZ - az - u * vz))
      }
    }
    const weight = MathUtils.smoothstep(clearance, 0, .18)
    rays.push({
      aperture: new Vector4(x, y, z, (right - left) * (top - bottom) * facing * weight),
      bounds: new Vector3(lo, hi, distance),
    })
  }
  return rays.sort((a, b) => b.aperture.w - a.aperture.w).slice(0, MAX_PATCHES)
}
