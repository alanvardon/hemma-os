// Door swings overlay (Room → Light and view → Show door swings): each hinged
// door's swept quarter circle on its floor, an arc along the leaf's path, and,
// for the attic partition doors (drawn as an opening only), the open leaf.
// Swings that hit something are drawn in the clash overlay's orange-red. The
// floor-below leaves themselves are opened by `applyDoorSwings` (belowScene),
// without a rebuild. The sectors and arcs are overlays (left out of photo
// mode); none of it is pickable (it is not an item group).

import * as THREE from 'three'
import type { Geometry } from '../../../lib/vindsplanen/attic'
import { doorSwingConflicts } from '../../../lib/vindsplanen/doors'
import type { PlanV2 } from '../../../lib/vindsplanen/plan'
import type { SceneMats } from './materials'
import { box } from './util'

/** Free swing: the app's green. A swing that hits something: the clash overlay's colour. */
export const SWING_FREE = '#2f7a5f'
export const SWING_HIT = '#d2401c'

export interface SwingsBuilt {
  group: THREE.Group
  /** Door keys (doors.ts DoorSwing.key) drawn as hitting something. */
  blocked: Set<string>
}

export function buildSwings(geo: Geometry, plan: Pick<PlanV2, 'items' | 'options'>, mats: SceneMats): SwingsBuilt {
  const group = new THREE.Group()
  const blocked = new Set<string>()
  const fill = (hit: boolean) =>
    new THREE.MeshBasicMaterial({ color: hit ? SWING_HIT : SWING_FREE, transparent: true, opacity: hit ? 0.3 : 0.16, depthWrite: false, side: THREE.DoubleSide })
  const line = (hit: boolean) => new THREE.LineBasicMaterial({ color: hit ? SWING_HIT : SWING_FREE, transparent: true, opacity: 0.9 })
  for (const { door: s, hits } of doorSwingConflicts(geo, plan)) {
    const hit = hits.length > 0
    if (hit) blocked.add(s.key)
    const y = s.y + 0.006 // just above the floor
    const shape = new THREE.Shape()
    s.sector.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)))
    shape.closePath()
    const sg = new THREE.ShapeGeometry(shape)
    sg.rotateX(-Math.PI / 2) // shape (x, −z) → world (x, z) on the floor
    const sector = new THREE.Mesh(sg, fill(hit))
    sector.position.y = y
    sector.renderOrder = 3
    const arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints(s.sector.slice(1).map(([x, z]) => new THREE.Vector3(x, y + 0.002, z))), line(hit))
    arc.renderOrder = 3
    const g = new THREE.Group()
    g.userData.doorSwing = s.key
    g.add(sector, arc)
    if (s.floor === 'attic' && s.h > 0.1) {
      // the open leaf, standing from the hinge to its open end
      const dx = s.open[0] - s.hinge[0]
      const dz = s.open[1] - s.hinge[1]
      const leaf = box(s.len, s.h, 0.035, mats.M.trim, (s.hinge[0] + s.open[0]) / 2, s.h / 2, (s.hinge[1] + s.open[1]) / 2)
      leaf.rotation.y = Math.atan2(-dz, dx)
      leaf.castShadow = leaf.receiveShadow = true
      g.add(leaf)
    }
    sector.userData.overlay = true
    arc.userData.overlay = true
    group.add(g)
  }
  return { group, blocked }
}
