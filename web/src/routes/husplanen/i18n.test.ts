// Plan 156: both languages for each parameterised text helper, on one
// representative case each. English must stay byte-identical to what shipped
// (the per-helper tests assert it in depth); Swedish is checked for the
// building vocabulary and the sentence shape.
import { describe, expect, it } from 'vitest'
import { ATTIC_DEF, deriveGeometry } from '../../lib/husplanen/attic'
import { examplePlan } from '../../lib/husplanen/plan'
import { planDrawing } from '../../lib/husplanen/drawing'
import { SITE_DEF } from '../../lib/husplanen/plan'
import { md } from './drawingMessages'
import { fixEffect } from './fixText'
import { describeItem, infoLines, typeLabel } from './itemText'
import { doorLabel, groups, stepText } from './measureText'
import { m } from './messages'
import { photoStatus } from './photoMode'
import { parsePlanText } from './importPlan'
import { rulesSummary, ruleText } from './rulesText'
import { compassLabel, sunReadout } from './sunText'
import { mt, type TextMessages } from './textMessages'
import { headText, whereText } from './walkText'
import { focusCaption, warningText } from './warningText'
import { makeLabels } from './scene/labels'
import { measureSteps } from '../../lib/husplanen/measure'

const geo = deriveGeometry(ATTIC_DEF)
const plan = examplePlan()

