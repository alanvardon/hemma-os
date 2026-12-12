// The floor below: hallway, stairwell, old stairs, the slatted screen, the
// L-shaped banister, trimmer, the hallway window, lamp, smoke alarm and doors.
// v41 `buildBelow` (lines 885–969) as drawn from `belowLayout()`, which holds
// every number; this file only turns its parts into meshes.

import * as THREE from 'three'
import type { Geometry } from '../../../lib/husplanen/attic'
import { belowLayout, oldStairs, oldStairsDetail, WALLRAIL_RAD, type BelowCut, type BelowPart, type OldStairsDetail } from '../../../lib/husplanen/below'
import { belowLeaf } from '../../../lib/husplanen/doors'
import type { BelowDoor, PlanV2 } from '../../../lib/husplanen/plan'
import type { StairPlan } from '../../../lib/husplanen/stairs'
import type { SceneMats } from './materials'
import { box, disposeObject, planeM, profileGeo, rb, rectPath } from './util'

type Slice = Pick<PlanV2, 'items' | 'options'>

/** Treads of a stair plan (v41 `renderTreads`): oak treads and, unless `risers` is false, painted risers under straight ones. */
export function renderTreads(g: THREE.Object3D, P: StairPlan, turn: string, mats: SceneMats, risers = true) {
  const { M } = mats
  P.treads.forEach((tr) => {
    if (tr.landing) return // the attic floor itself is the landing
    const s = new THREE.Shape()
    tr.poly.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)))
    s.closePath()
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.045, bevelEnabled: false })
    geo.rotateX(-Math.PI / 2)
    geo.translate(0, tr.t - 0.045, 0)
    const m = new THREE.Mesh(geo, M.oak)
    m.castShadow = m.receiveShadow = true
    g.add(m)
    if (risers && tr.straight) {
      const xs = tr.poly.map((q) => q[0])
      const zs = tr.poly.map((q) => q[1])
      const xmin = Math.min(...xs)
      const xmax = Math.max(...xs)
      const zmin = Math.min(...zs)
      const zmax = Math.max(...zs)
      if (tr.dir === 'z') {
        const zf = turn === 'R' ? zmin : zmax
        g.add(box(xmax - xmin, P.r - 0.045, 0.02, M.trim, (xmax + xmin) / 2, tr.t - 0.045 - (P.r - 0.045) / 2, zf))
      } else g.add(box(0.02, P.r - 0.045, zmax - zmin, M.trim, xmin, tr.t - 0.045 - (P.r - 0.045) / 2, (zmax + zmin) / 2))
    }
  })
}

/** Full-brightness hallway lamp (v41): point-light intensity and the disc's emissive intensity. */
export const LAMP_FULL = 6
export const DISC_FULL = 1.6

/** Intensities for a dimmer level (0-1, clamped); at 0 the light is switched off entirely so it costs no shadow pass. */
export function hallwayLampLevels(level: number): { light: number; disc: number; on: boolean } {
  const l = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0
  return { light: LAMP_FULL * l, disc: DISC_FULL * l, on: l > 0 }
}

