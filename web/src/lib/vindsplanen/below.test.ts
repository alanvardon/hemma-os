import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from './attic'
import { BELOW_DEF, belowLayout, belowWin, FF, hallRect, OLD_W, oldStairs, oldStairsDetail, STRING_OVER, STRING_R, STRING_T, swRect, WALLRAIL_BRACKETS, WALLRAIL_H, WALLRAIL_OFF, type BelowPart } from './below'
import { fpGround, fpTry, walkWorld, type WalkPose } from './walk'
import { pip, toWorld, type Pt } from './stairs'
import { measureSteps } from './measure'
import { examplePlan } from './plan'
import { expectClose, FIXTURE_NAMES, goldPlan, type GoldMesh } from './testkit'

describe('floor-below rectangles and old stairs — parity with v41', () => {
  it.each(FIXTURE_NAMES)('%s', (name) => {
    const { gold, plan, geo } = goldPlan(name)
    const B = plan.options.below
    const os = oldStairs(geo, B)
    expectClose(
      {
        F: FF(B),
        sw: swRect(geo, B),
        hall: hallRect(geo, B),
        oldW: OLD_W(B),
        win: belowWin(geo, B),
        old: { it: os.it, P: { n: os.P.n, r: os.P.r, g: os.P.g, F: os.P.F, treads: os.P.treads, opening: os.P.opening, arrive: os.P.arrive, turn: os.P.turn, pivot: os.P.pivot, a: os.P.a, wk: os.P.wk, spiral: false } },
      },
      { F: gold.below.F, sw: gold.below.sw, hall: gold.below.hall, oldW: gold.below.oldW, win: gold.below.win, old: gold.below.old },
    )
  })
})

/** Our parts as the objects v41 adds to the floor below, in order. */
function asMeshes(parts: BelowPart[]) {
  return parts.map((p) => {
    switch (p.kind) {
      case 'box':
        return { type: 'Mesh', geo: 'BoxGeometry', size: [p.w, p.h, p.d], pos: [p.x, p.y, p.z], rot: [0, 0, 0], cut: p.cut ?? '' }
      case 'rbox':
        return { type: 'Mesh', geo: 'RoundedBoxGeometry', size: [p.w, p.h, p.d], pos: [p.x, p.y, p.z], rot: [0, p.rotY, 0], cut: '' }
      case 'plane':
        return { type: 'Mesh', geo: 'PlaneGeometry', size: [p.w, p.h], pos: [p.x, p.y, p.z], rot: [p.rotX, p.rotY, 0], cut: p.cut ?? '' }
      case 'eastWall':
        return { type: 'Mesh', geo: 'ShapeGeometry', size: [], pos: [p.x, p.y, 0], rot: [0, 0, 0], cut: 'E' }
      case 'oldStairs':
        return { type: 'Group', geo: null, size: [], pos: [p.x, p.y, p.z], rot: [0, 0, 0], cut: '' }
      case 'lamp':
        return { type: 'PointLight', geo: null, size: [], pos: [p.x, p.y, p.z], rot: [0, 0, 0], cut: '' }
      case 'lampDisc':
      case 'smoke':
        return { type: 'Mesh', geo: 'CylinderGeometry', size: [], pos: [p.x, p.y, p.z], rot: [0, 0, 0], cut: '' }
      case 'smokeLed':
        return { type: 'Mesh', geo: 'SphereGeometry', size: [], pos: [p.x, p.y, p.z], rot: [0, 0, 0], cut: '' }
      case 'door':
        return { type: 'Group', geo: null, size: [], pos: [p.x, p.y, p.z], rot: [0, p.rotY, 0], cut: p.cut }
    }
  })
}
function goldMeshes(ms: GoldMesh[]) {
  return ms.map((m) => {
    const size =
      m.geo === 'BoxGeometry' || m.geo === 'RoundedBoxGeometry' ? [m.params.width, m.params.height, m.params.depth] : m.geo === 'PlaneGeometry' ? [m.params.width, m.params.height] : []
    return { type: m.type, geo: m.geo, size, pos: m.pos, rot: m.rot, cut: m.cut }
  })
}

