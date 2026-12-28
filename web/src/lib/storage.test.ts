import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS } from './calc'

const mem = new Map<string, string>()

// The shared in-memory Supabase. `rpcCalls` records what the delete RPC was sent,
// so a test can assert it passes an ARRAY of ids (supabase-js quotes them) rather
// than an interpolated string filter.
const holder = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof import('./testSupabaseMock').createSupabaseMock>,
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
}))
vi.mock('./supabase', async () => {
  const { createSupabaseMock } = await import('./testSupabaseMock')
  holder.current = createSupabaseMock()
  const rpc = (name: string, args: Record<string, unknown>) => {
    holder.rpcCalls.push({ name, args })
    return holder.current.supabase.rpc(name, args)
  }
  return { supabase: { ...holder.current.supabase, rpc } }
})

const cloud = () => (holder.current.tables.scenarios ??= [])
const toolData = (tool: string) => holder.current.tables.tool_state?.find((row) => row.tool === tool)?.data
const lastDelete = () => holder.rpcCalls.filter((call) => call.name === 'sync_delete_rows').at(-1)?.args
const WRITES = ['sync_apply_rows', 'sync_delete_rows', 'sync_apply_tool_state']
/** Every write fails with `error` until called with null. Reads keep working. */
function failWrites(error: { message: string; code?: string } | null): void {
  const { control } = holder.current
  for (const name of WRITES) {
    if (error) { control.failing.add(name); control.errors[name] = error }
    else { control.failing.delete(name); delete control.errors[name] }
  }
}

import {
  loadScenarios, saveScenarios, deleteScenarios, saveGlobalConstants,
  saveDriftItems, loadGlobalConstants, loadDriftItems, loadSavingsItems, saveSavingsItems,
} from './storage'
import { failedReads, setReadOwner } from './read-status'
import { activateSyncIdentity, syncCoordinator } from './sync'

// Tests run in the `node` env (no localStorage); storage's internal cache/flag
// localStorage use safely no-ops there, so we only reset the mocked table.
beforeEach(() => {
  const { tables, control } = holder.current
  Object.keys(tables).forEach((key) => delete tables[key])
  control.failing.clear(); control.errors = {}
  control.inTransit = null
  control.deleted.clear()
  holder.rpcCalls.length = 0; mem.clear()
  setReadOwner(null)
  vi.stubGlobal('localStorage', {
    get length() { return mem.size },
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => { mem.set(key, value) },
    removeItem: (key: string) => { mem.delete(key) },
    key: (index: number) => [...mem.keys()][index] ?? null,
    clear: () => mem.clear(),
  })
  activateSyncIdentity({ userId: 'user-a', householdId: 'house-a' })
})

describe('scenarios cloud mapping (savedAt ↔ saved_at)', () => {
  it('writes saved_at (snake) and reads back savedAt (camel)', async () => {
    await saveScenarios([{ id: 'x1', name: 'Test', savedAt: '2026-01-02T00:00:00.000Z', inputs: DEFAULT_INPUTS }])
    expect(cloud()[0].saved_at).toBe('2026-01-02T00:00:00.000Z')
    expect(cloud()[0].savedAt).toBeUndefined()

    const loaded = await loadScenarios()
    expect(loaded[0].savedAt).toBe('2026-01-02T00:00:00.000Z')
    expect((loaded[0] as unknown as Record<string, unknown>).saved_at).toBeUndefined()
    expect(loaded[0].inputs).toEqual(DEFAULT_INPUTS)
  })

  it('salvages malformed cloud rows and caches only the valid scenarios', async () => {
    cloud().push(
      { id: 'valid', name: 'Valid', saved_at: '2026-01-02T00:00:00.000Z', inputs: DEFAULT_INPUTS },
      { id: '', name: 'Malformed', saved_at: 'not-a-date', inputs: DEFAULT_INPUTS },
    )

    expect(await loadScenarios()).toMatchObject([{ id: 'valid', name: 'Valid' }])
    const cache = JSON.parse(syncCoordinator.readScoped('bostadskalkyl_scenarios_cache_v1')!)
    expect(cache).toMatchObject([{ id: 'valid', name: 'Valid' }])
    expect(cache).toHaveLength(1)
  })

  it('rejects malformed scenario numeric, date, and id values before any mutation', async () => {
    const malformed = [
      { id: 'numeric', name: 'Malformed numeric', savedAt: '2026-01-02', inputs: { ...DEFAULT_INPUTS, salePrice: Number.NaN } },
      { id: 'date', name: 'Malformed date', savedAt: 'not-a-date', inputs: DEFAULT_INPUTS },
      { id: '', name: 'Malformed id', savedAt: '2026-01-02', inputs: DEFAULT_INPUTS },
    ]
    for (const scenario of malformed) {
      await expect(saveScenarios([scenario] as never)).rejects.toMatchObject({ category: 'validation' })
    }

    expect(cloud()).toEqual([])
    expect(syncCoordinator.getOutbox()).toEqual([])
  })
})

