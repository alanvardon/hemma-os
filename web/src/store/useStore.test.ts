import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'

// The storage facade is cloud-backed now; the store's fire-and-forget writes go
// through Supabase. Stub the client so these unit tests never touch the network
// (and can't hit a local Supabase on :54321). The shared mock keeps rows in
// memory, so a test can also inspect what a write sent or make it fail.
const holder = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof import('../lib/testSupabaseMock').createSupabaseMock>,
  reportError: vi.fn(),
}))
vi.mock('../lib/supabase', async () => {
  const { createSupabaseMock } = await import('../lib/testSupabaseMock')
  holder.current = createSupabaseMock()
  return { supabase: holder.current.supabase }
})
vi.mock('../lib/persistence-error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/persistence-error')>()
  return { ...actual, reportPersistenceError: holder.reportError }
})
// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('../lib/yearly-figures.json', () => import('../lib/__fixtures__/yearly-figures/committed-2026-12-25.json'))

import { flushScenarioSave, SAVE_DEBOUNCE_MS, useStore } from './useStore'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS, derive } from '../lib/calc'
import { activateSyncIdentity, quarantineSyncIdentity, syncCoordinator } from '../lib/sync'
import { failedReads, setReadOwner } from '../lib/read-status'

const local = new Map<string, string>()

beforeEach(() => {
  local.clear()
  vi.stubGlobal('localStorage', {
    get length() { return local.size },
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => { local.set(key, value) },
    removeItem: (key: string) => { local.delete(key) },
    key: (index: number) => [...local.keys()][index] ?? null,
    clear: () => local.clear(),
  })
  activateSyncIdentity({ userId: 'store-test-user', householdId: 'store-test-house' })
  const { tables, control } = holder.current
  Object.keys(tables).forEach((key) => delete tables[key])
  control.failing.clear()
  control.inTransit = null
  control.deleted.clear()
  holder.reportError.mockClear()
  useStore.setState({
    inputs: { ...DEFAULT_INPUTS },
    constants: DEFAULT_CONSTANTS,
    mode: 'draft',
    activeScenarioId: null,
    scenarios: [],
    draftInputs: null,
    draftConstants: null,
    globalConstants: DEFAULT_CONSTANTS,
    driftItems: [],
    driftYearly: false,
    savingsItems: [],
    savePending: false,
  })
})

// The waiting save is module state. With the household gone, flushing drops it
// instead of writing one test's edit into the next test's tables.
afterEach(async () => {
  quarantineSyncIdentity()
  flushScenarioSave()
  vi.useRealTimers()
  vi.restoreAllMocks()
  await syncCoordinator.waitForIdle()
})

describe('drift breakdown → driftkostnad', () => {
  it('applyDriftItems writes the monthly sum into driftkostnad', () => {
    useStore.getState().applyDriftItems([
      { id: 'a', label: 'Electricity', amount: 1200 },
      { id: 'b', label: 'Water', amount: 800 },
    ])
    expect(useStore.getState().inputs.driftkostnad).toBe(2000)
    expect(useStore.getState().driftItems).toHaveLength(2)
  })

  it('setDriftItems persists WITHOUT touching driftkostnad (anti-clobber on add/label)', () => {
    const before = useStore.getState().inputs.driftkostnad // 3000 default
    useStore.getState().setDriftItems([{ id: 'a', label: 'Electricity', amount: 0 }])
    expect(useStore.getState().inputs.driftkostnad).toBe(before)
    expect(useStore.getState().driftItems).toHaveLength(1)
  })

  it('clearing all items via apply zeroes driftkostnad (no stale value)', () => {
    useStore.getState().applyDriftItems([])
    expect(useStore.getState().inputs.driftkostnad).toBe(0)
  })
})

