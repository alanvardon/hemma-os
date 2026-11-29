// The door-swing view in the 3D scene: the floor-below leaves open in place
// (no rebuild) about their hinge, and the overlay marks swings that hit something.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { deriveGeometry } from '../../../lib/vindsplanen/attic'
import { belowDoorSwing } from '../../../lib/vindsplanen/doors'
import { examplePlan, type PlanV2 } from '../../../lib/vindsplanen/plan'
import { applyDoorSwings, buildBelow } from './belowScene'
import type { SceneMats } from './materials'
import { buildSwings } from './swingsScene'

function fakeMats(): SceneMats {
  const std = () => new THREE.MeshStandardMaterial()
  const keys = ['sub', 'lower', 'trim', 'oak', 'oakDark', 'walnut', 'metal', 'brass', 'linen', 'duvet', 'sage', 'sofa', 'rug', 'frame', 'sill']
  const M = Object.fromEntries(keys.map((k) => [k, std()])) as Record<string, THREE.Material>
  M.glass = new THREE.MeshPhysicalMaterial({ transparent: true })
  M.clash = new THREE.MeshBasicMaterial()
  const M2 = { floor: std(), wall: std(), ceil: std() }
  return { M, M2, shared: new Set<THREE.Material>([...Object.values(M), ...Object.values(M2)]) } as unknown as SceneMats
}

const geo = deriveGeometry(examplePlan().options.attic)
const leaves = (root: THREE.Object3D) => {
  const out: THREE.Object3D[] = []
  root.traverse((o) => typeof o.userData.doorLeaf === 'number' && out.push(o))
  return out
}

describe('door leaves on the floor below', () => {
  it('one leaf per door; opening turns each about its hinge onto the swing\'s open end, closing puts it back', () => {
    const plan = examplePlan()
    const built = buildBelow(geo, plan, fakeMats())
    const ls = leaves(built.root)
    expect(ls).toHaveLength(plan.options.below.doors.length)
    applyDoorSwings(built.root, true)
    built.root.updateMatrixWorld(true)
    plan.options.below.doors.forEach((d, i) => {
      const s = belowDoorSwing(geo, plan, d, i)
      // the leaf's local handle-jamb end (the inner group sits −hingeX in, so the free end is at hinge + w along local x)
      const hingeX = ls[i].position.x
      const free = new THREE.Vector3(-hingeX * 2, 0, 0) // hinge → other jamb, in the leaf's own frame
      ls[i].localToWorld(free)
      expect(free.x).toBeCloseTo(s.open[0], 6)
      expect(free.z).toBeCloseTo(s.open[1], 6)
    })
    applyDoorSwings(built.root, false)
    expect(ls.every((l) => l.rotation.y === 0)).toBe(true)
  })
})

describe('swing overlay', () => {
  it('draws a sector and arc per door and marks the ones that hit something', () => {
    const p = examplePlan()
    const plan: PlanV2 = { ...p, options: { ...p.options, below: { ...p.options.below, doors: [{ wall: 'N', at: 2.5, w: 0.9, kind: 'door', flip: false, swing: 'hall' }] } } }
    const s = buildSwings(geo, plan, fakeMats())
    // the hallway door over the stairwell, and the example's partition door (opening east, free)
    expect([...s.blocked]).toEqual(['below:0'])
    expect(s.group.children.map((g) => g.userData.doorSwing)).toEqual(['below:0', 'wall:w1'])
    const overlays: THREE.Object3D[] = []
    s.group.traverse((o) => o.userData.overlay && overlays.push(o))
    expect(overlays).toHaveLength(4) // a sector and an arc each
  })
})
