import { describe, expect, it } from 'vitest'
import { indexOfSame, issuesOf, nextIndexAfter } from './issues'
import { FIXTURE_NAMES, goldPlan } from './testkit'
import { planWarnings, realWarnings, type Warning, type WarningCode } from './warnings'

const w = (code: WarningCode, params: Warning['params'] = {}): Warning => ({ code, params })
const items = (...ids: string[]) => ids.map((id) => ({ id }))

describe('issuesOf', () => {
  it('goes item by item in list order, then warning by warning', () => {
    const list = issuesOf(items('stairs', 'desk', 'bed'), {
      bed: [w('furn-outside')],
      stairs: [w('up-low-head', { head: 172 }), w('up-knee-wall')],
      desk: [],
    })
    expect(list.map((x) => [x.itemId, x.code])).toEqual([['stairs', 'up-low-head'], ['stairs', 'up-knee-wall'], ['bed', 'furn-outside']])
    expect(list[0].warning).toEqual({ code: 'up-low-head', params: { head: 172 } })
  })

  it('leaves out what is only information, but numbers the warnings as the item has them', () => {
    const warnings = { wall: [w('wall-on-rafter'), w('wall-door-low', { h: 187 })] }
    expect(issuesOf(items('wall'), warnings)).toEqual([{ itemId: 'wall', code: 'wall-door-low', warningIndex: 1, warning: warnings.wall[1] }])
    expect(issuesOf(items('wall'), { wall: [w('wall-on-rafter')] })).toEqual([])
  })

  it('an item without an entry, and an entry without an item, are not problems', () => {
    expect(issuesOf(items('a'), {})).toEqual([])
    expect(issuesOf([], { ghost: [w('furn-outside')] })).toEqual([])
  })

  it.each(FIXTURE_NAMES)('%s: as many problems as the badges add up to', (name) => {
    const { plan, geo } = goldPlan(name)
    const warnings = planWarnings(geo, plan)
    const badges = plan.items.reduce((n, it) => n + realWarnings(warnings[it.id] ?? []).length, 0)
    const list = issuesOf(plan.items, warnings)
    expect(list).toHaveLength(badges)
    for (const x of list) expect(warnings[x.itemId][x.warningIndex]).toBe(x.warning)
  })
})

describe('nextIndexAfter', () => {
  const list = (...codes: [string, WarningCode][]) =>
    issuesOf(items(...new Set(codes.map(([id]) => id))), codes.reduce<Record<string, Warning[]>>((out, [id, code]) => ({ ...out, [id]: [...(out[id] ?? []), w(code)] }), {}))
  const old = list(['stairs', 'up-low-head'], ['stairs', 'up-knee-wall'], ['desk', 'furn-roof-clash'], ['bed', 'furn-outside'])

  it('stays on the problem while it is there, wherever it has moved to', () => {
    expect(nextIndexAfter(old, old, 2)).toBe(2)
    expect(nextIndexAfter(old, list(['stairs', 'up-knee-wall'], ['desk', 'furn-roof-clash']), 2)).toBe(1)
  })

  it('still the same problem when only its numbers changed', () => {
    const before = issuesOf(items('stairs'), { stairs: [w('up-knee-wall'), w('up-low-head', { head: 163 })] })
    const after = issuesOf(items('stairs'), { stairs: [w('up-low-head', { head: 176 })] })
    expect(nextIndexAfter(before, after, 1)).toBe(0)
  })

  it('solved: the next one that is left takes its place', () => {
    expect(nextIndexAfter(old, list(['stairs', 'up-low-head'], ['stairs', 'up-knee-wall'], ['bed', 'furn-outside']), 2)).toBe(2)
    // one change solved two: the first after them
    expect(nextIndexAfter(old, list(['stairs', 'up-low-head'], ['bed', 'furn-outside']), 1)).toBe(1)
  })

  it('solved the last one: back to the one before it', () => {
    expect(nextIndexAfter(old, list(['stairs', 'up-low-head'], ['stairs', 'up-knee-wall'], ['desk', 'furn-roof-clash']), 3)).toBe(2)
  })

  it('nothing left: no index', () => {
    expect(nextIndexAfter(old, [], 1)).toBe(-1)
    expect(nextIndexAfter([], [], 0)).toBe(-1)
  })

  it('a list with none of the old problems, or an odd position, still gives a real index', () => {
    const fresh = list(['sofa', 'furn-outside'], ['rug', 'furn-outside'])
    expect(nextIndexAfter(old, fresh, 3)).toBe(1)
    expect(nextIndexAfter(old, fresh, -1)).toBe(0)
    expect(nextIndexAfter([], fresh, 0)).toBe(0)
    expect(nextIndexAfter(old, fresh, Number.NaN)).toBe(0)
  })

  it('the same warning twice on one item is two problems', () => {
    const twice = issuesOf(items('sky'), { sky: [w('sky-overlap'), w('sky-overlap')] })
    expect(nextIndexAfter(twice, twice, 1)).toBe(1)
  })
})

describe('indexOfSame', () => {
  const [low, knee, out] = [w('up-low-head', { head: 172 }), w('up-knee-wall'), w('furn-outside')]
  const old = issuesOf(items('stairs', 'bed'), { stairs: [low, knee], bed: [out] })

  it('follows a problem to its new place, whatever its numbers say now', () => {
    expect(indexOfSame(old, old, 1)).toBe(1)
    expect(indexOfSame(old, issuesOf(items('stairs', 'bed'), { stairs: [knee], bed: [out] }), 2)).toBe(1)
    expect(indexOfSame(old, issuesOf(items('stairs'), { stairs: [w('up-low-head', { head: 180 })] }), 0)).toBe(0)
  })

  it('−1 once it is solved, when its item is gone, and for a place that never was', () => {
    expect(indexOfSame(old, issuesOf(items('stairs', 'bed'), { stairs: [low], bed: [out] }), 1)).toBe(-1)
    expect(indexOfSame(old, issuesOf(items('stairs'), { stairs: [low, knee] }), 2)).toBe(-1)
    expect(indexOfSame(old, [], 0)).toBe(-1)
    expect(indexOfSame(old, old, 7)).toBe(-1)
    expect(indexOfSame([], old, 0)).toBe(-1)
  })
})