describe('scenarios saved before the tax on the sale (plan 208)', () => {
  it('loads them with zeros and writes nothing back to the cloud', async () => {
    const { purchasePrice: _price, purchaseCosts: _costs, improvements: _improvements, previousDeferral: _deferral, ...legacy } = DEFAULT_INPUTS
    cloud().push({ id: 'old', name: 'Old', saved_at: '2026-01-02T00:00:00.000Z', inputs: legacy })

    const [loaded] = await loadScenarios()

    expect(loaded.inputs).toMatchObject({ purchasePrice: 0, purchaseCosts: 0, improvements: 0, previousDeferral: 0 })
    expect(holder.rpcCalls.filter((call) => WRITES.includes(call.name))).toEqual([])
    expect(syncCoordinator.getOutbox()).toEqual([])
    expect(cloud()[0].inputs).toEqual(legacy)
  })
})

describe('saveScenarios is changed-row upsert-only (plan 43 — never deletes)', () => {
  it('upserts every row when the cache is initially empty', async () => {
    await saveScenarios([
      { id: 'a', name: 'A', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS },
      { id: 'b', name: 'B', savedAt: '2026-03-01', inputs: DEFAULT_INPUTS },
    ])
    expect(cloud().map((r) => r.id).sort()).toEqual(['a', 'b'])
  })

  it('does not overwrite an unchanged sibling that another client edited', async () => {
    const original = [
      { id: 'a', name: 'A', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS },
      { id: 'b', name: 'B', savedAt: '2026-03-01', inputs: DEFAULT_INPUTS },
    ]
    await saveScenarios(original)
    cloud()[0] = { ...cloud()[0], name: 'A från partnern', revision: 2 }

    await saveScenarios([original[0], { ...original[1], name: 'B redigerad lokalt' }])

    expect(cloud().find((row) => row.id === 'a')?.name).toBe('A från partnern')
    expect(cloud().find((row) => row.id === 'b')?.name).toBe('B redigerad lokalt')
  })

  it('rejects when an upsert resolves with an error', async () => {
    failWrites({ message: 'new row violates check constraint private_raw_text', code: '23514' })
    await expect(saveScenarios([
      { id: 'a', name: 'A', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS },
    ])).rejects.toMatchObject({ category: 'validation' })
    expect(syncCoordinator.isDirty('scenarios')).toBe(true)
  })

  it('saving a shorter list does NOT delete the omitted rows', async () => {
    await saveScenarios([
      { id: 'a', name: 'A', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS },
      { id: 'b', name: 'B', savedAt: '2026-03-01', inputs: DEFAULT_INPUTS },
    ])
    await saveScenarios([{ id: 'b', name: 'B', savedAt: '2026-03-01', inputs: DEFAULT_INPUTS }])
    expect(cloud().map((r) => r.id).sort()).toEqual(['a', 'b'])
  })

  it('saving an empty list leaves cloud rows untouched', async () => {
    await saveScenarios([{ id: 'a', name: 'A', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS }])
    await saveScenarios([])
    expect(cloud().map((r) => r.id)).toEqual(['a'])
  })

  // The exact data-loss scenario the plan targets: fresh device, hydrate read
  // failed → in-memory list is empty → one scenario saved. Pre-existing cloud
  // rows must survive.
  it('an empty-cache device saving one scenario preserves the household rows', async () => {
    // Simulate the household already having rows in the cloud.
    cloud().push({ id: 'a', name: 'A', saved_at: '2026-01-01', inputs: {}, constants: null })
    cloud().push({ id: 'b', name: 'B', saved_at: '2026-02-01', inputs: {}, constants: null })
    // The empty-cache device saves its single new scenario.
    await saveScenarios([{ id: 'c', name: 'C', savedAt: '2026-03-01', inputs: DEFAULT_INPUTS }])
    expect(cloud().map((r) => r.id).sort()).toEqual(['a', 'b', 'c'])
  })
})