/** Apply the dimmer to the lamp and disc built by `buildBelow` (tagged via userData), without rebuilding anything. */
export function applyHallwayLamp(root: THREE.Object3D, level: number): void {
  const { light, disc, on } = hallwayLampLevels(level)
  root.traverse((o) => {
    if (o.userData.hallwayLamp === 'light') {
      ;(o as THREE.PointLight).intensity = light
      o.visible = on
    } else if (o.userData.hallwayLamp === 'disc') {
      ;((o as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity = disc
    }
  })
}

/** A box from A to B in plan (local x along the edge), its top at `top`. */
function edgeBox(A: [number, number], B: [number, number], h: number, d: number, top: number, mat: THREE.Material): THREE.Mesh {
  const dx = B[0] - A[0]
  const dz = B[1] - A[1]
  const len = Math.hypot(dx, dz)
  const m = box(len, h, d, mat, (A[0] + B[0]) / 2, top - h / 2, (A[1] + B[1]) / 2)
  m.rotation.y = Math.atan2(-dz, dx)
  return m
}

/**
 * The old stairs as in the owner's photos: an oak riser under every step, a
 * closed white string curving round the inner side of the turn (no post), and
 * a brass nosing on the landing's front edge.
 */
function renderOldStairsDetail(g: THREE.Object3D, D: OldStairsDetail, rise: number, mirrored: boolean, mats: SceneMats) {
  const { M } = mats
  // under each tread (4.5 cm thick); the landing's runs right up to the hallway floor
  D.risers.forEach((q, i) => {
    const landing = i === D.risers.length - 1
    g.add(edgeBox(q.a, q.b, landing ? rise : rise - 0.045, 0.018, landing ? q.t : q.t - 0.045, M.oak))
  })
  // brass nosing: a thin strip over the landing's front edge
  g.add(edgeBox(D.nosing[0], D.nosing[1], 0.022, 0.035, D.risers[D.risers.length - 1].t + 0.003, M.brass))
  // the handrail on the outer wall: a white rail on brackets, turning back into the wall at both ends
  const R = D.rail
  if (R.pts.length >= 2) {
    const curve = new THREE.CatmullRomCurve3(R.pts.map((q) => new THREE.Vector3(q.p[0], q.y, q.p[1])), false, 'centripetal')
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, R.pts.length * 3, WALLRAIL_RAD, 12, false), M.trim))
    R.returns.forEach((q) => g.add(edgeBox(q.rail, q.wall, 2 * WALLRAIL_RAD, 2 * WALLRAIL_RAD, q.y + WALLRAIL_RAD, M.trim)))
    R.brackets.forEach((q) => g.add(edgeBox(q.wall, q.rail, 0.012, 0.025, q.y - WALLRAIL_RAD + 0.004, M.trim)))
  }
  const S = D.string
  if (S.length < 2) return
  // the string: four faces (top, stairwell side, treads' side, underside) swept along the stations, plus end caps
  const pos: number[] = []
  const idx: number[] = []
  const face = (pts: (i: number) => [THREE.Vector3Tuple, THREE.Vector3Tuple]) => {
    const base = pos.length / 3
    S.forEach((_, i) => {
      const [u, v] = pts(i)
      pos.push(...u, ...v)
    })
    for (let i = 0; i + 1 < S.length; i++) {
      const a = base + 2 * i
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3)
    }
  }
  const P3 = (p: [number, number], y: number): THREE.Vector3Tuple => [p[0], y, p[1]]
  face((i) => [P3(S[i].tread, S[i].top), P3(S[i].well, S[i].top)])
  face((i) => [P3(S[i].well, S[i].top), P3(S[i].well, S[i].bottom)])
  face((i) => [P3(S[i].well, S[i].bottom), P3(S[i].tread, S[i].bottom)])
  face((i) => [P3(S[i].tread, S[i].bottom), P3(S[i].tread, S[i].top)])
  ;[0, S.length - 1].forEach((i) => {
    const base = pos.length / 3
    const s = S[i]
    pos.push(...P3(s.tread, s.top), ...P3(s.well, s.top), ...P3(s.well, s.bottom), ...P3(s.tread, s.bottom))
    if (i === 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    else idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
  })
  // the faces above wind outward for a left turn; a right turn is its mirror image
  if (mirrored) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  g.add(new THREE.Mesh(geo, M.trim))
}

/**
 * A four-panel door with casing and brass handle, or a flush cupboard panel.
 * The leaf (with its panels and handle) hangs in its own group pivoting on the
 * hinge jamb (`belowLeaf`: opposite the handle); `userData.doorLeaf` holds the
 * rotation that opens it 90° the way it swings, for `applyDoorSwings`.
 */
function doorGroup(d: BelowDoor, dh: number, mats: SceneMats): THREE.Group {
  const { M } = mats
  const g = new THREE.Group()
  const { hingeX, openRotY } = belowLeaf(d)
  const leaf = new THREE.Group()
  leaf.position.x = hingeX
  leaf.userData.doorLeaf = openRotY
  const inner = new THREE.Group() // the leaf's parts at their closed positions, shifted so the hinge is the pivot
  inner.position.x = -hingeX
  leaf.add(inner)
  g.add(leaf)
  const cs = 0.07
  inner.add(box(d.w, dh, 0.025, M.trim, 0, dh / 2, 0.012))
  if (d.kind === 'door') {
    g.add(
      box(cs, dh + cs, 0.018, M.frame, -d.w / 2 - cs / 2, (dh + cs) / 2, 0.009),
      box(cs, dh + cs, 0.018, M.frame, d.w / 2 + cs / 2, (dh + cs) / 2, 0.009),
      box(d.w + 2 * cs, cs, 0.018, M.frame, 0, dh + cs / 2, 0.009),
    )
    const pw = (d.w - 0.27) / 2
    const ph1 = dh * 0.36
    const ph2 = dh * 0.3
    ;[-1, 1].forEach((sx) => {
      const px = sx * (pw / 2 + 0.045)
      inner.add(box(pw, ph1, 0.012, M.frame, px, dh - 0.12 - ph1 / 2, 0.03), box(pw, ph2, 0.012, M.frame, px, 0.14 + ph2 / 2, 0.03))
    })
    const hs = d.flip ? -1 : 1 // handle on the right as seen from the hallway, or the left when flipped
    inner.add(box(0.025, 0.025, 0.06, M.brass, hs * (d.w / 2 - 0.08), 1.0, 0.05), box(0.12, 0.02, 0.02, M.brass, hs * (d.w / 2 - 0.12), 1.0, 0.08))
  } else inner.add(box(0.02, 0.12, 0.03, M.brass, (d.flip ? -1 : 1) * (d.w / 2 - 0.05), 1.0, 0.04))
  return g
}

