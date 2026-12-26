import { describe, expect, it } from 'vitest'
import { INFO_CODES, planWarnings, type WarningCode } from '../../lib/husplanen/warnings'
import { deriveGeometry } from '../../lib/husplanen/attic'
import { importV1 } from '../../lib/husplanen/legacy'
import ownerLike from '../../lib/husplanen/__fixtures__/owner-like.json'
import { WARNING_CODES, warningText } from './warningText'
import { mt } from './textMessages'

const T = mt.en

// Every code the core can emit (the WarningCode union, spelled out so a new
// code without wording fails here as well as at the type level).
const ALL: WarningCode[] = [
  'furn-roof-clash', 'furn-outside', 'wall-door-low', 'wall-on-rafter', 'sky-wider-than-bay', 'sky-reaches-ridge',
  'sky-overlap', 'stairs-outside', 'stairs-steep-rise', 'stairs-too-steep', 'stairs-shallow', 'stairs-low-head',
  'up-walkway-narrow', 'up-outside-hall', 'up-over-well', 'up-low-head', 'up-down-head', 'up-knee-wall',
  'up-hole-clash', 'spiral-landing-head', 'spiral-shallow', 'up-steep-rise', 'up-door-blocked', 'door-swing-blocked',
  'storage-hole-overlap', 'storage-low-front', 'closet-hole-overlap', 'closet-door-low', 'closet-shallow',
]
const PARAMS = { h: 187, w: 114, clear: 101.5, rise: 21.5, blondel: 68, head: 176, free: 75, reach: 13, need: 15, step: 4, going: 18, count: 2, walls: 'W,N', depth: 30 }

describe('warningText', () => {
  it('has Swedish wording for all 29 codes', () => {
    expect(ALL).toHaveLength(29)
    expect([...WARNING_CODES].sort()).toEqual([...ALL].sort())
    for (const code of ALL) {
      const t = warningText({ code, params: PARAMS }, T)
      expect(t.length).toBeGreaterThan(10)
      expect(t).not.toMatch(/undefined|NaN|\{|\}/)
    }
  })

  it('formats numbers the Swedish way, in cm', () => {
    expect(warningText({ code: 'sky-wider-than-bay', params: { w: 114, clear: 101.5 } }, T)).toBe(
      '114 cm is wider than the 101,5 cm gap between rafters. A rafter would have to be cut and trimmed.',
    )
    expect(warningText({ code: 'up-walkway-narrow', params: { free: 75 } }, T)).toContain('Leaves only 75 cm to walk past')
    expect(warningText({ code: 'up-over-well', params: { reach: 13, need: 15 } }, T)).toContain('13 cm over')
    // v41 said "Room → Floor below" (testkit.ts keeps its words); the hallway floor is set under Measure now
    expect(warningText({ code: 'up-over-well', params: { reach: 13, need: 15 } }, T)).toBe(
      'The first step reaches 13 cm over the existing stairwell. Start on solid floor: move the stairs west, or extend the hallway floor 15 cm over the stairwell (Measure → Floor below).',
    )
  })

  it('names the doors a stair stands in front of', () => {
    expect(warningText({ code: 'up-door-blocked', params: { count: 1, walls: 'N' } }, T)).toContain('a door')
    expect(warningText({ code: 'up-door-blocked', params: { count: 2, walls: 'W,S' } }, T)).toContain('2 doors')
    expect(warningText({ code: 'up-door-blocked', params: { count: 2, walls: 'W,S' } }, T)).toContain('west end, south wall')
  })

  it('names the doors whose swing hits an item', () => {
    expect(warningText({ code: 'door-swing-blocked', params: { count: 1, walls: 'P' } }, T)).toBe(
      'A door hits this as it opens (partition wall). Move it, or change which way the door opens or which side it is hinged on.',
    )
    expect(warningText({ code: 'door-swing-blocked', params: { count: 2, walls: 'N,W' } }, T)).toContain('2 doors hit this as they open (north wall below, west end below)')
  })

  it('words every warning the owner-like fixture produces', () => {
    const r = importV1(ownerLike.input)
    if (!r.ok) throw new Error('fixture must import')
    const all = Object.values(planWarnings(deriveGeometry(r.plan.options.attic), r.plan)).flat()
    expect(all.length).toBeGreaterThan(0)
    for (const w of all) expect(warningText(w, T)).not.toBe(w.code)
    expect(all.some((w) => INFO_CODES.has(w.code))).toBe(true)
  })
})
