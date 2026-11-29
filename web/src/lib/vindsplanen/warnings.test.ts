import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from './attic'
import { skyHolesOk } from './items'
import { examplePlan, type CurvedItem, type PlanV2, type StairsItem } from './plan'
import { isUpStair, overlapWidth, pip, stairHoles, type Pt } from './stairs'
import { curvedInfo, INFO_CODES, MIN_OVERLAP, planWarnings, realWarnings, skyInfo, stairInfo, wallInfo, type Warning, type WarningCode } from './warnings'
import { englishWarning, expectClose, FIXTURE_NAMES, goldPlan, type FixtureName } from './testkit'
import { walkWorld } from './walk'

// ---------- Deliberate divergences from the v41 goldens (v41 is the buggy oracle here)
//
// 1. Headroom on the new stairs is measured to the FINISHED ceiling (`ceilAt`:
//    the plasterboard, BOARD_DY = (rafter depth + 13 mm) / cos θ below the
//    panelling, in an insulated bay); v41 measured to the panelling. Where the
//    tightest tread sits in a boarded bay the value drops by exactly BOARD_DY
//    (0.31022 m on these roofs); the same tread stays the tightest, since every
//    tread of these stairs is in that one bay.
// 2. Headroom for someone on the old stairs under the new ones (`downHead`) is
//    the least gap from a new tread's underside (t − 0.045) to ANY old tread it
//    overlaps, over the old stairs as walk mode walks them (filling the
//    opening's width); v41 tested only each new tread's centroid against the
//    old stairs' true width. Hand values: new top t = k · F/12 (F 2.58, rise
//    0.215), old step top = −j · F2/14 (0.18429 m a riser) or the fixture's own.
const DY = (name: FixtureName) => goldPlan(name).geo.BOARD_DY
const V41_INFO: Partial<Record<FixtureName, Record<string, Record<string, (v41: number) => number>>>> = {
  // c1 tread 7 (1.505) over old step 13 (−0.18429): 1.505 − 0.045 + 0.18429 = 1.64429
  example: { c1: { downHead: () => 1.505 - 0.045 + 2.58 / 14 } },
  'owner-like': { c1: { downHead: () => 1.505 - 0.045 + 2.58 / 14 } },
  'curved-80': { c1: { downHead: () => 1.505 - 0.045 + 2.58 / 14 } },
  straight: {
    // st1 (x 3.65–4.85) lies in boarded bay 3; c6 is in bay 4: −BOARD_DY
    st1: { minHead: (v) => v - DY('straight') },
    c6: { head: (v) => v - DY('straight') },
    // c5 tread 8 (1.474) over old step 12 (−0.369): 1.474 − 0.045 + 0.369 = 1.798
    c5: { downHead: () => 1.474 - 0.045 + 0.36857 },
  },
  // sp3 sits in boarded bay 5: −BOARD_DY
  spiral: { sp3: { head: (v) => v - DY('spiral') } },
  // c1 tread 5 (0.921) over old step 13 (−0.360): 0.921 − 0.045 + 0.360 = 1.2364
  'attic-custom': { c1: { downHead: () => 0.92143 - 0.045 + 0.36 } },
}
const adjInfo = (name: FixtureName, id: string, k: string, v41: unknown): unknown => {
  const f = V41_INFO[name]?.[id]?.[k]
  return f ? f(Number(v41)) : v41
}

