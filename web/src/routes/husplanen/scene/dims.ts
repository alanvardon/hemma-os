// The measurements toggle: orange dimension lines with labels on the attic
// and on the floor below (v41 `buildDims`, lines 1399–1423), and the Measure
// tab's per-step highlights (v41 showWalk 2006–2008, rafterHl 1967).

import * as THREE from 'three'
import { clamp, cm, type Geometry } from '../../../lib/husplanen/attic'
import { FF, hallRect, swRect } from '../../../lib/husplanen/below'
import type { HlBox, MeasureDim } from '../../../lib/husplanen/measure'
import type { PlanV2 } from '../../../lib/husplanen/plan'
import type { FocusDim, FocusPoly } from '../../../lib/husplanen/warningFocus'
import type { SceneLabels } from './labels'
import type { SceneMats } from './materials'
import { dimLine, hlBox, label } from './util'

type Slice = Pick<PlanV2, 'items' | 'options'>

export function buildDims(geo: Geometry, plan: Slice, mats: SceneMats, LABEL: SceneLabels): { attic: THREE.Group; below: THREE.Group } {
  const { L, HALF, KZ, H, W, KNEE_H } = geo
  const attic = new THREE.Group()
  const below = new THREE.Group()
  let into = attic
  const add = (a: number[], b: number[], text: string, lift = 0) => into.add(dimLine(a, b, text, mats.dim, lift))
  const y = 0.03
  add([0, y, HALF + 0.3], [L, y, HALF + 0.3], LABEL.a1(cm(L)))
  add([-0.3, y, -HALF], [-0.3, y, HALF], LABEL.eaves(cm(W)))
  add([0.4, y, -KZ], [0.4, y, KZ], LABEL.a2(cm(2 * KZ)), 0.15)
  add([0.05, 0, 0], [0.05, H, 0], LABEL.a4(cm(H)))
  add([0.05, 0, KZ - 0.04], [0.05, KNEE_H, KZ - 0.04], LABEL.a3(cm(KNEE_H)))
  plan.items.forEach((i) => {
    if (i.type === 'curved') add([0, y, i.z], [i.x, y, i.z], LABEL.bottomStep(cm(i.x)), 0.15)
  })
  const B = plan.options.below
  if (!B.show) return { attic, below }
  into = below
  const h = hallRect(geo, B)
  const r = swRect(geo, B)
  const y0 = -FF(B) + 0.03
  const dirH = B.side === 'S' ? -1 : 1
  const inner = B.side === 'S' ? r.z0 : r.z1
  const hallSide = B.side === 'S' ? h.za : h.zb
  const px = clamp(r.x0 + B.screen, r.x0, r.x1)
  add([h.xw, y0, hallSide - dirH * 0.2], [L, y0, hallSide - dirH * 0.2], LABEL.b3(cm(L - h.xw)))
  add([h.xw + 0.15, y0, h.za], [h.xw + 0.15, y0, h.zb], LABEL.plain(cm(h.zb - h.za)))
  add([r.x0, y0, inner + dirH * 0.15], [r.x1, y0, inner + dirH * 0.15], LABEL.b4(cm(r.x1 - r.x0)))
  add([r.x0 + 0.2, y0, r.z0], [r.x0 + 0.2, y0, r.z1], LABEL.b5(cm(r.z1 - r.z0)))
  add([(r.x0 + r.x1) / 2, y0, inner], [(r.x0 + r.x1) / 2, y0, hallSide], LABEL.b6(cm(Math.abs(hallSide - inner))))
  add([h.xw + 0.5, y0, hallSide - dirH * 0.4], [h.xw + 0.5, y0 + B.ceil - 0.03, hallSide - dirH * 0.4], LABEL.b1(cm(B.ceil)))
  add([r.x0, y0 + 1.15, inner + dirH * 0.05], [px, y0 + 1.15, inner + dirH * 0.05], LABEL.b7(cm(B.screen)))
  B.doors.forEach((d, i) => {
    const l = label(LABEL.door(i, d, cm(d.at), cm(d.w)), 'dim')
    if (d.wall === 'W') l.position.set(h.xw + 0.08, y0 + 2.15, h.za + d.at)
    else l.position.set(L - d.at, y0 + 2.15, d.wall === 'N' ? h.za + 0.08 : h.zb - 0.08)
    below.add(l)
  })
  return { attic, below }
}

/**
 * What the 3D view highlights: the open step under Measure, or where a
 * warning applies ("Show where", lib/husplanen/warningFocus.ts). Never both.
 */
export interface MeasureHighlight {
  code: string
  dims: (MeasureDim | FocusDim)[]
  boxes: HlBox[]
  /** Rafters to highlight: [rafter x, slope]. */
  hl: [number, 'S' | 'N'][]
  /** Outlined planar regions (warnings only). */
  polys?: FocusPoly[]
}

/** The `code` of the distances shown while a thing is moved: numbers only, no step's name. */
export const DISTANCES = 'distances'

/** A warning's highlight ("Show where") has regions; a Measure step's does not. */
export const isFocus = (hl: MeasureHighlight | null | undefined): boolean => !!hl && Array.isArray(hl.polys)

const UP = new THREE.Vector3(0, 1, 0)