describe('deleteScenarios (the only path that removes cloud rows)', () => {
  it('removes exactly the given ids', async () => {
    await saveScenarios([
      { id: 'a', name: 'A', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS },
      { id: 'b', name: 'B', savedAt: '2026-03-01', inputs: DEFAULT_INPUTS },
    ])
    await deleteScenarios(['a'])
    expect(cloud().map((r) => r.id)).toEqual(['b'])
  })

  it('rejects when a delete resolves with an error', async () => {
    failWrites({ message: 'delete denied' })
    await expect(deleteScenarios(['a'])).rejects.toMatchObject({
      category: 'unknown',
      message: 'Kunde inte spara ändringen. Försök igen.',
    })
    expect(syncCoordinator.getOutbox()[0]).toMatchObject({ operation: 'delete', entityIds: ['a'] })
  })

  it('passes an exact resource and id array to the durable delete RPC', async () => {
    await deleteScenarios(['id,with)chars', 'plain'])
    expect(lastDelete()?.p_resource).toBe('scenarios')
    expect(lastDelete()?.p_ids).toEqual(['id,with)chars', 'plain'])
  })

  it('no-ops on an empty id list (never issues a delete)', async () => {
    await saveScenarios([{ id: 'a', name: 'A', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS }])
    await deleteScenarios([])
    expect(lastDelete()).toBeUndefined()
    expect(cloud().map((r) => r.id)).toEqual(['a'])
  })
})

describe('scenario dirty-cache reconciliation', () => {
  it('imports legacy scenarios only from the explicitly assigned active scope', async () => {
    syncCoordinator.writeScoped('legacy-import-complete', '1')
    syncCoordinator.writeScoped('bostadskalkyl_scenarios_v1', JSON.stringify([
      { id: 'legacy', name: 'Äldre', savedAt: '2025-01-01', inputs: DEFAULT_INPUTS },
    ]))
    expect(await loadScenarios()).toMatchObject([{ id: 'legacy', name: 'Äldre' }])
    expect(cloud().map((row) => row.id)).toContain('legacy')
  })

  it('prefers an explicitly assigned newer scenario cache over the older backup', async () => {
    syncCoordinator.writeScoped('legacy-import-complete', '1')
    syncCoordinator.writeScoped('bostadskalkyl_scenarios_v1', JSON.stringify([
      { id: 'old', name: 'Äldre backup', savedAt: '2025-01-01', inputs: DEFAULT_INPUTS },
    ]))
    syncCoordinator.writeScoped('bostadskalkyl_scenarios_cache_v1', JSON.stringify([
      { id: 'new', name: 'Nyare lokal', savedAt: '2026-07-13', inputs: DEFAULT_INPUTS },
    ]))
    expect(await loadScenarios()).toMatchObject([{ id: 'new', name: 'Nyare lokal' }])
    expect(cloud().map((row) => row.id)).toContain('new')
    expect(cloud().map((row) => row.id)).not.toContain('old')
  })

  it('keeps a newer local scenario visible across reload and clears it after retry', async () => {
    cloud().push({ id: 'old', name: 'Cloud old', saved_at: '2026-01-01', inputs: {}, constants: null })
    failWrites({ message: 'Failed to fetch' })
    const local = { id: 'new', name: 'Local newer', savedAt: '2026-07-13', inputs: DEFAULT_INPUTS }

    await expect(saveScenarios([local])).rejects.toMatchObject({ category: 'offline' })
    failWrites(null)
    expect(await loadScenarios()).toEqual([local])
    expect(cloud().map((row) => row.id)).toEqual(['old'])

    await syncCoordinator.replay()
    expect(syncCoordinator.isDirty('scenarios')).toBe(false)
    expect(cloud().map((row) => row.id).sort()).toEqual(['new', 'old'])
  })

  it('keeps a failed delete tombstone visible across reload', async () => {
    const scenario = { id: 'a', name: 'A', savedAt: '2026-01-01', inputs: DEFAULT_INPUTS }
    await saveScenarios([scenario])
    failWrites({ message: 'Failed to fetch' })
    await expect(deleteScenarios(['a'])).rejects.toBeTruthy()
    failWrites(null)

    expect(await loadScenarios()).toEqual([])
    expect(cloud().map((row) => row.id)).toEqual(['a'])
  })
})