/** v41's rendered warnings for one item, with the warning of `code` replaced (or inserted at `at`). */
const w = (code: WarningCode, params: Record<string, number | string>) => englishWarning({ code, params })
type Fix = { replace?: [number, string]; insert?: [number, string]; append?: string[] }
// 3. Door swings (not in v41): 'door-swing-blocked' follows each item's own
//    warnings. With the default swings (doors into their rooms, the cupboard
//    into the hallway, partition doors east on the north jamb):
//    - owner-like / curved-80: the partition door at x 3.65 opens east into
//      the straight stairs st1's opening; attic-custom likewise w5 into st1
//      (doors.test.ts has hand-computed cases of the same check).
//    - straight: the north-wall doors below (2.8 and 4.25 from the east wall)
//      open north into rooms where the hatch flights st1 and st4 come down; the
//      west-end door at 0.5 opens west over st1's foot; w3's door (doorZ 1.2)
//      opens east onto the bed b2.
//    - spiral: every door/stair pair the swing check finds is already named by
//      'up-door-blocked' on the same stairs, so nothing is added there.
const swing = (count: number, walls: string) => w('door-swing-blocked', { count, walls })
const V41_WARN: Partial<Record<FixtureName, Record<string, Fix>>> = {
  // up-down-head now fires (164 cm) in the plans where v41's centroid test missed it; 183 → 164 in owner-like
  example: { c1: { insert: [1, w('up-down-head', { head: 164 })] } },
  'owner-like': { c1: { replace: [2, w('up-down-head', { head: 164 })] }, st1: { append: [swing(1, 'P')] } },
  'curved-80': { c1: { insert: [0, w('up-down-head', { head: 164 })] }, st1: { append: [swing(1, 'P')] } },
  straight: {
    st1: { insert: [1, w('stairs-low-head', { head: 177 })], append: [swing(2, 'N,W')] }, // 208 − 31 = 177 cm: now under 190
    st4: { append: [swing(2, 'N,N')] },
    b2: { append: [swing(1, 'P')] },
    c5: { insert: [2, w('up-down-head', { head: 180 })] },
    c6: { replace: [3, w('up-low-head', { head: 115 })] }, // 146 − 31
  },
  spiral: { sp3: { replace: [1, w('up-low-head', { head: 92 })] } }, // 123 − 31
  'attic-custom': { c1: { replace: [2, w('up-down-head', { head: 124 })] }, st1: { append: [swing(1, 'P')] } },
}
function expectedWarnings(name: FixtureName, gold: Record<string, string[]>): Record<string, string[]> {
  const out = { ...gold }
  for (const [id, f] of Object.entries(V41_WARN[name] ?? {})) {
    const ws = [...(out[id] ?? [])]
    if (f.replace) ws[f.replace[0]] = f.replace[1]
    if (f.insert) ws.splice(f.insert[0], 0, f.insert[1])
    if (f.append) ws.push(...f.append)
    out[id] = ws
  }
  return out
}

describe('planWarnings — parity with v41 rebuildAll', () => {
  it.each(FIXTURE_NAMES)('%s: same warnings, same numbers, same order (bar the listed divergences)', (name) => {
    const { gold, plan, geo } = goldPlan(name)
    const ours = planWarnings(geo, plan)
    const rendered = Object.fromEntries(Object.entries(ours).map(([id, ws]) => [id, ws.map(englishWarning)]))
    expect(rendered).toEqual(expectedWarnings(name, gold.warnings as Record<string, string[]>))
  })

  it('the fixtures exercise every warning code', () => {
    const seen = new Set<string>()
    for (const name of FIXTURE_NAMES) {
      const { plan, geo } = goldPlan(name)
      Object.values(planWarnings(geo, plan)).flat().forEach((w) => seen.add(w.code))
    }
    // unreachable within sanitize's ranges: rise = drop / round(drop / 0.18) stays ≤ ~19 cm for drop 1.8–3.5 m
    const unreached = ['stairs-steep-rise']
    const all = [
      'furn-roof-clash', 'furn-outside', 'wall-door-low', 'wall-on-rafter', 'sky-wider-than-bay', 'sky-reaches-ridge', 'sky-overlap',
      'stairs-outside', 'stairs-steep-rise', 'stairs-too-steep', 'stairs-shallow', 'stairs-low-head', 'up-walkway-narrow', 'up-outside-hall',
      'up-over-well', 'up-low-head', 'up-down-head', 'up-knee-wall', 'up-hole-clash', 'spiral-landing-head', 'spiral-shallow', 'up-steep-rise',
      'up-door-blocked', 'door-swing-blocked', 'storage-hole-overlap', 'storage-low-front', 'closet-hole-overlap', 'closet-door-low', 'closet-shallow',
    ]
    const missing = all.filter((c) => !seen.has(c))
    expect(missing).toEqual(unreached)
  })
})

