// A suggested fix's preview (plan 152): the changed item as it would be,
// drawn as a translucent green ghost, the item as it is now faded to a grey
// shadow of itself (the real one is hidden meanwhile), and any door swing the
// fix changes as a green quarter circle on its floor. Built from the fix's
// own patched plan (lib/vindsplanen/fixes.ts `fixPreview`): the plan itself is
// never touched. Not pickable, no shadows, no labels, left out of photo mode
// like the other overlays.

import * as THREE from 'three'
import type { Geometry } from '../../../lib/vindsplanen/attic'
import type { FixPreview } from '../../../lib/vindsplanen/fixes'
import type { Item, PlanV2 } from '../../../lib/vindsplanen/plan'
import { buildItem } from './itemsScene'
import type { SceneMats } from './materials'
import { SWING_FREE } from './swingsScene'
import { disposeObject, isTemplate } from './util'

export const GHOST_COLOR = SWING_FREE
const FADED_COLOR = '#8a8f8c'

export interface GhostBuilt {
  group: THREE.Group
  /** The real item to hide while the ghost shows (null: nothing to fade). */
  fadeId: string | null
  dispose(): void
}

type Slice = Pick<PlanV2, 'items' | 'options'>

/** One item drawn in a single translucent material, no labels, lights or shadows. */
function tinted(geo: Geometry, plan: Slice, it: Item, mats: SceneMats, mat: THREE.Material): { obj: THREE.Object3D; done: () => void } {
  // no furniture model: a ghost is the item's box, which loads at once and reads as a silhouette
  const b = buildItem(geo, plan, it, mats)
  b.lights?.forEach((l) => l.dispose())
  const old = new Set<THREE.Material>()
  b.obj.traverse((o) => {
    delete o.userData.label
    delete o.userData.itemId
    o.userData.overlay = true
    const m = o as THREE.Mesh
    if (!m.isMesh && !(o as THREE.Line).isLine) return
    for (const x of Array.isArray(m.material) ? m.material : [m.material]) if (x && !mats.shared.has(x) && !isTemplate(x)) old.add(x)
    m.material = mat
    m.castShadow = m.receiveShadow = false
    m.renderOrder = 6
  })
  // the builder's own materials are no longer drawn: free them now
  old.forEach((x) => {
    for (const v of Object.values(x)) if (v instanceof THREE.Texture) v.dispose()
    x.dispose()
  })
  return { obj: b.obj, done: () => b.onDispose?.() }
}

export function buildGhost(geo: Geometry, now: Slice, preview: FixPreview, mats: SceneMats): GhostBuilt {
  const group = new THREE.Group()
  group.userData.overlay = true
  const ghostMat = new THREE.MeshStandardMaterial({ color: GHOST_COLOR, transparent: true, opacity: 0.55, depthWrite: false, roughness: 0.7, emissive: GHOST_COLOR, emissiveIntensity: 0.25 })
  const fadedMat = new THREE.MeshStandardMaterial({ color: FADED_COLOR, transparent: true, opacity: 0.22, depthWrite: false, roughness: 0.9 })
  const sectorMat = new THREE.MeshBasicMaterial({ color: GHOST_COLOR, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide })
  const lineMat = new THREE.LineBasicMaterial({ color: GHOST_COLOR, transparent: true, opacity: 0.95 })
  const done: (() => void)[] = []
  let fadeId: string | null = null
  const after = preview.itemId ? preview.plan.items.find((i) => i.id === preview.itemId) : undefined
  const before = preview.itemId ? now.items.find((i) => i.id === preview.itemId) : undefined
  if (after) {
    const g = tinted(geo, preview.plan, after, mats, ghostMat)
    group.add(g.obj)
    done.push(g.done)
  }
  if (before) {
    const f = tinted(geo, now, before, mats, fadedMat)
    group.add(f.obj)
    done.push(f.done)
    fadeId = before.id
  }
  for (const s of preview.sectors) {
    if (s.length < 3) continue
    const shape = new THREE.Shape()
    s.forEach(([x, , z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)))
    shape.closePath()
    const sg = new THREE.ShapeGeometry(shape)
    sg.rotateX(-Math.PI / 2) // shape (x, −z) → world (x, z)
    const mesh = new THREE.Mesh(sg, sectorMat)
    mesh.position.y = s[0][1]
    mesh.renderOrder = 6
    const arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints(s.slice(1).map(([x, y, z]) => new THREE.Vector3(x, y + 0.002, z))), lineMat)
    arc.renderOrder = 6
    group.add(mesh, arc)
  }
  return {
    group,
    fadeId,
    dispose: () => {
      done.forEach((f) => f())
      disposeObject(group, mats.shared)
      ghostMat.dispose()
      fadedMat.dispose()
      sectorMat.dispose()
      lineMat.dispose()
    },
  }
}