describe('prefs cloud writes', () => {
  it('rejects when the prefs upsert resolves with an error', async () => {
    failWrites({ message: 'Failed to fetch' })
    await expect(saveGlobalConstants({} as Parameters<typeof saveGlobalConstants>[0]))
      .rejects.toMatchObject({ category: 'offline' })
  })

  it('stores independently edited preference slices in separate tool rows', async () => {
    const constants = DEFAULT_CONSTANTS
    const drift = [{ id: 'd1', label: 'El', amount: 900 }]
    await saveGlobalConstants(constants)
    await saveDriftItems(drift)

    expect(toolData('bostadskalkyl-global-constants')).toEqual(constants)
    expect(toolData('bostadskalkyl-drift-items')).toEqual(drift)
    expect(await loadGlobalConstants()).toEqual(constants)
    expect(await loadDriftItems()).toEqual(drift)
  })
})

const SCEN_COPY = 'bostadskalkyl_scenarios_cache_v1'
const PREFS_COPY = 'bostadskalkyl_prefs_cache_v1'
const copyText = (key: string) => syncCoordinator.readScoped(key)
const copyIds = () => (JSON.parse(copyText(SCEN_COPY)!) as { id: string }[]).map((s) => s.id)
const sent = () => holder.rpcCalls.filter((call) => call.name === 'sync_apply_rows')
  .flatMap((call) => (call.args.p_rows as { id: string }[]).map((row) => row.id))
const revisionOf = (id: string) => syncCoordinator.getRevision(`scenarios:${id}`)

const scenario = (id: string, savedAt = '2026-01-01T00:00:00.000Z') => ({ id, name: id, savedAt, inputs: DEFAULT_INPUTS })
const row = (id: string, savedAt = '2026-01-01T00:00:00.000Z', revision = 1) =>
  ({ id, name: id, saved_at: savedAt, inputs: DEFAULT_INPUTS, constants: null, revision })
const id = (n: number) => `s${String(n).padStart(4, '0')}`
const minute = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString()

/** Runs `meanwhile` once, after the answer for `table` is fixed and before it arrives. */
function duringFetch(table: string, meanwhile: () => Promise<unknown>): void {
  holder.current.control.inTransit = async (asked) => {
    if (asked !== table) return
    holder.current.control.inTransit = null
    await meanwhile()
  }
}

/** The device refuses to store `key`, as with full storage. */
function refuseToStore(key: string): void {
  vi.spyOn(localStorage, 'setItem').mockImplementation((name, value) => {
    if (name.includes(key)) throw new Error('QuotaExceededError')
    mem.set(name, value)
  })
}