describe('the numbers behind the warnings', () => {
  it.each(FIXTURE_NAMES)('%s: curved/spiral headroom, down-headroom and walk-past width', (name) => {
    const { gold, plan, geo } = goldPlan(name)
    const clash = stairHoles(geo, plan, geo.KZ).clash
    for (const it of plan.items.filter(isUpStair)) {
      const c = curvedInfo(geo, plan, it, clash)
      const g = gold.info[it.id]
      const exp = { head: adjInfo(name, it.id, 'head', g.head), downHead: adjInfo(name, it.id, 'downHead', g.downHead), minFree: g.minFree }
      expectClose({ head: c.head, downHead: c.downHead, minFree: c.minFree }, exp, 1e-3, it.id)
    }
  })

  it.each(FIXTURE_NAMES)('%s: straight-stair rise, going, Blondel and headroom', (name) => {
    const { gold, plan, geo } = goldPlan(name)
    for (const it of plan.items) {
      if (it.type !== 'stairs') continue
      const s = stairInfo(geo, it, plan.options.board)
      const g = gold.info[it.id]
      expectClose({ n: s.n, rise: s.rise, going: s.going, blondel: s.blondel, minHead: s.minHead }, { n: g.n, rise: g.rise, going: g.going, blondel: g.blondel, minHead: adjInfo(name, it.id, 'minHead', g.minHead) })
    }
  })

  it.each(FIXTURE_NAMES)('%s: roof window positions on the slope', (name) => {
    const { gold, plan, geo } = goldPlan(name)
    const ok = skyHolesOk(geo, plan.items)
    for (const it of plan.items) {
      if (it.type !== 'skylight') continue
      const s = skyInfo(geo, it, ok)
      const g = gold.info[it.id]
      expectClose({ sBot: s.sBot, sTop: s.sTop, topY: s.topY, bay: s.bay }, { sBot: g.sBot, sTop: g.sTop, topY: g.topY, bay: g.bay })
    }
  })
})

describe('warning shape', () => {
  it('params are numbers in whole cm (or v41-rounded) and strings only for door walls', () => {
    const { plan, geo } = goldPlan('straight')
    const ws = Object.values(planWarnings(geo, plan)).flat()
    const door = ws.find((w) => w.code === 'up-door-blocked') as Warning
    expect(door.params).toEqual({ count: 2, walls: 'S,S' })
    const low = ws.find((w) => w.code === 'wall-door-low') as Warning
    expect(low.params).toEqual({ h: 90 })
    const steep = ws.find((w) => w.code === 'stairs-too-steep') as Warning
    expect(Number.isInteger(steep.params.blondel)).toBe(true)
  })

  it('the rafter-line note is information, not a warning (v41 realWarn)', () => {
    expect(INFO_CODES.has('wall-on-rafter')).toBe(true)
    expect(realWarnings([{ code: 'wall-on-rafter', params: {} }, { code: 'furn-outside', params: {} }])).toEqual([{ code: 'furn-outside', params: {} }])
  })

  it('a door near the knee wall is clamped and reported at its real height', () => {
    const { plan, geo } = goldPlan('straight')
    const w = plan.items.find((i) => i.id === 'w3')
    if (w?.type !== 'wall') throw new Error('fixture')
    const info = wallInfo(geo, w)
    expect(info.zc).toBeCloseTo(geo.KZ - 0.45, 12)
    expect(info.dh).toBeLessThan(1.9)
  })
})