describe('scenarios — hybrid save model', () => {
  it('saveDraftAsScenario turns the draft into a bound, auto-saving scenario', () => {
    useStore.setState({ inputs: { ...DEFAULT_INPUTS, newPrice: 7_000_000 }, mode: 'draft', draftInputs: { ...DEFAULT_INPUTS, newPrice: 7_000_000 } })
    const id = useStore.getState().saveDraftAsScenario('Lidingö')
    const s = useStore.getState()
    expect(s.scenarios).toHaveLength(1)
    expect(s.scenarios[0].name).toBe('Lidingö')
    expect(s.scenarios[0].inputs.newPrice).toBe(7_000_000)
    expect(s.mode).toBe('bound')
    expect(s.activeScenarioId).toBe(id)
    expect(s.draftInputs).toBeNull()
  })

  it('setField auto-saves into the active scenario when bound', () => {
    const id = useStore.getState().saveDraftAsScenario('A')
    useStore.getState().setField('newPrice', 8_000_000)
    const s = useStore.getState()
    expect(s.inputs.newPrice).toBe(8_000_000)
    expect(s.scenarios.find((x) => x.id === id)!.inputs.newPrice).toBe(8_000_000)
  })

  it('setField writes to the draft (not any scenario) when in draft mode', () => {
    useStore.getState().setField('deposit', 999_000)
    const s = useStore.getState()
    expect(s.draftInputs?.deposit).toBe(999_000)
    expect(s.scenarios).toHaveLength(0)
  })

  it('openScenario binds and loads inputs; an unknown id returns false', () => {
    const id = useStore.getState().saveDraftAsScenario('A')
    useStore.setState({ inputs: { ...DEFAULT_INPUTS }, mode: 'draft', activeScenarioId: null })
    expect(useStore.getState().openScenario(id)).toBe(true)
    expect(useStore.getState().mode).toBe('bound')
    expect(useStore.getState().activeScenarioId).toBe(id)
    expect(useStore.getState().openScenario('does-not-exist')).toBe(false)
  })

  it('duplicateScenario returns a fresh id and adds a copy', () => {
    const id = useStore.getState().saveDraftAsScenario('A')
    const copyId = useStore.getState().duplicateScenario(id)
    expect(copyId).not.toBeNull()
    expect(copyId).not.toBe(id)
    expect(useStore.getState().scenarios).toHaveLength(2)
  })

  it('saveDraftAsScenario never saves a blank name', () => {
    useStore.getState().saveDraftAsScenario('   ')
    expect(useStore.getState().scenarios[0].name).toBe('Namnlöst')
  })

  it('duplicateScenario uses the name the caller passes', () => {
    const id = useStore.getState().saveDraftAsScenario('A')
    const copyId = useStore.getState().duplicateScenario(id, 'A (kopia)')
    expect(useStore.getState().scenarios.find((s) => s.id === copyId)!.name).toBe('A (kopia)')
  })

  it('delete + restore round-trips a scenario', () => {
    const id = useStore.getState().saveDraftAsScenario('A')
    const info = useStore.getState().deleteScenario(id)
    expect(info).not.toBeNull()
    expect(useStore.getState().scenarios).toHaveLength(0)
    useStore.getState().restoreScenario(info!)
    expect(useStore.getState().scenarios).toHaveLength(1)
  })

  it('discardDraft clears the scratch draft', () => {
    useStore.setState({ draftInputs: { ...DEFAULT_INPUTS } })
    useStore.getState().discardDraft()
    expect(useStore.getState().draftInputs).toBeNull()
  })
})