/** Open (90°, the way each swings) or close every floor-below door leaf, without rebuilding anything. */
export function applyDoorSwings(root: THREE.Object3D, open: boolean): void {
  root.traverse((o) => {
    if (typeof o.userData.doorLeaf === 'number') o.rotation.y = open ? (o.userData.doorLeaf as number) : 0
  })
}

export interface BelowBuilt {
  /** Everything not in a cut-away layer. */
  root: THREE.Group
  /** The hallway walls (and what sits in them), hidden when the camera is outside. */
  cut: Record<BelowCut, THREE.Group>
  /** Cut-away anchor points (v41 CUT_B …p) for S, N and W; E is fixed at (L, −1, 0). */
  anchors: Record<BelowCut, THREE.Vector3>
  /** The floor's own material clones, kept in step and dimmed by `syncHallwayEnv`. */
  dimMats: DimMat[]
}

/**
 * The floor below has its own clones of the standard materials it shares with
 * the attic, so the dimmer can scale their environment fill without touching
 * the attic. `syncHallwayEnv` keeps a clone in step with its source (textures
 * and colours change when the plan's materials or the texture resolution do).
 */
export interface DimMat {
  src: THREE.MeshStandardMaterial
  clone: THREE.MeshStandardMaterial
  sig: string
}

const texId = (t: THREE.Texture | null) => (t ? t.uuid : '-')
function matSig(m: THREE.MeshStandardMaterial): string {
  return [m.color.getHex(), m.roughness, m.metalness, m.normalScale.x, texId(m.map), texId(m.bumpMap), texId(m.normalMap), texId(m.roughnessMap), texId(m.aoMap), texId(m.metalnessMap)].join('|')
}

/** Floor-below fill: environment light at full dimmer is today's look; at 0 it stays at this fraction so the hallway is dim but readable. */
export const ENV_FLOOR = 0.35
/** f(level) = 0.35 + 0.65 x level. */
export const envFactor = (level: number): number => ENV_FLOOR + (1 - ENV_FLOOR) * (Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0)

/**
 * Per frame: refresh stale clones, then give each the scene's environment map
 * and an intensity of `envIntensity` x envFactor(level). (three ignores a
 * material's envMapIntensity unless the material has its own envMap, so each
 * clone is pointed at the scene's.)
 */
export function syncHallwayEnv(dims: readonly DimMat[], env: THREE.Texture | null, envIntensity: number, level: number): void {
  const k = envIntensity * envFactor(level)
  for (const d of dims) {
    const sig = matSig(d.src)
    if (sig !== d.sig) {
      d.clone.copy(d.src)
      d.sig = sig
      d.clone.needsUpdate = true
    }
    if (d.clone.envMap !== env) {
      d.clone.envMap = env
      d.clone.needsUpdate = true
    }
    d.clone.envMapIntensity = k
  }
}

/** Dispose a built floor below: its geometry and own materials, then the clones (their textures belong to the source materials). */
export function disposeBelow(b: BelowBuilt, shared: ReadonlySet<THREE.Material>): void {
  const clones = new Set<THREE.Material>(b.dimMats.map((d) => d.clone))
  disposeObject(b.root, new Set([...shared, ...clones]))
  clones.forEach((m) => m.dispose())
}