/** A solid rod from a to b (a thick line that reads at any zoom), drawn over everything. */
function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material): THREE.Mesh {
  const d = b.clone().sub(a)
  const len = Math.max(d.length(), 1e-4)
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10, 1), mat)
  m.position.copy(a).add(b).multiplyScalar(0.5)
  m.quaternion.setFromUnitVectors(UP, d.normalize())
  m.renderOrder = 9
  m.userData.overlay = true
  return m
}

/** A warning's measuring line: a rod with end ticks, its label beside the middle. */
function focusDim(d: FocusDim, mats: SceneMats, LABEL: SceneLabels): THREE.Group {
  const g = new THREE.Group()
  const A = new THREE.Vector3(...d.a)
  const B = new THREE.Vector3(...d.b)
  g.add(rod(A, B, 0.009, mats.focusLine))
  const dir = B.clone().sub(A).normalize()
  // ticks across the line: horizontal for a vertical line, vertical otherwise
  const tk = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(0.08, 0, 0) : new THREE.Vector3(0, 0.08, 0)
  for (const P of [A, B]) g.add(rod(P.clone().sub(tk), P.clone().add(tk), 0.007, mats.focusLine))
  const l = label(LABEL.focus(d.tag, d.cm), 'focus')
  l.position.copy(A).add(B).multiplyScalar(0.5)
  g.add(l)
  return g
}

/** A warning's region: a translucent fill and a solid outline, over everything. */
function focusPoly(pts: readonly (readonly number[])[], mats: SceneMats): THREE.Object3D[] {
  const out = polyMesh(pts, mats.focusFill, null)
  out.forEach((o) => (o.renderOrder = 7))
  const v = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]))
  v.forEach((a, i) => out.push(rod(a, v[(i + 1) % v.length], 0.006, mats.focusLine)))
  return out
}

/** A planar polygon as a filled mesh (triangulated in its own plane) and an outline always drawn on top. */
function polyMesh(pts: readonly (readonly number[])[], fill: THREE.Material, line: THREE.Material | null): THREE.Object3D[] {
  const v = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]))
  if (v.length < 3) return []
  // Newell's normal: drop the axis it points along most, triangulate in the other two
  const n = new THREE.Vector3()
  v.forEach((a, i) => {
    const b = v[(i + 1) % v.length]
    n.x += (a.y - b.y) * (a.z + b.z)
    n.y += (a.z - b.z) * (a.x + b.x)
    n.z += (a.x - b.x) * (a.y + b.y)
  })
  const ax = Math.abs(n.x) >= Math.abs(n.y) && Math.abs(n.x) >= Math.abs(n.z) ? 'x' : Math.abs(n.y) >= Math.abs(n.z) ? 'y' : 'z'
  const flat = v.map((p) => (ax === 'x' ? new THREE.Vector2(p.y, p.z) : ax === 'y' ? new THREE.Vector2(p.x, p.z) : new THREE.Vector2(p.x, p.y)))
  const tris = THREE.ShapeUtils.triangulateShape(flat, [])
  const out: THREE.Object3D[] = []
  if (tris.length) {
    const g = new THREE.BufferGeometry().setFromPoints(v)
    g.setIndex(tris.flat())
    const m = new THREE.Mesh(g, fill)
    m.renderOrder = 4
    m.userData.overlay = true
    out.push(m)
  }
  if (!line) return out
  const l = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(v), line)
  l.renderOrder = 6
  l.userData.overlay = true
  out.push(l)
  return out
}

/**
 * The highlight's dimension lines, boxes, regions and highlighted rafters.
 * `rafters`: the rafter meshes per slope (their `userData.rx` is the rafter x).
 */
export function buildHighlights(hl: MeasureHighlight, rafters: Record<'S' | 'N', THREE.Object3D>, mats: SceneMats, LABEL: SceneLabels): THREE.Group {
  const g = new THREE.Group()
  if (isFocus(hl)) {
    hl.dims.forEach((d) => {
      if ('tag' in d) g.add(focusDim(d, mats, LABEL))
    })
    hl.boxes.forEach((b) => {
      const m = hlBox(mats.focusFill, ...b)
      m.renderOrder = 7
      g.add(m)
    })
    hl.polys?.forEach((p) => focusPoly(p.pts, mats).forEach((o) => g.add(o)))
    addRafters(hl, rafters, mats, g)
    return g
  }
  hl.dims.forEach((d) => g.add(dimLine(d.a, d.b, 'tag' in d ? LABEL.focus(d.tag, d.cm) : hl.code === DISTANCES ? LABEL.plain(d.cm) : LABEL.step(hl.code, d.cm, d.sill), mats.dim, 0, true)))
  hl.boxes.forEach((b) => g.add(hlBox(mats.hl, ...b)))
  hl.polys?.forEach((p) => polyMesh(p.pts, mats.hl, mats.dim).forEach((o) => g.add(o)))
  addRafters(hl, rafters, mats, g)
  return g
}

function addRafters(hl: MeasureHighlight, rafters: Record<'S' | 'N', THREE.Object3D>, mats: SceneMats, g: THREE.Group) {
  hl.hl.forEach(([x, side]) => {
    rafters[side].children.forEach((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh || Math.abs(m.userData.rx - x) > 1e-6) return
      const c = new THREE.Mesh(m.geometry.clone(), mats.hl)
      c.position.copy(m.position)
      c.rotation.copy(m.rotation)
      c.scale.set(2.2, 1.25, 1.01)
      c.renderOrder = 4
      c.userData.overlay = true
      g.add(c)
    })
  })
}