describe('Husplanen text helpers, sv and en', () => {
  it('warningText and focusCaption', () => {
    const w = { code: 'sky-wider-than-bay', params: { w: 114, clear: 101.5 } } as const
    expect(warningText(w, mt.en)).toBe('114 cm is wider than the 101,5 cm gap between rafters. A rafter would have to be cut and trimmed.')
    expect(warningText(w, mt.sv)).toBe('114 cm är bredare än de 101,5 cm som finns mellan sparrarna. En sparre måste kapas och förstärkas.')
    expect(warningText({ code: 'up-door-blocked', params: { count: 2, walls: 'W,S' } }, mt.sv)).toContain('2 dörrar')
    expect(focusCaption('up-knee-wall', mt.en)).toBe('Opening behind the knee wall')
    expect(focusCaption('up-knee-wall', mt.sv)).toBe('Öppning bakom knävästen')
    expect(focusCaption('stair-free-height', mt.sv)).toBe('Fri höjd i trappan')
  })

  it('fixEffect', () => {
    const fix = { effect: { metric: 'head', before: 163, after: 209 }, clears: [], target: { code: 'stairs-low-head', rule: null } } as never
    expect(fixEffect(fix, mt.en)).toBe('Headroom 163 → 209 cm')
    expect(fixEffect(fix, mt.sv)).toBe('Fri höjd 163 → 209 cm')
  })

  it('item labels and info lines', () => {
    expect(typeLabel('skylight', mt.en)).toBe('Roof window')
    expect(typeLabel('skylight', mt.sv)).toBe('Takfönster')
    const sky = plan.items.find((i) => i.type === 'skylight')!
    expect(describeItem(geo, plan, sky, mt.en)).toMatch(/slope · bay \d/)
    expect(describeItem(geo, plan, sky, mt.sv)).toMatch(/takfallet · fack \d/)
    expect(infoLines(geo, plan, sky, new Set(), mt.sv)[0]).toMatch(/^Avstånd mellan sparrarna här: /)
  })

  it('measure steps', () => {
    const steps = measureSteps(geo, plan)
    const a1 = steps.find((s) => s.code === 'A1')!
    expect(stepText(a1, 'S', mt.en).title).toBe('Attic length')
    expect(stepText(a1, 'S', mt.sv).title).toBe('Vindens längd')
    expect(stepText(a1, 'S', mt.sv).how).toContain('Mät vinden som den är i dag')
    const b5 = steps.find((s) => s.code === 'B5')!
    expect(stepText(b5, 'S', mt.en).how).toContain('from the south wall')
    expect(stepText(b5, 'S', mt.sv).how).toContain('från södra väggen')
    const d = steps.find((s) => s.code[0] === 'D')
    if (d) expect(stepText(d, 'S', mt.sv).fields).toHaveLength(2)
    expect(groups(mt.sv).map((g) => g.title)).toEqual(['A · Vinden', 'B · Våningen under', 'W · Fönster', 'D · Dörrar på våningen under'])
  })

  it('a door is called by its name, else by its number and wall', () => {
    const door = (wall: 'N' | 'S' | 'W', kind: 'door' | 'panel' = 'door', name?: string) => ({ wall, kind, name })
    expect(doorLabel(door('N'), 2, mt.sv)).toBe('Dörr 3, norra väggen')
    expect(doorLabel(door('N'), 2, mt.en)).toBe('Door 3, north wall')
    expect(doorLabel(door('S'), 0, mt.sv)).toBe('Dörr 1, södra väggen')
    expect(doorLabel(door('S'), 0, mt.en)).toBe('Door 1, south wall')
    expect(doorLabel(door('W', 'panel'), 5, mt.sv)).toBe('Skåp 6, västra änden')
    expect(doorLabel(door('W', 'panel'), 5, mt.en)).toBe('Cupboard 6, west end')
    expect(doorLabel(door('N', 'door', 'Badrum'), 2, mt.sv)).toBe('Badrum')
    expect(doorLabel(door('W', 'panel', 'Städskåp'), 5, mt.en)).toBe('Städskåp')
  })

  it('the door steps carry the names too, and still say what to measure from', () => {
    const doors = plan.options.below.doors.map((d, i) => (i === 2 ? { ...d, name: 'Badrum' } : d))
    const steps = measureSteps(geo, { ...plan, options: { ...plan.options, below: { ...plan.options.below, doors } } })
    const of = (code: string, t: TextMessages) => stepText(steps.find((s) => s.code === code)!, 'S', t)
    expect([of('D3', mt.sv).title, of('D3', mt.en).title]).toEqual(['Badrum', 'Badrum'])
    expect([of('D4', mt.sv).title, of('D4', mt.en).title]).toEqual(['Dörr 4, norra väggen', 'Door 4, north wall'])
    expect([of('D6', mt.sv).title, of('D6', mt.en).title]).toEqual(['Skåp 6, västra änden', 'Cupboard 6, west end'])
    expect(of('D3', mt.sv).fields).toEqual(['Från östra väggen till kanten', 'Öppningens bredd'])
    expect(of('D3', mt.sv).how).toBe('Mät längs golvet från östra väggen till närmaste kant på dörröppningen (innanför karmen), sedan öppningens bredd.')
  })

  it('directions name the places that exist now (plan 212)', () => {
    const over = { code: 'up-over-well', params: { reach: 13, need: 15 } } as const
    expect(warningText(over, mt.sv)).toContain('(Mät → Våningen under)')
    expect(warningText(over, mt.en)).toContain('(Measure → Floor below)')
    const w2 = measureSteps(geo, plan).find((s) => s.code === 'W2')!
    expect(stepText(w2, 'S', mt.sv).how).toMatch(/Finns det inget fönster där: hoppa över steget och stäng av det under Mät → Fönster\.$/)
    expect(stepText(w2, 'S', mt.en).how).toMatch(/If there is no window there, skip this and turn it off under Measure → Windows\.$/)
    // every text, in both languages, the ones with numbers included
    const texts = (v: unknown): string[] => {
      if (typeof v === 'string') return [v]
      if (typeof v === 'function') {
        const p = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? 1 : undefined) })
        for (const args of [[p, String, p], [1, 1, 1, 1], ['x', 'x', 'x', 'x']]) {
          try {
            const out: unknown = (v as (...a: unknown[]) => unknown)(...args)
            if (typeof out === 'string') return [out]
          } catch { /* not these arguments */ }
        }
        return []
      }
      return v && typeof v === 'object' ? Object.values(v).flatMap(texts) : []
    }
    const all = [m.sv, m.en, mt.sv, mt.en].flatMap(texts)
    expect(all.length).toBeGreaterThan(1000)
    const old = /\b(Room|Rum) →|East gable window\.|Fönster i östra gaveln\.|\bartifact\b|artefakt|\b(Room|Measure|Material|Save|Plan) tab\b|fliken/
    expect(all.filter((s) => old.test(s))).toEqual([])
  })

  it('rules', () => {
    const r = { id: 'stair-free-height', ref: 'x', status: 'fail', have: 1.965, need: 2, params: { limit: 'roof' } } as never
    expect(ruleText(r, mt.en)).toBe('Free height 196 cm under the ceiling — at least 200 cm needed.')
    expect(ruleText(r, mt.sv)).toBe('Fri höjd 196 cm under taket — minst 200 cm behövs.')
    const rows = [{ status: 'fail' }, { status: 'unknown' }] as never
    expect(rulesSummary(rows, mt.en)).toBe('1 not OK · 1 can’t tell')
    expect(rulesSummary(rows, mt.sv)).toBe('1 ej OK · 1 går inte att avgöra')
    expect(rulesSummary([], mt.sv)).toBe('Alla kontroller OK')
  })

  it('sun and compass', () => {
    expect(compassLabel(225, mt.en)).toBe('SW')
    expect(compassLabel(225, mt.sv)).toBe('SV')
    expect(sunReadout(2026, '06-21', 780, SITE_DEF, mt.en).label).toMatch(/^21 Jun 13:00 · sun \d+° high$/)
    expect(sunReadout(2026, '06-21', 780, SITE_DEF, mt.sv).label).toMatch(/^21 jun 13:00 · solen \d+° hög$/)
    expect(sunReadout(2026, '12-21', 1320, SITE_DEF, mt.sv).label).toBe('21 dec 22:00 · Solen är nere')
    expect(sunReadout(2026, '12-21', 720, SITE_DEF, mt.sv).daylight).toMatch(/^Soluppgång \d\d:\d\d · Solnedgång \d\d:\d\d$/)
  })

  it('walk HUD', () => {
    expect(headText(1.62, 'old', false, mt.sv)).toBe('Fri höjd 162 cm · se upp med huvudet, du måste böja dig (den gamla trappans stegdjup är en gissning: mät B9)')
    expect(whereText('attic', mt.en)).toBe('In the attic')
    expect(whereText('attic', mt.sv)).toBe('På vinden')
  })

  it('photo status and import messages', () => {
    expect(photoStatus('rendering', 120.5, 400, m.en.photoMode)).toEqual({ label: 'Rendering…', count: '120 / 400 samples' })
    expect(photoStatus('rendering', 120.5, 400, m.sv.photoMode)).toEqual({ label: 'Renderar…', count: '120 / 400 samplingar' })
    const empty = (t: typeof m.sv.save) => parsePlanText('  ', t)
    expect(empty(m.en.save)).toEqual({ ok: false, message: 'Paste a copied plan first.' })
    expect(empty(m.sv.save)).toEqual({ ok: false, message: 'Klistra först in en kopierad plan.' })
  })

  it('drawing text and 3D labels', () => {
    const en = planDrawing(geo, plan, md.en)
    const sv = planDrawing(geo, plan, md.sv)
    const labels = (d: typeof en) => d.prims.filter((p) => p.k === 'label').map((p) => (p as { text: string }).text)
    expect(labels(en)).toContain('Ridge')
    expect(labels(sv)).toContain('Nock')
    expect(labels(sv)).toContain('Ståhöjd 190 cm')
    expect(sv.schedule.length).toBe(en.schedule.length)
    expect(makeLabels(md.en.scene).focus('head', 190)).toBe('headroom 190 cm')
    expect(makeLabels(md.sv.scene).focus('head', 190)).toBe('fri höjd 190 cm')
    expect(makeLabels(md.sv.scene).a1(850)).toBe('A1 · 850 cm lång')
  })

  it('Swedish has no English left in the key chrome', () => {
    expect(m.sv.tabs).toEqual({ aria: 'Avsnitt', plan: 'Plan', material: 'Material', room: 'Rum', measure: 'Mät', save: 'Spara' })
    expect(m.en.page.title).toBe('House plan')
  })
})