describe('headroom to the finished ceiling (insulated bays)', () => {
  const geo = deriveGeometry(ATTIC_DEF)
  // default roof: BOARD_DY = (0.19 + 0.013) / cos θ = 0.31022 m
  const plan = (board: number[], items: PlanV2['items'] = []): PlanV2 => {
    const p = examplePlan()
    return { ...p, items, options: { ...p.options, board } }
  }
  // a straight flight along x in bay 3 (x 3.64–4.86): run 1.0 → x 3.75–4.75, all corners in bay 3
  const st: StairsItem = { id: 'st', type: 'stairs', x: 4.25, z: 0.3, rot: 0, w: 0.8, run: 1.0, drop: 2.58 }

  it('a straight stair under an insulated bay loses exactly BOARD_DY', () => {
    expect(geo.BOARD_DY).toBeCloseTo(0.203 / geo.COS, 12)
    const open = stairInfo(geo, st, []).minHead
    // worst: the top tread (k = 0) at its south edge z = 0.7: roofY = (HALF − 0.7) · SLOPE
    expect(open).toBeCloseTo((geo.HALF - 0.7) * geo.SLOPE, 12)
    expect(stairInfo(geo, st, [3]).minHead).toBeCloseTo(open - geo.BOARD_DY, 12)
    expect(stairInfo(geo, st, [2, 4]).minHead).toBe(open) // neighbouring bays: unchanged
  })

  it('a flight across a boarded and an open bay uses each corner’s own ceiling', () => {
    // bay 3 = [3.64, 4.86), bay 4 = [4.86, 6.08) (rafter centre lines). 14 risers
    // (2.58 / 0.18 → 14), rise 2.58/14 = 0.18429, going 1/14 = 0.0714. Every
    // tread's south edge is at z = 0.7, roofY there = (HALF − 0.7)·SLOPE =: top;
    // tread k's headroom is ceiling + k·rise, so the top tread (k = 0) is tightest.
    const top = (geo.HALF - 0.7) * geo.SLOPE
    // x 4.4: x 3.9–4.9, the top tread x 4.829–4.9 straddles 4.86
    const a = { ...st, x: 4.4 }
    expect(stairInfo(geo, a, []).minHead).toBeCloseTo(top, 12)
    // either bay boarded: the top tread has a corner under plasterboard → top − BOARD_DY
    expect(stairInfo(geo, a, [3]).minHead).toBeCloseTo(top - geo.BOARD_DY, 12)
    expect(stairInfo(geo, a, [4]).minHead).toBeCloseTo(top - geo.BOARD_DY, 12)
    // x 4.9: x 4.4–5.4; treads k ≤ 6 (x0 = 5.4 − (k+1)/14 ≥ 4.9) are wholly in bay 4,
    // k ≥ 7 reach into bay 3. Boarding bay 3 only: min(top, top − 0.31022 + 7 × 0.18429)
    // = min(top, top + 0.979) = top, unchanged; boarding bay 4: top − BOARD_DY
    const b = { ...st, x: 4.9 }
    expect(stairInfo(geo, b, [3]).minHead).toBeCloseTo(top, 12)
    expect(stairInfo(geo, b, [4]).minHead).toBeCloseTo(top - geo.BOARD_DY, 12)
    // the warning follows (190 cm comfort line)
    expect(top - geo.BOARD_DY).toBeLessThan(1.9)
    expect(stairInfo(geo, b, [4]).warn.map((x) => x.code)).toContain('stairs-low-head')
  })

  it('curved stairs: head drops by BOARD_DY when the tightest tread’s bay is boarded', () => {
    const p0 = examplePlan()
    const c1 = p0.items.find((i) => i.id === 'c1')
    if (!c1 || !isUpStair(c1)) throw new Error('fixture')
    const items = [c1]
    const open = curvedInfo(geo, plan([], items), c1, new Set()).head
    expect(open).toBeCloseTo(1.965483, 6) // the v41 value, nothing boarded
    // every bay boarded: every tread's ceiling is BOARD_DY lower, so the same tread is tightest
    const all = geo.BAYS.map((_, i) => i)
    expect(curvedInfo(geo, plan(all, items), c1, new Set()).head).toBeCloseTo(open - geo.BOARD_DY, 9)
    // some of its bays boarded: in between, each tread under its own bay's ceiling
    const some = curvedInfo(geo, plan([4, 5], items), c1, new Set()).head
    expect(some).toBeLessThan(open)
    expect(some).toBeGreaterThan(open - geo.BOARD_DY)
    // boarding a far bay changes nothing
    expect(curvedInfo(geo, plan([0], items), c1, new Set()).head).toBe(open)
  })
})