describe('per-scenario + global constants', () => {
  it('setConstants on a bound scenario writes through to it', () => {
    const id = useStore.getState().saveDraftAsScenario('A')
    useStore.getState().setConstants({ ...DEFAULT_CONSTANTS, lagfartPct: 3 })
    expect(useStore.getState().constants.lagfartPct).toBe(3)
    expect(useStore.getState().scenarios.find((s) => s.id === id)!.constants!.lagfartPct).toBe(3)
  })

  it('a saved scenario freezes its own constants — editing global later does not leak in', () => {
    useStore.setState({ constants: { ...DEFAULT_CONSTANTS, lagfartPct: 2.5 }, mode: 'draft' })
    const id = useStore.getState().saveDraftAsScenario('B')
    useStore.getState().setGlobalConstants({ ...DEFAULT_CONSTANTS, lagfartPct: 9 })
    expect(useStore.getState().scenarios.find((s) => s.id === id)!.constants!.lagfartPct).toBe(2.5)
  })

  it('openScenario falls back to global constants when the scenario has none', () => {
    useStore.setState({
      scenarios: [{ id: 'old', name: 'Old', savedAt: '2025-01-01', inputs: { ...DEFAULT_INPUTS } }],
      globalConstants: { ...DEFAULT_CONSTANTS, lagfartPct: 4 },
    })
    expect(useStore.getState().openScenario('old')).toBe(true)
    expect(useStore.getState().constants.lagfartPct).toBe(4)
  })

  it('setConstants in draft mode writes to the draft, not any scenario', () => {
    useStore.getState().setConstants({ ...DEFAULT_CONSTANTS, pantbrevPct: 5 })
    expect(useStore.getState().draftConstants?.pantbrevPct).toBe(5)
    expect(useStore.getState().scenarios).toHaveLength(0)
  })
})

describe('fastighetsavgift cap for the current year', () => {
  const state = () => useStore.getState()
  const hydrateIn = async (now: string) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    useStore.setState({ hydrated: false })
    await state().hydrate()
  }

  it.each([
    ['2026-12-31T23:59:00+01:00', 10_425],
    ['2027-01-01T00:00:00+01:00', 10_824],
  ])('a new draft at %s gets %d, and nothing is written', async (now, cap) => {
    await hydrateIn(now)
    state().openDraft()
    expect(state().constants).toEqual({ ...DEFAULT_CONSTANTS, fastighetsavgiftCap: cap })
    expect(state().draftConstants).toBeNull()
    await syncCoordinator.waitForIdle()
    expect(holder.current.tables.tool_state ?? []).toEqual([])
    expect(DEFAULT_CONSTANTS.fastighetsavgiftCap).toBe(10_425) // the shared default is untouched
  })

  it('a scenario saved from that draft keeps the cap it was made with', async () => {
    await hydrateIn('2027-01-02T10:00:00+01:00')
    state().openDraft()
    const id = state().saveDraftAsScenario('A')
    await vi.waitFor(() => expect(holder.current.tables.scenarios?.find((row) => row.id === id)?.constants)
      .toEqual({ ...DEFAULT_CONSTANTS, fastighetsavgiftCap: 10_824 }))
  })

  it('saved settings load exactly as saved: the defaults and a scenario of its own', async () => {
    const saved = { ...DEFAULT_CONSTANTS, fastighetsavgiftCap: 10_425, lagfartPct: 2.5 }
    holder.current.tables.tool_state = [{ tool: 'bostadskalkyl-global-constants', data: saved, revision: 1 }]
    holder.current.tables.scenarios = [{
      id: 's26', name: 'Villa', saved_at: '2026-07-01T00:00:00.000Z', inputs: DEFAULT_INPUTS,
      constants: DEFAULT_CONSTANTS, revision: 1,
    }]
    await hydrateIn('2027-01-02T10:00:00+01:00')
    expect(state().globalConstants).toEqual(saved)
    state().openDraft()
    expect(state().constants).toEqual(saved)
    expect(state().openScenario('s26')).toBe(true)
    expect(state().constants).toEqual(DEFAULT_CONSTANTS)
  })
})

