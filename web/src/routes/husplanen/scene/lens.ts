// What the 3D view shows besides the camera's pose: the room left for an open
// drawer, the pace of a flight, the angle of a small picture, and where a drawn
// item is on screen.

import * as THREE from 'three'
import type { Pt3 } from '../../../lib/husplanen/measure'

/** The 3D view's own field of view, in degrees. */
export const OWN_FOV = 48

export interface WorldBox {
  min: Pt3
  max: Pt3
}

/** CSS pixels from the canvas's top left corner. */
export interface ScreenBox {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** One frame of easing `k` to 0 or 1, at the same speed whatever the frame rate. */
export function stepAside(k: number, want: 0 | 1, dt: number): number {
  const next = k + (want - k) * (1 - Math.exp(-10.5 * dt))
  return Math.abs(want - next) < 0.004 ? want : next
}

/** Up to this wide a drawer is a sheet at the bottom of the window; husplanen.css has the same width. */
const SHEET_BELOW = 860

/**
 * At `k` = 1 the picture is clear of an open drawer: smaller and to the left of
 * one on the right (27rem), moved up over a sheet at the bottom. 0 undoes it.
 */
export function aimAside(camera: THREE.PerspectiveCamera, k: number, w: number, h: number) {
  const sheet = w <= SHEET_BELOW
  camera.zoom = sheet ? 1 : 1 - 0.23 * k
  if (k) camera.setViewOffset(w, h, sheet ? 0 : 238 * k, sheet ? 0.18 * h * k : 0, w, h)
  else camera.clearViewOffset() // updates the projection too
}

/** How far along a flight is at `k` of its time: a move with a start and a stop, or for a slow one (`drift`) nearly even speed all the way. */
export function easeFlight(k: number, drift = false): number {
  if (drift) return k - Math.sin(2 * Math.PI * k) * 0.06
  return k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2
}

/** The camera poses are composed for a wide window: a narrower picture opens the angle to keep its sides. */
export function fitFov(aspect: number): number {
  if (aspect >= 1.5) return OWN_FOV
  return 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(OWN_FOV / 2)) * 1.5 / aspect))
}

/** A world box as last drawn, cut off at the camera's near plane; null when all of it is behind the camera. */
export function screenBox(box: THREE.Box3, camera: THREE.PerspectiveCamera, w: number, h: number): ScreenBox | null {
  const { min, max } = box
  const { near } = camera
  const toClip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const corners = Array.from({ length: 8 }, (_, i) =>
    new THREE.Vector4(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z, 1).applyMatrix4(toClip))
  const out = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  const take = (p: THREE.Vector4) => {
    const x = (p.x / p.w + 1) / 2 * w
    const y = (1 - p.y / p.w) / 2 * h
    out.x0 = Math.min(out.x0, x)
    out.y0 = Math.min(out.y0, y)
    out.x1 = Math.max(out.x1, x)
    out.y1 = Math.max(out.y1, y)
  }
  corners.forEach((a, i) => {
    // in clip space w is the distance in front of the camera
    if (a.w >= near) take(a)
    for (const axis of [1, 2, 4]) {
      if (i & axis) continue
      const b = corners[i | axis]
      if (a.w >= near !== b.w >= near) take(a.clone().lerp(b, (near - a.w) / (b.w - a.w)))
    }
  })
  return out.x0 === Infinity ? null : out
}

/**
 * The drawn items' world boxes. Measuring one walks all its meshes, so it is
 * kept until the item is drawn anew (a new group) or its furniture model
 * arrives (a new last child).
 */
export function createItemBoxes(groups: ReadonlyMap<string, THREE.Object3D>) {
  const kept = new WeakMap<THREE.Object3D, { last: THREE.Object3D | undefined; box: THREE.Box3 }>()
  return (id: string): THREE.Box3 | null => {
    const group = groups.get(id)
    if (!group || !isShown(group)) return null
    const last = group.children.at(-1)
    const known = kept.get(group)
    if (known && known.last === last) return known.box
    const box = new THREE.Box3()
    group.updateWorldMatrix(true, false)
    // warning boxes and hatching are not part of the item
    group.children.forEach((c) => c.userData.overlay || box.expandByObject(c))
    if (box.isEmpty()) return null
    kept.set(group, { last, box })
    return box
  }
}

export function isShown(o: THREE.Object3D | null): boolean {
  for (let p = o; p; p = p.parent) if (!p.visible) return false
  return true
}