describe('downHead: the old stairs under the new ones, full width', () => {
  /** Walk mode's view: 1 cm samples over every 'old' surface, the lowest 'new' tread underside overhead. */
  const sampled = (geo: ReturnType<typeof goldPlan>['geo'], plan: PlanV2, it: CurvedItem | Extract<PlanV2['items'][number], { type: 'spiral' }>) => {
    const world = walkWorld(geo, { ...plan, items: [it] })
    const news = world.surf.filter((s) => s.where === 'new')
    let best = Infinity
    for (const o of world.surf.filter((s) => s.where === 'old')) {
      const poly = o.poly as Pt[]
      const xs = poly.map((q) => q[0])
      const zs = poly.map((q) => q[1])
      for (let x = Math.min(...xs) + 0.005; x < Math.max(...xs); x += 0.01)
        for (let z = Math.min(...zs) + 0.005; z < Math.max(...zs); z += 0.01) {
          if (!pip(poly, x, z)) continue
          for (const n of news) if (pip(n.poly as Pt[], x, z)) best = Math.min(best, n.y - 0.045 - o.y)
        }
    }
    return best
  }

  it.each(FIXTURE_NAMES)('%s: agrees with walk mode’s surfaces to within 1 cm', (name) => {
    const { plan, geo } = goldPlan(name)
    for (const it of plan.items.filter(isUpStair)) {
      const c = curvedInfo(geo, plan, it, new Set())
      const s = sampled(geo, plan, it)
      if (!Number.isFinite(s)) expect(c.downHead, it.id).toBe(Infinity)
      else expect(Math.abs(c.downHead - s), it.id).toBeLessThan(0.01)
    }
  })

  it('a stair whose walking line clears the old stairs but whose side does not is caught', () => {
    // the example plan (fictional): v41 tested each new tread's centroid against
    // the old stairs' true width (0.95 m) and found 2.1664 m (no warning); over
    // the full walked width, new tread 7 (1.505) is over old step 13 (−0.18429)
    // at its side: 1.505 − 0.045 + 0.18429 = 1.64429 m
    const { plan, geo } = goldPlan('example')
    const c1 = plan.items.find((i) => i.id === 'c1')
    if (!c1 || !isUpStair(c1)) throw new Error('fixture')
    const c = curvedInfo(geo, plan, c1, new Set())
    expect(c.downHead).toBeCloseTo(1.505 - 0.045 + 2.58 / 14, 9)
    expect(c.warn.find((x) => x.code === 'up-down-head')?.params).toEqual({ head: 164 })
  })

  it('moved clear of the old stairs: no overlap, no warning', () => {
    const { plan, geo } = goldPlan('example')
    const c1 = plan.items.find((i) => i.id === 'c1')
    if (!c1 || c1.type !== 'curved') throw new Error('fixture')
    const moved = { ...c1, x: 3.0 }
    const c = curvedInfo(geo, { ...plan, items: [moved] }, moved, new Set())
    expect(c.downHead).toBe(Infinity)
    expect(c.warn.some((x) => x.code === 'up-down-head')).toBe(false)
  })
})

describe('overlapWidth', () => {
  const sq = (x0: number, z0: number, x1: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]
  it('a 1 × 0.2 overlap scores 2·0.2/2.4 = 0.1667 (≈ the short side for long strips)', () => {
    expect(overlapWidth(sq(0, 0, 2, 1), sq(1, 0.8, 2, 2))).toBeCloseTo((2 * 0.2) / 2.4, 12)
  })
  it('edge or corner contact and disjoint polygons score 0; a 1 mm sliver is under MIN_OVERLAP', () => {
    expect(overlapWidth(sq(0, 0, 1, 1), sq(1, 0, 2, 1))).toBe(0)
    expect(overlapWidth(sq(0, 0, 1, 1), sq(1, 1, 2, 2))).toBe(0)
    expect(overlapWidth(sq(0, 0, 1, 1), sq(3, 3, 4, 4))).toBe(0)
    expect(overlapWidth(sq(0, 0, 1, 1), sq(0.999, 0, 2, 1))).toBeLessThan(MIN_OVERLAP)
  })
  it('containment and either winding', () => {
    const inner = sq(0.25, 0.25, 0.75, 0.75)
    expect(overlapWidth(sq(0, 0, 1, 1), inner)).toBeCloseTo(0.25, 12) // 2 × 0.25 m² / 2 m
    expect(overlapWidth([...inner].reverse(), sq(0, 0, 1, 1))).toBeCloseTo(0.25, 12)
  })
})