describe('belowLayout — every part v41 buildBelow draws (trimmer, floor, walls, window, banisters, screen, old stairs, doors)', () => {
  it.each(FIXTURE_NAMES)('%s', (name) => {
    const { gold, plan, geo } = goldPlan(name)
    expectClose(asMeshes(belowLayout(geo, plan).parts), goldMeshes(gold.below.parts))
  })

  it('the trimmer joist appears only when the floor is extended over the stairwell', () => {
    const { plan, geo } = goldPlan('owner-like')
    const trimmer = (fill: number) =>
      belowLayout(geo, { ...plan, options: { ...plan.options, below: { ...plan.options.below, fill } } }).parts.filter((p) => p.kind === 'box' && p.h === 0.22)
    expect(trimmer(0)).toHaveLength(0)
    const [t] = trimmer(0.1)
    expect(t).toMatchObject({ kind: 'box', w: 0.045 })
    if (t.kind !== 'box') throw new Error('box')
    expect(t.x).toBeCloseTo(swRect(geo, plan.options.below).x0 + 0.1 - 0.0225, 12)
  })
})

describe('hand-verified floor below (defaults)', () => {
  const geo = deriveGeometry(ATTIC_DEF)
  const B = { ...BELOW_DEF }

  it('the stairwell sits against the north wall at the east end', () => {
    expect(swRect(geo, B)).toEqual({ x0: 8.5 - 2.3, x1: 8.5, z0: -2.1, z1: -1.1 })
    expect(hallRect(geo, B)).toEqual({ xw: 8.5 - 4.75, za: -2.1, zb: -1.1 + 1.3 })
  })

  it('floor to floor is ceiling + slab; old stairs default to round(F / 18.5 cm) rises', () => {
    expect(FF(B)).toBeCloseTo(2.58, 12)
    expect(oldStairs(geo, B).P.n).toBe(14)
  })

  it('step 10 of the old stairs to the hallway-above ceiling (owner-like, default storey heights)', () => {
    // 14 rises over F2 = 2.58 m: step 10 is 10 · 2.58 / 14 = 1.843 m above the ground floor.
    // The hallway ceiling is F2 + ceil = 2.58 + 2.30 = 4.88 m above the ground floor, so
    // 4.88 − 1.843 = 3.037 m ≈ 304 cm. (The plan's "~309 cm" depends on the owner's measured
    // B8 storey height, which this fictional fixture does not carry.)
    const { geo: g, plan } = goldPlan('owner-like')
    const B = plan.options.below
    const os = oldStairs(g, B)
    const step10 = os.P.treads[9].t
    expect(step10).toBeCloseTo((10 * 2.58) / 14, 12)
    expect(Math.round((FF(B) + B.ceil - step10) * 100)).toBe(304)
  })
})