describe('duplicating a scenario keeps its own constants', () => {
  const OWN = { ...DEFAULT_CONSTANTS, lagfartPct: 3 }
  const inputs = { ...DEFAULT_INPUTS, newPrice: 6_000_000 }
  const find = (id: string | null) => useStore.getState().scenarios.find((s) => s.id === id)!
  const cloudRow = (id: string | null) => holder.current.tables.scenarios?.find((row) => row.id === id)
  const saveOriginal = async () => {
    useStore.setState({ inputs, constants: OWN, mode: 'draft' })
    const id = useStore.getState().saveDraftAsScenario('A')
    await vi.waitFor(() => expect(cloudRow(id)).toBeDefined())
    return id
  }

  it('the copy opens with the same settings and figures, not the global ones', async () => {
    const id = await saveOriginal()
    const copyId = useStore.getState().duplicateScenario(id)
    expect(useStore.getState().globalConstants.lagfartPct).toBe(1.5)
    expect(useStore.getState().openScenario(copyId!)).toBe(true)
    expect(useStore.getState().constants.lagfartPct).toBe(3)
    const lagfart = (scenarioId: string | null) =>
      derive(find(scenarioId).inputs, find(scenarioId).constants ?? useStore.getState().globalConstants).lagfart
    expect(lagfart(copyId)).toBe(lagfart(id))
  })

  it('editing the copy leaves the original untouched', async () => {
    const id = await saveOriginal()
    const copyId = useStore.getState().duplicateScenario(id)
    expect(find(copyId).constants).toEqual(find(id).constants)
    expect(find(copyId).constants).not.toBe(find(id).constants)
    useStore.getState().openScenario(copyId!)
    useStore.getState().setConstants({ ...OWN, lagfartPct: 5 })
    expect(find(id).constants!.lagfartPct).toBe(3)
  })

  it('a scenario without constants gives a copy that still follows the global ones', () => {
    useStore.setState({ scenarios: [{ id: 'old', name: 'Old', savedAt: '2025-01-01T00:00:00.000Z', inputs }] })
    const copyId = useStore.getState().duplicateScenario('old')
    expect(find(copyId)).not.toHaveProperty('constants')
    useStore.getState().setGlobalConstants({ ...DEFAULT_CONSTANTS, lagfartPct: 4 })
    useStore.getState().openScenario(copyId!)
    expect(useStore.getState().constants.lagfartPct).toBe(4)
  })

  it('writes the copy with its constants to the cloud', async () => {
    const id = await saveOriginal()
    const copyId = useStore.getState().duplicateScenario(id)
    await vi.waitFor(() => expect(cloudRow(copyId)).toBeDefined())
    expect(cloudRow(copyId)!.constants).toEqual(OWN)
    expect(holder.reportError).not.toHaveBeenCalled()
  })

  it('reports a failed write of the copy', async () => {
    const id = await saveOriginal()
    holder.current.control.failing.add('scenarios')
    const copyId = useStore.getState().duplicateScenario(id)
    await vi.waitFor(() => expect(holder.reportError).toHaveBeenCalled())
    expect(cloudRow(copyId)).toBeUndefined()
  })
})

describe('savings entries', () => {
  it('setSavingsItems stores the entries (their total augments the P&L)', () => {
    useStore.getState().setSavingsItems([
      { id: 's1', label: 'Buffer', amount: 50_000 },
      { id: 's2', label: 'ISK', amount: 25_000 },
    ])
    const total = useStore.getState().savingsItems.reduce((s, i) => s + i.amount, 0)
    expect(total).toBe(75_000)
  })
})