export function buildBelow(geo: Geometry, plan: Slice, baseMats: SceneMats): BelowBuilt {
  const dimMats: DimMat[] = []
  const own = <T extends THREE.Material>(m: T): T => {
    if (!(m as unknown as THREE.MeshStandardMaterial).isMeshStandardMaterial) return m
    const src = m as unknown as THREE.MeshStandardMaterial
    const clone = src.clone()
    dimMats.push({ src, clone, sig: matSig(src) })
    return clone as unknown as T
  }
  const mats: SceneMats = {
    ...baseMats,
    M: Object.fromEntries(Object.entries(baseMats.M).map(([k, m]) => [k, own(m)])) as SceneMats['M'],
    M2: Object.fromEntries(Object.entries(baseMats.M2).map(([k, m]) => [k, own(m)])) as SceneMats['M2'],
  }
  const { M, M2 } = mats
  const lay = belowLayout(geo, plan)
  const B = plan.options.below
  const root = new THREE.Group()
  const cut: Record<BelowCut, THREE.Group> = { S: new THREE.Group(), N: new THREE.Group(), E: new THREE.Group(), W: new THREE.Group() }
  const matOf = (m: string): THREE.Material =>
    m === 'trim' ? M.trim : m === 'sill' ? M.sill : m === 'floor' ? M2.floor : m === 'wall' ? M2.wall : M.glass
  const add = (o: THREE.Object3D, c?: BelowCut) => {
    o.castShadow = o.receiveShadow = true
    ;(c ? cut[c] : root).add(o)
    return o
  }
  const draw = (p: BelowPart) => {
    switch (p.kind) {
      case 'box':
        add(box(p.w, p.h, p.d, matOf(p.mat), p.x, p.y, p.z), p.cut)
        return
      case 'rbox': {
        const m = rb(p.w, p.h, p.d, p.r, matOf(p.mat), p.x, p.y, p.z)
        m.rotation.y = p.rotY
        add(m)
        return
      }
      case 'plane': {
        const glass = p.mat === 'glass'
        const m = new THREE.Mesh(glass ? new THREE.PlaneGeometry(p.w, p.h) : planeM(p.w, p.h), matOf(p.mat))
        m.rotation.x = p.rotX
        m.rotation.y = p.rotY
        m.position.set(p.x, p.y, p.z)
        add(m, p.cut)
        if (glass) {
          m.userData.glass = true
          m.castShadow = false
        }
        return
      }
      case 'eastWall': {
        const es = new THREE.Shape()
        es.moveTo(p.za, 0)
        es.lineTo(p.zb, 0)
        es.lineTo(p.zb, p.ceil)
        es.lineTo(p.za, p.ceil)
        es.closePath()
        if (p.window) {
          const w = p.window
          es.holes.push(rectPath(w.wc - w.wW / 2, w.sill, w.wc + w.wW / 2, w.sill + w.wH))
        }
        const ew = new THREE.Mesh(profileGeo(es), M2.wall)
        ew.position.set(p.x, p.y, 0)
        add(ew, p.cut)
        return
      }
      case 'oldStairs': {
        const OS = oldStairs(geo, B)
        const og = new THREE.Group()
        renderTreads(og, OS.P, OS.it.turn, mats, false)
        renderOldStairsDetail(og, oldStairsDetail(OS.it, OS.P), OS.P.r, OS.it.turn === 'R', mats)
        og.position.set(p.x, p.y, p.z)
        og.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true
        })
        root.add(og)
        return
      }
      case 'lamp': {
        const lamp = new THREE.PointLight('#fff1dc', LAMP_FULL, 0, 2)
        lamp.position.set(p.x, p.y, p.z)
        lamp.userData.hallwayLamp = 'light'
        lamp.castShadow = true // as v41: `add()` set it on everything
        // The default 50 cm near plane skips the ceiling just 20 cm above
        // the bulb, leaking a band of light onto the attic gable.
        lamp.shadow.camera.near = 0.04
        lamp.shadow.camera.updateProjectionMatrix()
        root.add(lamp) // in the floor-below group, never in a cut-away layer
        return
      }
      case 'lampDisc': {
        const disc = new THREE.Mesh(
          new THREE.CylinderGeometry(0.2, 0.2, 0.06, 32),
          new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff4e2', emissiveIntensity: DISC_FULL }),
        )
        disc.userData.hallwayLamp = 'disc'
        disc.position.set(p.x, p.y, p.z)
        add(disc)
        disc.castShadow = false
        return
      }
      case 'smoke': {
        const sa = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.035, 28), M.trim)
        sa.position.set(p.x, p.y, p.z)
        add(sa)
        return
      }
      case 'smokeLed': {
        const led = new THREE.Mesh(
          new THREE.SphereGeometry(0.006, 8, 6),
          new THREE.MeshStandardMaterial({ color: '#c0392b', emissive: '#ff2a1a', emissiveIntensity: 2 }),
        )
        led.position.set(p.x, p.y, p.z)
        add(led)
        led.castShadow = false
        return
      }
      case 'door': {
        const g = doorGroup(p.door, p.dh, mats)
        g.rotation.y = p.rotY
        g.position.set(p.x, p.y, p.z)
        g.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true
        })
        cut[p.cut].add(g)
        return
      }
    }
  }
  lay.parts.forEach(draw)
  Object.values(cut).forEach((g) => root.add(g))
  const y0 = lay.y0
  const anchors: Record<BelowCut, THREE.Vector3> = {
    S: new THREE.Vector3(0, y0 + 1, lay.hall.zb),
    N: new THREE.Vector3(0, y0 + 1, lay.hall.za),
    W: new THREE.Vector3(lay.hall.xw, y0 + 1, 0),
    E: new THREE.Vector3(geo.L, -1, 0),
  }
  return { root, cut, anchors, dimMats }
}
