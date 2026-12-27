// The per-device viewing choices moved to a new key with plan 212, where the
// coloured headroom areas start switched off. What a device had chosen before
// is kept, except those areas.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultViewPrefs } from '../../lib/husplanen/plan'
import { loadViewPrefs, saveViewPrefs, todayMonthDay, VIEW_KEY, VIEW_KEY_V1 } from './viewPrefs'

const mem = new Map<string, string>()

beforeEach(() => {
  mem.clear()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  })
})
afterEach(() => vi.unstubAllGlobals())

const v1 = { zones: true, rafters: false, cutaway: false, sun: 'evening', quality: 'fast', dims: true, sunMode: 'real', sunDate: '12-21', sunMinutes: 600, belowLamp: 0.2, doorSwings: true, locked: true }

describe('view preferences', () => {
  it('the keys', () => {
    expect([VIEW_KEY, VIEW_KEY_V1]).toEqual(['vp-view-v2', 'vp-view-v1'])
  })

  it('a new device starts with the headroom colours off', () => {
    expect(loadViewPrefs()).toEqual(defaultViewPrefs(false, todayMonthDay()))
    expect(loadViewPrefs().zones).toBe(false)
  })

  it('takes over the earlier choices, all but the headroom colours, and leaves the old entry alone', () => {
    mem.set(VIEW_KEY_V1, JSON.stringify(v1))
    expect(loadViewPrefs()).toEqual({ ...v1, zones: false })
    expect(mem.get(VIEW_KEY_V1)).toBe(JSON.stringify(v1))
  })

  it('once something is chosen here, the earlier entry is not read again', () => {
    mem.set(VIEW_KEY_V1, JSON.stringify(v1))
    saveViewPrefs({ ...loadViewPrefs(), zones: true, locked: false })
    expect(loadViewPrefs()).toEqual({ ...v1, zones: true, locked: false })
    expect(mem.get(VIEW_KEY_V1)).toBe(JSON.stringify(v1))
  })

  it.each(['not json', '[]', '42', 'null', '{"zones":"yes","sunMinutes":-4}'])('a broken entry (%s) gives the defaults, in either key', (text) => {
    mem.set(VIEW_KEY_V1, text)
    expect(loadViewPrefs()).toEqual(defaultViewPrefs(false, todayMonthDay()))
    mem.set(VIEW_KEY, text)
    mem.set(VIEW_KEY_V1, JSON.stringify(v1))
    expect(loadViewPrefs()).toEqual(defaultViewPrefs(false, todayMonthDay()))
  })

  it('blocked storage neither crashes nor forgets the defaults', () => {
    const blocked = () => { throw new Error('blocked') }
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked })
    expect(loadViewPrefs()).toEqual(defaultViewPrefs(false, todayMonthDay()))
    expect(() => saveViewPrefs(defaultViewPrefs())).not.toThrow()
  })
})