describe('saving a scenario once per pause', () => {
  const state = () => useStore.getState()
  const cloudRow = (id: string) => holder.current.tables.scenarios?.find((row) => row.id === id)
  const cloudInputs = (id: string) => cloudRow(id)?.inputs as typeof DEFAULT_INPUTS | undefined
  const settle = async () => {
    await syncCoordinator.waitForIdle()
    await vi.advanceTimersByTimeAsync(0)
  }
  /** Rows of every scenario save sent to the server since `openSaved()`. */
  let sent: { id: string; name: string; inputs: typeof DEFAULT_INPUTS; constants: typeof DEFAULT_CONSTANTS }[][] = []

  /** A saved, open scenario whose first save has reached the cloud. */
  async function openSaved(): Promise<string> {
    const id = state().saveDraftAsScenario('A')
    await settle()
    expect(cloudRow(id)).toMatchObject({ revision: 1 })
    const { supabase } = holder.current
    const original = supabase.rpc
    vi.spyOn(supabase, 'rpc').mockImplementation((name, args) => {
      if (name === 'sync_apply_rows') sent.push((args as { p_rows: (typeof sent)[number] }).p_rows)
      return original(name, args)
    })
    return id
  }

  beforeEach(() => {
    vi.useFakeTimers()
    sent = []
  })

  it('ten quick changes give one save, 1 500 ms after the last, with the last value', async () => {
    const id = await openSaved()
    for (let n = 1; n <= 10; n += 1) {
      state().setField('newPrice', 6_000_000 + n)
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(state().inputs.newPrice).toBe(6_000_010) // the screen never waits
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS - 200 - 1)
    expect(sent).toHaveLength(0)
    expect(cloudInputs(id)!.newPrice).toBe(DEFAULT_INPUTS.newPrice)

    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(sent).toHaveLength(1)
    expect(cloudInputs(id)!.newPrice).toBe(6_000_010)
    expect(SAVE_DEBOUNCE_MS).toBe(1500)
  })

  it('saves nothing when nothing has changed', async () => {
    await openSaved()
    flushScenarioSave()
    await vi.advanceTimersByTimeAsync(10 * SAVE_DEBOUNCE_MS)
    expect(sent).toHaveLength(0)

    state().setField('newPrice', 7_250_000)
    await vi.advanceTimersByTimeAsync(10 * SAVE_DEBOUNCE_MS)
    expect(sent).toHaveLength(1)
  })

  it('the same value again is no change: nothing waits and nothing is sent', async () => {
    const id = await openSaved()
    state().setField('newPrice', 7_250_000)
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    await settle()
    const { savedAt } = state().scenarios.find((s) => s.id === id)!

    state().setField('newPrice', 7_250_000) // leaving the field
    expect(state().savePending).toBe(false)
    expect(state().scenarios.find((s) => s.id === id)!.savedAt).toBe(savedAt)
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    await settle()
    expect(sent).toHaveLength(1)
  })

  it('constants wait too, and share one save with a changed field', async () => {
    const id = await openSaved()
    state().setConstants({ ...DEFAULT_CONSTANTS, lagfartPct: 3 })
    state().setField('newPrice', 7_250_000)
    expect(sent).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    await settle()
    expect(sent).toHaveLength(1)
    expect(cloudInputs(id)!.newPrice).toBe(7_250_000)
    expect(cloudRow(id)!.constants).toMatchObject({ lagfartPct: 3 })
  })

  it('flushScenarioSave has the edit in the outbox before it returns, and the timer then does nothing', async () => {
    const id = await openSaved()
    state().setField('newPrice', 7_250_000)
    expect(syncCoordinator.getOutbox()).toHaveLength(0)

    flushScenarioSave()
    // No await: this is all the time a closing page gets.
    expect(syncCoordinator.getOutbox()).toMatchObject([
      { resource: 'scenarios', entityIds: [id], payload: { rows: [{ id, inputs: { newPrice: 7_250_000 } }] } },
    ])

    await vi.advanceTimersByTimeAsync(10 * SAVE_DEBOUNCE_MS)
    await settle()
    expect(sent).toHaveLength(1)
    expect(cloudInputs(id)!.newPrice).toBe(7_250_000)
    expect(syncCoordinator.getOutbox()).toHaveLength(0)
  })

  it('a change followed by a rename saves both at once and leaves the timer nothing to send', async () => {
    const id = await openSaved()
    state().setField('newPrice', 7_250_000)
    state().renameScenario(id, 'Lidingö')
    await settle()
    expect(sent).toHaveLength(1)
    expect(cloudRow(id)).toMatchObject({ name: 'Lidingö', inputs: { newPrice: 7_250_000 }, revision: 2 })

    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    await settle()
    expect(sent).toHaveLength(1)
    expect(cloudRow(id)).toMatchObject({ name: 'Lidingö', inputs: { newPrice: 7_250_000 }, revision: 2 })
  })

  it('a change followed by a duplicate saves the edit and the copy at once', async () => {
    const id = await openSaved()
    state().setField('newPrice', 7_250_000)
    const copyId = state().duplicateScenario(id, 'A (kopia)')!
    await settle()
    expect(cloudInputs(id)!.newPrice).toBe(7_250_000)
    expect(cloudInputs(copyId)!.newPrice).toBe(7_250_000)

    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    await settle()
    expect(sent).toHaveLength(1)
  })

  it('a change followed by a delete: the scenario stays deleted', async () => {
    const id = await openSaved()
    state().setField('newPrice', 7_250_000)
    state().deleteScenario(id)
    await settle()
    expect(cloudRow(id)).toBeUndefined()

    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    await settle()
    expect(cloudRow(id)).toBeUndefined()
    expect(sent).toHaveLength(0)
    expect(syncCoordinator.getOutbox()).toHaveLength(0)
  })

  it('a deleted scenario that is put back gets a new id, as the cloud never takes a deleted one again', async () => {
    const id = await openSaved()
    const info = state().deleteScenario(id)!
    await settle()
    expect(cloudRow(id)).toBeUndefined()

    const back = state().restoreScenario(info)
    await settle()
    expect(back).not.toBe(id)
    expect(state().scenarios).toMatchObject([{ ...info.deleted, id: back }])
    expect(cloudRow(back)).toMatchObject({ name: info.deleted.name, inputs: info.deleted.inputs })
    expect(syncCoordinator.getOutbox()).toHaveLength(0)
    expect(holder.reportError).not.toHaveBeenCalled()
  })

  it('a scenario put back while saving fails is still listed, waits to be sent, and the failure is reported', async () => {
    const id = await openSaved()
    const info = state().deleteScenario(id)!
    await settle()
    holder.current.control.failing.add('scenarios')
    const back = state().restoreScenario(info)
    await settle()
    expect(state().scenarios.map((one) => one.id)).toEqual([back])
    expect(holder.reportError).toHaveBeenCalled()
    expect(syncCoordinator.getOutbox()).toMatchObject([{ resource: 'scenarios', entityIds: [back] }])
  })

  it('a new scenario is saved with its own copy of the settings, and leaves the draft alone', async () => {
    const draft = { ...DEFAULT_INPUTS, newPrice: 1 }
    useStore.setState({ draftInputs: draft })
    const id = state().addScenario(' Villan ', { ...DEFAULT_INPUTS, newPrice: 5_200_000 }, state().globalConstants)
    await settle()
    expect(cloudRow(id)).toMatchObject({ name: 'Villan', inputs: { newPrice: 5_200_000 }, constants: { lagfartPct: DEFAULT_CONSTANTS.lagfartPct } })
    expect(state().scenarios[0].constants).not.toBe(state().globalConstants)
    expect(state().draftInputs).toBe(draft)
  })

  it('a new scenario that can\'t be saved is reported and waits to be sent', async () => {
    holder.current.control.failing.add('scenarios')
    const id = state().addScenario('Villan', DEFAULT_INPUTS, undefined)
    await settle()
    expect(holder.reportError).toHaveBeenCalled()
    expect(state().scenarios).toMatchObject([{ id, name: 'Villan' }])
    expect(state().scenarios[0]).not.toHaveProperty('constants')
    expect(syncCoordinator.getOutbox()).toMatchObject([{ resource: 'scenarios', entityIds: [id] }])
  })

  it('a draft that is brought back is on the device again, with its settings', async () => {
    const constants = { ...DEFAULT_CONSTANTS, lagfartPct: 2 }
    const inputs = { ...DEFAULT_INPUTS, newPrice: 4_100_000 }
    const stored = (key: string) => JSON.parse(syncCoordinator.readScoped(key) ?? 'null')
    useStore.setState({ draftInputs: inputs, draftConstants: constants })
    state().discardDraft()
    await settle()
    expect(stored('bostadskalkyl_draft_v1')).toBeNull()

    state().restoreDraft(inputs, constants)
    await settle()
    expect(state()).toMatchObject({ draftInputs: inputs, draftConstants: constants })
    expect(stored('bostadskalkyl_draft_v1')).toMatchObject({ newPrice: 4_100_000 })
    expect(holder.reportError).not.toHaveBeenCalled()
  })

  it('a draft that can\'t be stored is still shown, and the failure is reported', async () => {
    const inputs = { ...DEFAULT_INPUTS, newPrice: Infinity }
    state().restoreDraft(inputs, null)
    await settle()
    expect(state().draftInputs).toEqual(inputs)
    expect(holder.reportError).toHaveBeenCalled()
  })

  it('another household within the pause: nothing is written to it', async () => {
    const id = await openSaved()
    state().setField('newPrice', 7_250_000)
    expect(state().savePending).toBe(true)
    activateSyncIdentity({ userId: 'store-test-user', householdId: 'other-house' })

    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    flushScenarioSave()
    await settle()
    expect(sent).toHaveLength(0)
    expect(cloudInputs(id)!.newPrice).toBe(DEFAULT_INPUTS.newPrice)
    expect([...local.keys()].filter((key) => key.includes('other-house'))).toEqual([])
    expect(state().savePending).toBe(false) // the edit is dropped, not still waiting
  })

  it('a failed save is reported and stays in the outbox', async () => {
    const id = await openSaved()
    holder.current.control.failing.add('scenarios')
    state().setField('newPrice', 7_250_000)
    expect(holder.reportError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    await settle()
    expect(holder.reportError).toHaveBeenCalledTimes(1)
    expect(syncCoordinator.getOutbox()).toMatchObject([
      { attempts: 1, payload: { rows: [{ id, inputs: { newPrice: 7_250_000 } }] } },
    ])
  })

  it('signed out: a change does not throw, and the save reports the error as before', async () => {
    await openSaved()
    quarantineSyncIdentity()
    expect(() => state().setField('newPrice', 7_250_000)).not.toThrow()
    expect(() => state().setConstants({ ...DEFAULT_CONSTANTS, lagfartPct: 3 })).not.toThrow()
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
    expect(holder.reportError).toHaveBeenCalledTimes(1)
    expect(sent).toHaveLength(0)
  })

  it('savePending is true from the change until the save has run', async () => {
    await openSaved()
    expect(state().savePending).toBe(false)
    state().setField('newPrice', 7_250_000)
    expect(state().savePending).toBe(true)
    await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS - 1)
    expect(state().savePending).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(state().savePending).toBe(false)

    state().setConstants({ ...DEFAULT_CONSTANTS, lagfartPct: 3 })
    expect(state().savePending).toBe(true)
    flushScenarioSave()
    expect(state().savePending).toBe(false)
  })

  it('a draft is saved on the device at once and never waits', () => {
    state().setField('newPrice', 7_250_000)
    expect(state().savePending).toBe(false)
    expect(JSON.parse(syncCoordinator.readScoped('bostadskalkyl_draft_v1')!)).toMatchObject({ newPrice: 7_250_000 })
  })

  it.each([
    ['input', () => state().setField('newPrice', Number.NaN)],
    ['constant', () => state().setConstants({ ...DEFAULT_CONSTANTS, lagfartPct: Number.NaN })],
  ])('an invalid draft %s is reported', async (_kind, change) => {
    change()
    await settle()
    expect(holder.reportError).toHaveBeenCalledTimes(1)
    expect(holder.reportError.mock.calls[0][0]).toMatchObject({ category: 'validation' })
  })

  describe('loading while an edit waits', () => {
    const row = (id: string, newPrice: number) => ({
      id, name: id, saved_at: '2026-07-01T00:00:00.000Z', inputs: { ...DEFAULT_INPUTS, newPrice }, constants: null, revision: 1,
    })
    /** Each cloud read of the scenarios waits here until the test answers it. */
    let answer: (() => void)[] = []

    beforeEach(() => {
      answer = []
      useStore.setState({ hydrated: false })
      // Reads asked after the first answer has arrived are not held back.
      let released = false
      holder.current.control.inTransit = (table) => table === 'scenarios' && !released
        ? new Promise<void>((resolve) => { answer.push(() => { released = true; resolve() }) })
        : undefined
    })

    it('a second, slower load cannot replace the scenarios under a waiting edit', async () => {
      holder.current.tables.scenarios = [row('sc1', 6_000_000)]
      const first = state().hydrate() // the home page
      const second = state().hydrate() // the calculator, opened before the first is done
      await vi.advanceTimersByTimeAsync(0)
      answer[0]()
      await first
      expect(state().openScenario('sc1')).toBe(true)
      state().setField('newPrice', 7_250_000)

      answer.slice(1).forEach((done) => done())
      await second
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
      await settle()
      expect(state().scenarios[0].inputs.newPrice).toBe(7_250_000)
      expect(cloudInputs('sc1')!.newPrice).toBe(7_250_000)
    })

    it('a scenario saved before the first load is done keeps its waiting edit', async () => {
      holder.current.tables.scenarios = [row('sc1', 6_000_000)]
      const load = state().hydrate()
      await vi.advanceTimersByTimeAsync(0)
      const id = state().saveDraftAsScenario('Ny')
      await settle()
      state().setField('newPrice', 7_250_000)

      answer.forEach((done) => done())
      await load
      expect(state().scenarios.map((s) => s.id).sort()).toEqual([id, 'sc1'].sort())
      await vi.advanceTimersByTimeAsync(SAVE_DEBOUNCE_MS)
      await settle()
      expect(cloudInputs(id)!.newPrice).toBe(7_250_000)
      expect(cloudRow('sc1')).toMatchObject({ inputs: { newPrice: 6_000_000 }, revision: 1 })
    })
  })
})