describe('old stairs: step 2 starts under the opening, the turn begins before the corner', () => {
  // Fictional stairs shaped like the owner's: 14 rises, 92 cm wide, 21 cm going,
  // 7 winders and 1 straight step after the turn, against the north wall.
  // Walking up: 1–5 straight, 6–12 winders, 13 straight, 14 the hallway floor.
  const geo = deriveGeometry(ATTIC_DEF)
  const B = { ...BELOW_DEF, oldN: 14, oldW: 0.92, oldG: 0.21, oldK: 7, oldB: 1 }
  const { it: os, P } = oldStairs(geo, B)
  const area = (poly: [number, number][]) =>
    Math.abs(
      poly.reduce((s, [x, z], i) => {
        const [x2, z2] = poly[(i + 1) % poly.length]
        return s + x * z2 - x2 * z
      }, 0),
    ) / 2

  it('13 treads = 5 straight + 7 winders + 1 straight; the front of step 2 sits under the opening\'s west end', () => {
    expect([P.a, P.wk, os.b]).toEqual([5, 7, 1])
    expect(P.treads).toHaveLength(13)
    expect(P.treads.slice(0, 5).every((q) => q.straight && !q.dir)).toBe(true)
    expect(P.treads.slice(5, 12).every((q) => !q.straight)).toBe(true)
    expect(P.treads[12]).toMatchObject({ straight: true, dir: 'z' }) // step 13; step 14 is the hallway floor
    expect(P.treads[12].t).toBeCloseTo((13 * 2.58) / 14, 12)
    // opening 8.5 − 2.30 = 6.20: the foot one going west of it, 5.99 (v41: 8.5 − 0.92 − 1.05 = 6.53)
    expect(os.x).toBeCloseTo(5.99, 12)
    expect(os.x + os.g).toBeCloseTo(swRect(geo, B).x0, 12)
    // so the turn begins 2.30 − 0.92 − 4 · 0.21 = 0.54 before the corner post
    expect(os.lead).toBeCloseTo(0.54, 12)
    expect(P.pivot[0]).toBeCloseTo(5 * 0.21 + 0.54, 12)
  })

  it('the winders tile the turn exactly (lead + corner square), rising one rise each, none narrowing to a point', () => {
    const winders = P.treads.slice(P.a, P.a + 7)
    expect(winders.reduce((s, q) => s + area(q.poly), 0)).toBeCloseTo((0.54 + 0.92) * 0.92, 10)
    winders.forEach((q, j) => {
      expect(q.t).toBeCloseTo((P.a + j + 1) * P.r, 10)
      expect(q.poly.length).toBeGreaterThanOrEqual(4) // a post-side edge (lead / 7 ≈ 7.7 cm), not a v41 triangle
    })
    // the first winder starts flush with the end of the straight flight
    expect(Math.min(...winders[0].poly.map((p) => p[0]))).toBeCloseTo(P.a * P.g, 12)
    // the last winder ends on the exit edge through the post
    expect(winders[6].poly.some(([x, z]) => Math.abs(x - P.pivot[0]) < 1e-9 && Math.abs(z - P.pivot[1]) < 1e-9)).toBe(true)
  })

  describe('the top flight reaching past a 1.00 m stairwell into the hallway', () => {
    // 0.92 m of stairs + 1 step of 0.21 m after the turn = 1.13 m from the long
    // wall, 13 cm past the 1.00 m stairwell's hallway edge (z1 = −1.10).
    const plan = { items: [], options: { below: B } } as unknown as Parameters<typeof belowLayout>[1]
    const lay = belowLayout(geo, plan)
    const floors = lay.parts.filter((p): p is Extract<BelowPart, { kind: 'plane' }> => p.kind === 'plane' && p.mat === 'floor' && Math.abs(p.y - lay.y0) < 1e-9)
    const floorAt = (x: number, z: number) => floors.some((f) => Math.abs(x - f.x) <= f.w / 2 && Math.abs(z - f.z) <= f.h / 2)
    const r = swRect(geo, B)

    it('the hallway floor is open over the strip step 13 crosses, between the corner post and the east wall', () => {
      expect(floorAt(r.x1 - 0.1, r.z1 + 0.06)).toBe(false) // over step 13
      expect(floorAt(r.x1 - 0.1, r.z1 + 0.14)).toBe(true) // just past it: hallway floor
      expect(floorAt(r.x1 - 0.92 - 0.05, r.z1 + 0.06)).toBe(true) // west of the post: hallway floor
    })

    it('the stairwell wall stops under step 13 there: up to the bottom of its riser (12 rises)', () => {
      const walls = lay.parts.filter((p): p is Extract<BelowPart, { kind: 'plane' }> => p.kind === 'plane' && p.mat === 'wall' && Math.abs(p.z - (r.z1 + 0.01)) < 1e-9 && p.rotY === 0)
      const east = walls.find((p) => p.x > r.x1 - 0.92)!
      expect(east.w).toBeCloseTo(0.92, 12)
      expect(east.h).toBeCloseTo(12 * P.r, 12)
    })

    it('a stairwell wide enough for the stairs keeps the hallway floor whole beside it', () => {
      const wide = { ...B, sw: 1.2 }
      const L2 = belowLayout(geo, { items: [], options: { below: wide } } as unknown as Parameters<typeof belowLayout>[1])
      const r2 = swRect(geo, wide)
      const f2 = L2.parts.filter((p): p is Extract<BelowPart, { kind: 'plane' }> => p.kind === 'plane' && p.mat === 'floor' && Math.abs(p.y - L2.y0) < 1e-9)
      expect(f2.some((f) => Math.abs(r2.x1 - 0.1 - f.x) <= f.w / 2 && Math.abs(r2.z1 + 0.06 - f.z) <= f.h / 2)).toBe(true)
      expect(f2).toHaveLength(floors.length - 1)
    })
  })

  it('an opening too short to put step 2 under it: the turn still begins one going before the corner', () => {
    const short = { ...B, len: 1.5 }
    const { it: o } = oldStairs(geo, short)
    expect(o.lead).toBeCloseTo(0.21, 12)
    expect(o.x).toBeCloseTo(8.5 - 0.92 - 5 * 0.21 - 0.21, 12)
  })

  it('B8 line: from the front of step 2 up to the hallway floor (owner: 266 cm over 12 rises)', () => {
    const base = examplePlan()
    const tall = { ...B, ground: ((266 / 12) * 14) / 100 }
    const step = measureSteps(geo, { options: { ...base.options, below: tall } }).find((s) => s.code === 'B8')!
    const [d] = step.dims
    expect(d.b[1] - d.a[1]).toBeCloseTo(2.66, 12) // 12 rises of 22.2 cm, standing on step 2
    expect(d.cm).toBe(266)
    // at the front edge of step 2 (2 cm in, so it stands on the step)
    expect(d.a[0] - (oldStairs(geo, tall).it.x + tall.oldG)).toBeCloseTo(0.02, 12)
  })
})