describe('more scenarios than one call takes (plan 204)', () => {
  const many = Array.from({ length: 1001 }, (_, n) => ({
    id: `s${String(n).padStart(4, '0')}`, name: `Scenario ${n}`, savedAt: '2026-01-01T00:00:00.000Z', inputs: DEFAULT_INPUTS,
  }))
  const ids = many.map((scenario) => scenario.id)

  it('saves and deletes every one of them, each once', async () => {
    await saveScenarios(many)
    expect(cloud().map((row) => row.id)).toEqual(ids)
    expect(cloud().every((row) => row.revision === 1)).toBe(true)
    await deleteScenarios(ids)
    expect(cloud()).toEqual([])
    expect(await loadScenarios()).toEqual([])
  })

  it('uploads those from before the cloud', async () => {
    syncCoordinator.writeScoped('legacy-import-complete', '1')
    syncCoordinator.writeScoped('bostadskalkyl_scenarios_v1', JSON.stringify(many))
    expect(await loadScenarios()).toHaveLength(1001)
    expect(cloud().map((row) => row.id)).toEqual(ids)
  })
})

describe('reading all scenarios (plan 204)', () => {
  it('returns and stores all 1 001, newest first', async () => {
    cloud().push(...Array.from({ length: 1001 }, (_, n) => row(id(n), minute(n))))
    const newestFirst = Array.from({ length: 1001 }, (_, n) => id(1000 - n))

    expect((await loadScenarios()).map((s) => s.id)).toEqual(newestFirst)
    expect(copyIds()).toEqual(newestFirst)
    expect(failedReads().has('scenarios')).toBe(false)
  })

  it('orders by the saved time as text, the way the server did', async () => {
    cloud().push(row('mid', '2026-03-01'), row('blank', ''), row('new', '2026-03-01T10:00:00.000Z'), row('old', '2026-01-01T00:00:00.000Z'))
    expect((await loadScenarios()).map((s) => s.id)).toEqual(['new', 'mid', 'old', 'blank'])
  })

  it('leaves the local copy byte for byte unchanged when the read fails, and says so', async () => {
    cloud().push(row('a'), row('b'))
    await loadScenarios()
    const before = copyText(SCEN_COPY)
    cloud().push(row('c'))
    holder.current.control.failing.add('scenarios')

    expect((await loadScenarios()).map((s) => s.id).sort()).toEqual(['a', 'b'])
    expect(copyText(SCEN_COPY)).toBe(before)
    expect(failedReads().has('scenarios')).toBe(true)

    holder.current.control.failing.clear()
    expect(await loadScenarios()).toHaveLength(3)
    expect(failedReads().has('scenarios')).toBe(false)
  })

  it('sends only the edited scenario after a failed read, and deletes nothing', async () => {
    cloud().push(row('a'), row('b', minute(1)), row('c', minute(2)))
    await loadScenarios()
    holder.current.control.failing.add('scenarios')
    const list = await loadScenarios()
    holder.current.control.failing.clear()

    await saveScenarios(list.map((s) => (s.id === 'b' ? { ...s, name: 'Edited' } : s)))

    expect(sent()).toEqual(['b'])
    expect(lastDelete()).toBeUndefined()
    expect(cloud().map((r) => r.id).sort()).toEqual(['a', 'b', 'c'])
  })

  it('takes nothing from a read where a later page fails', async () => {
    cloud().push(row('s0000'))
    await loadScenarios()
    const before = copyText(SCEN_COPY)
    cloud().push(...Array.from({ length: 1000 }, (_, n) => row(id(n + 1))))
    holder.current.control.inTransit = (table) => {
      if (table === 'scenarios') holder.current.control.failing.add('scenarios')
    }

    expect((await loadScenarios()).map((s) => s.id)).toEqual(['s0000'])
    expect(copyText(SCEN_COPY)).toBe(before)
    expect(failedReads().has('scenarios')).toBe(true)
  })

  it.each([
    ['is still waiting to be sent', { message: 'Failed to fetch' }],
    ['was completely saved', null],
  ])('keeps an edit made during the fetch when it %s', async (_label, failure) => {
    cloud().push(row('a'))
    await loadScenarios()
    duringFetch('scenarios', async () => {
      failWrites(failure)
      await saveScenarios([{ ...scenario('a'), name: 'Edited meanwhile' }]).catch(() => {})
    })

    expect((await loadScenarios()).map((s) => s.name)).toEqual(['Edited meanwhile'])
    expect(copyText(SCEN_COPY)).toContain('Edited meanwhile')
    expect(syncCoordinator.isDirty('scenarios')).toBe(failure !== null)
  })

  it('does not leave out the others when a scenario is saved during the first read', async () => {
    cloud().push(row('partner'))
    duringFetch('scenarios', () => saveScenarios([scenario('mine', minute(1))]))

    expect((await loadScenarios()).map((s) => s.id)).toEqual(['mine', 'partner'])
    expect(copyIds()).toEqual(['mine', 'partner'])
  })

  it('does not remember a revision for rows it could not store', async () => {
    cloud().push(row('a'))
    await loadScenarios()
    cloud()[0] = row('a', minute(5), 2)
    refuseToStore(SCEN_COPY)

    expect((await loadScenarios())[0].savedAt).toBe(minute(5))
    expect(revisionOf('a')).toBe(1)
    vi.restoreAllMocks()
  })
})