describe('hydrate when the scenarios cannot be read (plan 204)', () => {
  const cloudRow = (id: string) => ({
    id, name: id, saved_at: '2026-01-01T00:00:00.000Z', inputs: DEFAULT_INPUTS, constants: null, revision: 1,
  })
  const names = () => useStore.getState().scenarios.map((s) => s.name).sort()

  beforeEach(() => {
    setReadOwner(null)
    holder.current.tables.scenarios = [cloudRow('partner-a'), cloudRow('partner-b')]
    holder.current.control.failing.add('scenarios')
    useStore.setState({ hydrated: false })
  })

  it('finishes, and the failure stays reported', async () => {
    await useStore.getState().hydrate()

    expect(useStore.getState().hydrated).toBe(true)
    expect(useStore.getState().scenarios).toEqual([])
    expect(failedReads().has('scenarios')).toBe(true)
  })

  it('keeps an edit that is waiting, and a later good read brings in the rest beside it', async () => {
    const hydrating = useStore.getState().hydrate()
    useStore.getState().saveDraftAsScenario('Mine')
    await hydrating
    expect(names()).toEqual(['Mine'])

    // The retry reloads the page: the edit is sent on the way out, and a new store reads again.
    holder.current.control.failing.clear()
    flushScenarioSave()
    await syncCoordinator.waitForIdle()
    await syncCoordinator.replay()
    useStore.setState({ scenarios: [], hydrated: false })
    await useStore.getState().hydrate()

    expect(names()).toEqual(['Mine', 'partner-a', 'partner-b'])
    expect(failedReads().has('scenarios')).toBe(false)
  })
})