// The owner's photos (2026-11-29): from the hallway landing (brass nosing on
// its edge) the stairs go down straight steps, then winders round a curved
// white string on the stairwell side, then the long flight along the wall.
describe('old stairs as in the photos: straight steps at the top, winders round a curved string', () => {
  const geo = deriveGeometry(ATTIC_DEF)
  const area = (poly: Pt[]) =>
    Math.abs(poly.reduce((s, [x, z], i) => s + x * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * z, 0)) / 2
  const layoutOf = (B: typeof BELOW_DEF) => belowLayout(geo, { items: [], options: { below: B } } as unknown as Parameters<typeof belowLayout>[1])

  describe('two straight steps after the turn (15 rises, 92 cm, 21 cm going, 8 winders, 2 after)', () => {
    // Walking up: 1–4 straight, 5–12 winders, 13–14 straight, 15 the hallway floor.
    const B = { ...BELOW_DEF, oldN: 15, oldW: 0.92, oldG: 0.21, oldK: 8, oldB: 2 }
    const { it: os, P } = oldStairs(geo, B)
    const D = oldStairsDetail(os, P)
    const w = (p: Pt) => toWorld(os, p[0], p[1])
    const top2 = P.treads.slice(-2)

    it('14 treads = 4 straight + 8 winders + 2 straight, the last two full width and one going deep', () => {
      expect([P.a, P.wk, os.b, P.treads.length]).toEqual([4, 8, 2, 14])
      top2.forEach((q, j) => {
        expect(q).toMatchObject({ straight: true, dir: 'z' })
        expect(q.t).toBeCloseTo((13 + j) * P.r, 12)
        const xs = q.poly.map((p) => p[0])
        const zs = q.poly.map((p) => p[1])
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.92, 12) // full width of the stairs
        expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(0.21, 12) // one going
        expect(area(q.poly)).toBeCloseTo(0.92 * 0.21, 12) // a rectangle
      })
    })

    it('the top step ends flush with the landing edge: one rise below the hallway floor, the brass nosing on that edge', () => {
      expect(P.F - top2[1].t).toBeCloseTo(P.r, 12)
      const back = Math.max(...top2[1].poly.map((p) => p[1])) // a right turn climbs toward +z
      D.nosing.forEach((p) => expect(p[1]).toBeCloseTo(back, 12))
      expect(Math.abs(D.nosing[1][0] - D.nosing[0][0])).toBeCloseTo(0.92, 12)
      // in the world: 0.92 + 2 · 0.21 = 1.34 m out from the long wall (z0 = −2.10)
      expect(w(D.nosing[0])[1]).toBeCloseTo(-2.1 + 1.34, 12)
      // and the landing riser closes the last rise there
      const last = D.risers[D.risers.length - 1]
      expect(last.t).toBeCloseTo(P.F, 12)
      expect([last.a, last.b]).toEqual(D.nosing)
    })

    it('the hallway floor is open over both steps and starts at the landing edge', () => {
      const lay = layoutOf(B)
      const floors = lay.parts.filter((p): p is Extract<BelowPart, { kind: 'plane' }> => p.kind === 'plane' && p.mat === 'floor' && Math.abs(p.y - lay.y0) < 1e-9)
      const floorAt = (x: number, z: number) => floors.some((f) => Math.abs(x - f.x) <= f.w / 2 - 1e-9 && Math.abs(z - f.z) <= f.h / 2 - 1e-9)
      const x = 8.5 - 0.46
      expect(floorAt(x, -0.98)).toBe(false) // over step 13
      expect(floorAt(x, -0.78)).toBe(false) // over step 14
      expect(floorAt(x, -0.74)).toBe(true) // the landing
    })
  })

  describe('no winder tapers to a point, for 3 to 8 winders', () => {
    const cases = [3, 4, 5, 6, 7, 8].flatMap((k) =>
      [0, 1, 2].flatMap((b) => [
        { k, b, B: { ...BELOW_DEF, oldN: 14, oldW: 0.92, oldG: 0.21, oldK: k, oldB: b } },
        { k, b, B: { ...BELOW_DEF, oldN: 14, oldW: 0.92, oldG: 0.21, oldK: k, oldB: b, len: 1.5 } }, // short opening
      ]),
    )
    it.each(cases)('$k winders, $b after (opening $B.len m)', ({ k, B }) => {
      const { it: os, P } = oldStairs(geo, B)
      expect(os.lead).toBeGreaterThanOrEqual(0.21 - 1e-12) // the turn begins at least one going before the corner
      const winders = P.treads.slice(P.a, P.a + k)
      expect(winders.every((q) => !q.straight)).toBe(true)
      // together they fill the lead and the corner square exactly
      expect(winders.reduce((s, q) => s + area(q.poly), 0)).toBeCloseTo((os.lead + 0.92) * 0.92, 10)
      winders.forEach((q) => {
        expect(q.poly.length).toBeGreaterThanOrEqual(4)
        // its edge on the stairwell side (the inner line, |z| = w/2 and x ≤ the corner) is lead / k long, not a point
        const inner = q.poly.filter(([x, z]) => Math.abs(Math.abs(z) - 0.46) < 1e-9 && x <= P.pivot[0] + 1e-9 && Math.sign(z) === Math.sign(P.pivot[1]))
        const xs = inner.map((p) => p[0])
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(os.lead / k, 10)
        expect(area(q.poly)).toBeGreaterThan(0.02)
      })
    })

    it('the defaults (nothing counted yet) also start the turn one going early', () => {
      const { it: os } = oldStairs(geo, BELOW_DEF)
      expect(os.lead).toBeCloseTo(0.24, 12)
    })
  })

  describe('the closed string on the stairwell side (14 rises, 92 cm, 21 cm going, 7 winders, 1 after)', () => {
    const B = { ...BELOW_DEF, oldN: 14, oldW: 0.92, oldG: 0.21, oldK: 7, oldB: 1 }
    const { it: os, P } = oldStairs(geo, B)
    const D = oldStairsDetail(os, P)
    const S = D.string
    const x0 = P.pivot[0]

    it('runs from the foot of the stairs to the landing edge, STRING_OVER above the step fronts', () => {
      expect(S[0].tread[0]).toBeCloseTo(0, 12)
      expect(S[0].top).toBeCloseTo(P.r + STRING_OVER, 12)
      const end = S[S.length - 1]
      expect(end.tread[1]).toBeCloseTo(D.nosing[0][1], 12)
      expect(end.top).toBeCloseTo(P.F + STRING_OVER, 12)
      S.forEach((q) => expect(q.top - q.bottom).toBeLessThanOrEqual(0.3 + 1e-12))
      S.forEach((q) => expect(q.bottom).toBeGreaterThanOrEqual(0))
    })

    it('stands above every step it runs beside', () => {
      let beside = 0
      S.forEach((q) => {
        // 3 cm in from the string, on the steps
        const dx = q.tread[0] - q.well[0]
        const dz = q.tread[1] - q.well[1]
        const l = Math.hypot(dx, dz)
        const p: Pt = [q.tread[0] + (dx / l) * 0.03, q.tread[1] + (dz / l) * 0.03]
        const on = P.treads.filter((t) => pip(t.poly, p[0], p[1]))
        on.forEach((t) => expect(q.top).toBeGreaterThan(t.t + 0.05))
        beside += on.length ? 1 : 0
      })
      expect(beside).toBe(S.length) // every station has a step beside it
    })

    it('curves round the turn (radius STRING_R on the stairwell side) with no post at the corner', () => {
      // the circle's centre: STRING_T + STRING_R back from the corner along both flights' inner edges
      const C: Pt = [x0 - STRING_T - STRING_R, P.pivot[1] + Math.sign(P.pivot[1]) * (STRING_T + STRING_R)]
      const onArc = S.filter((q) => Math.abs(Math.hypot(q.well[0] - C[0], q.well[1] - C[1]) - STRING_R) < 1e-9 && q.well[0] > C[0] - 1e-9)
      expect(onArc.length).toBeGreaterThanOrEqual(15)
      // the stairwell face keeps clear of the corner of the steps by at least the string's thickness
      S.forEach((q) => expect(Math.hypot(q.well[0] - P.pivot[0], q.well[1] - P.pivot[1])).toBeGreaterThanOrEqual(STRING_T - 1e-9))
      // and turns smoothly: never more than 90°/16 between stations
      for (let i = 2; i < S.length; i++) {
        const a = Math.atan2(S[i - 1].well[1] - S[i - 2].well[1], S[i - 1].well[0] - S[i - 2].well[0])
        const b = Math.atan2(S[i].well[1] - S[i - 1].well[1], S[i].well[0] - S[i - 1].well[0])
        const d = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))
        expect(d).toBeLessThanOrEqual(Math.PI / 32 + 1e-9)
      }
    })

    it('a riser under every step and the landing, each on the edge the step shares with the one below', () => {
      expect(D.risers).toHaveLength(P.treads.length + 1)
      expect(D.risers[0].a[0]).toBeCloseTo(0, 12)
      expect(D.risers[0].b[0]).toBeCloseTo(0, 12)
      D.risers.slice(0, -1).forEach((q, i) => {
        expect(q.t).toBeCloseTo(P.treads[i].t, 12)
        expect(Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1])).toBeGreaterThan(0.05)
      })
    })

    it('with no straight step after the turn the string runs straight to the landing', () => {
      const B0 = { ...B, oldB: 0 }
      const O = oldStairs(geo, B0)
      const D0 = oldStairsDetail(O.it, O.P)
      const end = D0.string[D0.string.length - 1]
      expect(end.tread[0]).toBeCloseTo(O.P.pivot[0] + 0.01, 12)
      expect(end.top).toBeCloseTo(O.P.F + STRING_OVER, 12)
      expect(D0.string.every((q) => Math.abs(q.well[1] - D0.string[0].well[1]) < 1e-12)).toBe(true)
    })
  })
})