describe('reading the settings (plan 204)', () => {
  const RESOURCE = 'tool_state:bostadskalkyl-drift-items'
  const drift = (amount: number) => [{ id: 'd1', label: 'El', amount }]
  const inCloud = (tool: string, data: unknown, revision: number) => {
    const table = (holder.current.tables.tool_state ??= [])
    const index = table.findIndex((r) => r.tool === tool)
    if (index >= 0) table[index] = { tool, data, revision }
    else table.push({ tool, data, revision })
  }
  const DRIFT = 'bostadskalkyl-drift-items'

  it('reports a failed read and leaves the local copy unchanged', async () => {
    inCloud(DRIFT, drift(900), 1)
    await loadDriftItems()
    const before = copyText(PREFS_COPY)
    inCloud(DRIFT, drift(1500), 2)
    holder.current.control.failing.add('tool_state')

    expect(await loadDriftItems()).toEqual(drift(900))
    expect(copyText(PREFS_COPY)).toBe(before)
    expect(failedReads().has(RESOURCE)).toBe(true)

    holder.current.control.failing.clear()
    expect(await loadDriftItems()).toEqual(drift(1500))
    expect(failedReads().has(RESOURCE)).toBe(false)
  })

  it('keeps a change that was completely saved during the fetch', async () => {
    inCloud(DRIFT, drift(900), 1)
    await loadDriftItems()
    duringFetch('tool_state', () => saveDriftItems(drift(1200)))

    expect(await loadDriftItems()).toEqual(drift(1200))
    expect(copyText(PREFS_COPY)).toContain('1200')
    expect(syncCoordinator.isDirty(RESOURCE)).toBe(false)
  })

  it('keeps a change to another setting saved during the fetch', async () => {
    await saveSavingsItems(drift(100))
    duringFetch('tool_state', () => saveSavingsItems(drift(700)))

    expect(await loadSavingsItems()).toEqual(drift(700))
    expect(copyText(PREFS_COPY)).toContain('700')
  })

  it('does not remember a revision for settings it could not store', async () => {
    inCloud(DRIFT, drift(900), 1)
    await loadDriftItems()
    inCloud(DRIFT, drift(1500), 2)
    refuseToStore(PREFS_COPY)

    expect(await loadDriftItems()).toEqual(drift(1500))
    expect(syncCoordinator.getRevision(RESOURCE)).toBe(1)
    vi.restoreAllMocks()
  })
})