// The photos (IMG_8646/8647/8649/8650): a white handrail on brackets along the
// outer walls, from the foot round the turn to the landing edge.
describe('the handrail on the old stairs\' outer wall (14 rises, 92 cm, 21 cm going, 7 winders, 1 after)', () => {
  const geo = deriveGeometry(ATTIC_DEF)
  const B = { ...BELOW_DEF, oldN: 14, oldW: 0.92, oldG: 0.21, oldK: 7, oldB: 1 }
  const { it: os, P } = oldStairs(geo, B)
  const D = oldStairsDetail(os, P)
  const rail = D.rail
  const r = swRect(geo, B)
  const W = (p: Pt) => toWorld(os, p[0], p[1])
  const pts = rail.pts.map((q) => ({ w: W(q.p), y: q.y, p: q.p }))

  it('runs from the foot of the stairs to the landing edge, 0.9 m above the step fronts at both ends', () => {
    const [a, b] = [pts[0], pts[pts.length - 1]]
    expect(a.p[0]).toBeCloseTo(0, 12) // over the front of step 1
    expect(a.w[1]).toBeCloseTo(r.z0 + WALLRAIL_OFF, 12) // along the long (north) wall
    expect(a.y).toBeCloseTo(P.r + WALLRAIL_H, 12)
    expect(b.w[0]).toBeCloseTo(r.x1 - WALLRAIL_OFF, 12) // along the east wall
    expect(b.p[1]).toBeCloseTo(D.nosing[0][1], 12) // ends level with the landing's brass nosing
    expect(b.y).toBeCloseTo(P.F + WALLRAIL_H, 12)
  })

  it('stays 0.9 m above the line through the step fronts: between 0.9 m and 0.9 m + one rise above the step under it', () => {
    let over = 0
    pts.forEach((q) => {
      const under = P.treads.filter((t) => pip(t.poly, q.p[0], q.p[1]))
      under.forEach((t) => {
        expect(q.y - t.t).toBeGreaterThanOrEqual(WALLRAIL_H - 1e-9)
        expect(q.y - t.t).toBeLessThanOrEqual(WALLRAIL_H + P.r + 1e-9)
      })
      over += under.length ? 1 : 0
    })
    expect(over).toBeGreaterThan(pts.length * 0.9)
    // on the straight flight exactly on the pitch line: rise / going
    const straight = pts.filter((q) => q.p[0] < (P.a - 1) * P.g)
    expect(straight.length).toBeGreaterThan(5)
    straight.forEach((q) => expect(q.y).toBeCloseTo(WALLRAIL_H + P.r + (q.p[0] / P.g) * P.r, 10))
    for (let i = 1; i < pts.length; i++) expect(pts[i].y).toBeGreaterThanOrEqual(pts[i - 1].y - 1e-12) // only ever climbs
  })

  it('stays inside the wall faces, WALLRAIL_OFF clear of both walls', () => {
    pts.forEach((q) => {
      expect(q.w[1] - r.z0).toBeGreaterThanOrEqual(WALLRAIL_OFF - 1e-9)
      expect(r.x1 - q.w[0]).toBeGreaterThanOrEqual(WALLRAIL_OFF - 1e-9)
    })
  })

  it('bends smoothly round the inside corner: no gap over 10 cm, never more than 90°/12 between segments', () => {
    for (let i = 1; i < pts.length; i++) expect(Math.hypot(pts[i].w[0] - pts[i - 1].w[0], pts[i].w[1] - pts[i - 1].w[1])).toBeLessThanOrEqual(0.1 + 1e-9)
    for (let i = 2; i < pts.length; i++) {
      const a = Math.atan2(pts[i - 1].w[1] - pts[i - 2].w[1], pts[i - 1].w[0] - pts[i - 2].w[0])
      const b = Math.atan2(pts[i].w[1] - pts[i - 1].w[1], pts[i].w[0] - pts[i - 1].w[0])
      expect(Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))).toBeLessThanOrEqual(Math.PI / 24 + 1e-9)
    }
  })

  it('brackets at most 1 m apart, each fixed to a wall and reaching out to the rail', () => {
    const bw = rail.brackets.map((q) => ({ wall: W(q.wall), rail: W(q.rail), y: q.y }))
    expect(bw.length).toBeGreaterThanOrEqual(4)
    bw.forEach((q) => {
      const onNorth = Math.abs(q.wall[1] - r.z0) < 1e-9
      const onEast = Math.abs(q.wall[0] - r.x1) < 1e-9
      expect(onNorth || onEast).toBe(true)
      expect(Math.hypot(q.rail[0] - q.wall[0], q.rail[1] - q.wall[1])).toBeCloseTo(WALLRAIL_OFF, 9)
    })
    for (let i = 1; i < bw.length; i++) expect(Math.hypot(bw[i].rail[0] - bw[i - 1].rail[0], bw[i].rail[1] - bw[i - 1].rail[1])).toBeLessThanOrEqual(WALLRAIL_BRACKETS + 1e-9)
    // both ends turn back into the wall
    expect(rail.returns).toHaveLength(2)
  })

  it.each([3, 4, 5, 6, 7, 8].flatMap((k) => [0, 1, 2].map((b) => ({ k, b }))))('$k winders, $b after: foot to landing edge, always climbing', ({ k, b }) => {
    const Bk = { ...B, oldK: k, oldB: b }
    const O = oldStairs(geo, Bk)
    const Dk = oldStairsDetail(O.it, O.P)
    const q = Dk.rail.pts
    expect(q[0].y).toBeCloseTo(O.P.r + WALLRAIL_H, 12)
    expect(q[q.length - 1].y).toBeCloseTo(O.P.F + WALLRAIL_H, 12)
    expect(q[q.length - 1].p[1]).toBeCloseTo(Dk.nosing[0][1], 12)
    for (let i = 1; i < q.length; i++) expect(q[i].y).toBeGreaterThanOrEqual(q[i - 1].y - 1e-12)
    q.forEach((pt) =>
      O.P.treads.filter((t) => pip(t.poly, pt.p[0], pt.p[1])).forEach((t) => {
        expect(pt.y - t.t).toBeGreaterThanOrEqual(WALLRAIL_H - 1e-9)
        expect(pt.y - t.t).toBeLessThanOrEqual(WALLRAIL_H + O.P.r + 1e-9)
      }),
    )
  })

  it('walk mode does not collide with it: a walk hand-on-rail, 30 cm off both walls, goes from the foot up to the landing', () => {
    // the rail is only drawn: walk mode keeps its own surfaces, and nothing in them is the rail
    const base = examplePlan()
    const plan = { items: [], options: { ...base.options, below: B } }
    const world = walkWorld(geo, plan)
    const near = 0.3
    const path: Pt[] = [
      [os.x - 0.1, r.z0 + near],
      [r.x1 - near, r.z0 + near],
      [r.x1 - near, W(D.nosing[0])[1] + 0.1],
    ]
    const s0 = fpGround(world, path[0][0], path[0][1], -FF(B) - P.F)
    expect(s0).not.toBeNull()
    let pose: WalkPose = { x: path[0][0], z: path[0][1], feet: s0!.y, where: s0!.where }
    for (const q of path.slice(1)) {
      const k = Math.ceil(Math.hypot(q[0] - pose.x, q[1] - pose.z) / 0.03)
      const [x0, z0] = [pose.x, pose.z]
      for (let j = 1; j <= k; j++) {
        const next = fpTry(geo, plan, world, pose, x0 + ((q[0] - x0) * j) / k, z0 + ((q[1] - z0) * j) / k)
        expect(next).not.toBeNull()
        pose = next!
      }
    }
    expect(pose.feet).toBeCloseTo(-FF(B), 6) // up on the hallway floor past the landing edge
    // and, beside the rail, every point of it lies over somewhere you can stand
    pts.forEach((q) => expect(fpGround(world, q.w[0], q.w[1], q.y - FF(B) - P.F)).not.toBeNull())
  })
})
