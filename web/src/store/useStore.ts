import { create } from 'zustand'
import { DEFAULT_INPUTS, DEFAULT_CONSTANTS, constantsFor, type Inputs, type Constants } from '../lib/calc'
import { stockholmYear } from '../lib/date'
import * as storage from '../lib/storage'
import type { Scenario, LineItem } from '../lib/storage'
import { reportPersistenceError } from '../lib/persistence-error'
import { syncCoordinator } from '../lib/sync'
import { swedishFigures } from '../lib/yearly-figures'

const sumAmounts = (items: LineItem[]): number => items.reduce((s, i) => s + (i.amount || 0), 0)
const nowISO = () => new Date().toISOString()
const persist = (operation: Promise<void>): void => { void operation.catch(reportPersistenceError) }

/** An edit to a saved scenario is sent this long after the last change. */
export const SAVE_DEBOUNCE_MS = 1500
let waiting: { timer: ReturnType<typeof setTimeout>; isActive: () => boolean } | null = null

// Is the household that is active now still the active one later? Signed out
// there is nothing to compare with, and saveScenarios reports the error.
function currentScopeCheck(): () => boolean {
  try {
    return syncCoordinator.captureScope().isActive
  } catch {
    return () => true
  }
}

// Only the store holds the edit until the flush. Don't write it to the local
// scenario copy before that: saveScenarios finds what changed by comparing with
// the copy, so the edit would look saved and never reach the cloud.
function saveScenariosSoon(): void {
  if (waiting) clearTimeout(waiting.timer)
  waiting = { timer: setTimeout(flushScenarioSave, SAVE_DEBOUNCE_MS), isActive: currentScopeCheck() }
  useStore.setState({ savePending: true })
}

/**
 * Save now if a change is waiting. Safe to call at any time. The edit is in the
 * outbox before this returns, so it survives a page that is about to close.
 */
export function flushScenarioSave(): void {
  if (!waiting) return
  const { timer, isActive } = waiting
  clearTimeout(timer)
  waiting = null
  // Another household or user by now: never write one household's data into another.
  if (isActive()) persist(storage.saveScenarios(useStore.getState().scenarios))
  useStore.setState({ savePending: false })
}

// Calls made while a run is in progress share it.
function singleFlight(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  return () => (running ??= run().finally(() => { running = null }))
}

// Deep copy so a scenario / global / draft never share a constants reference
// (editing one would otherwise leak into the others).
const cloneConstants = (c: Constants): Constants => ({
  ...c,
  ranteavdrag: { ...c.ranteavdrag },
  amort: { ...c.amort },
})

// Session-unique id — Date.now() alone collides when you save then immediately
// duplicate within the same millisecond, so append a monotonic counter.
let idSeq = 0
const newId = () => `${Date.now().toString(36)}${(idSeq++).toString(36)}`

// Are two input sets identical across every known field? Used to decide whether a
// returning user's old session is worth carrying over as a draft.
const sameInputs = (a: Inputs, b: Inputs): boolean =>
  (Object.keys(DEFAULT_INPUTS) as (keyof Inputs)[]).every((k) => a[k] === b[k])

// Info captured on delete so the undo toast can restore exactly.
export interface DeletedInfo {
  deleted: Scenario
}

interface AppState {
  inputs: Inputs // the working buffer the calculator edits
  constants: Constants // working statutory constants (the active scenario's / draft's)
  mode: 'draft' | 'bound' // editing the scratch draft, or a saved scenario (auto-saved)
  activeScenarioId: string | null
  scenarios: Scenario[]
  draftInputs: Inputs | null // the persisted scratch draft (null = none in progress)
  draftConstants: Constants | null // the scratch draft's constants override
  globalConstants: Constants // defaults that seed new scenarios + back old ones
  hydrated: boolean
  savePending: boolean // an edit to a saved scenario is waiting to be sent
  // Phase 7 — driftkostnad breakdown + savings line items (session-level, not
  // per-scenario). Drift amounts are monthly; the yearly flag is a view toggle.
  driftItems: LineItem[]
  driftYearly: boolean
  savingsItems: LineItem[]

  setField: <K extends keyof Inputs>(key: K, value: Inputs[K]) => void
  setConstants: (c: Constants) => void // edit the active scenario's / draft's constants
  setGlobalConstants: (c: Constants) => void // edit the global defaults
  hydrate: () => Promise<void>
  openScenario: (id: string) => boolean
  openDraft: () => void
  saveDraftAsScenario: (name: string) => string
  renameScenario: (id: string, name: string) => void
  duplicateScenario: (id: string, name?: string) => string | null
  deleteScenario: (id: string) => DeletedInfo | null
  restoreScenario: (info: DeletedInfo) => string // the id it has now
  addScenario: (name: string, inputs: Inputs, constants: Constants | undefined) => string
  discardDraft: () => void
  restoreDraft: (inputs: Inputs, constants: Constants | null) => void // takes back discardDraft
  setDriftItems: (items: LineItem[]) => void
  applyDriftItems: (items: LineItem[]) => void
  setDriftYearly: (yearly: boolean) => void
  setSavingsItems: (items: LineItem[]) => void
}

export const useStore = create<AppState>((set, get) => ({
  inputs: DEFAULT_INPUTS,
  constants: DEFAULT_CONSTANTS,
  mode: 'draft',
  activeScenarioId: null,
  scenarios: [],
  draftInputs: null,
  draftConstants: null,
  globalConstants: DEFAULT_CONSTANTS,
  hydrated: false,
  savePending: false,
  driftItems: [],
  driftYearly: false,
  savingsItems: [],

  // Every edit auto-saves: into the active scenario (bound, once per pause) or
  // the scratch draft (at once, on this device only).
  setField: (key, value) => {
    const s = get()
    const inputs = { ...s.inputs, [key]: value }
    if (s.mode === 'bound' && s.activeScenarioId) {
      // Fields report their value again when they lose focus. That is no change.
      if (Object.is(s.inputs[key], value)) return
      const scenarios = s.scenarios.map((sc) =>
        sc.id === s.activeScenarioId ? { ...sc, inputs, savedAt: nowISO() } : sc,
      )
      set({ inputs, scenarios })
      saveScenariosSoon()
    } else {
      set({ inputs, draftInputs: inputs })
      persist(storage.saveDraft(inputs))
    }
  },

  // Constants auto-save like inputs: into the active scenario (bound) or the
  // scratch draft's override (draft).
  setConstants: (c) => {
    const s = get()
    if (s.mode === 'bound' && s.activeScenarioId) {
      const scenarios = s.scenarios.map((sc) =>
        sc.id === s.activeScenarioId ? { ...sc, constants: cloneConstants(c), savedAt: nowISO() } : sc,
      )
      set({ constants: c, scenarios })
      saveScenariosSoon()
    } else {
      set({ constants: c, draftConstants: c })
      persist(storage.saveDraftConstants(c))
    }
  },

  setGlobalConstants: (c) => {
    set({ globalConstants: cloneConstants(c) })
    persist(storage.saveGlobalConstants(c))
  },

  // One load at a time: a second one that finishes later would replace
  // `scenarios` while an edit is waiting, and the edit would be lost.
  hydrate: singleFlight(async () => {
    if (get().hydrated) return
    storage.runMigrations()
    const [scenarios, draft, driftItems, savingsItems, driftYearly, session, globalC, draftC] = await Promise.all([
      storage.loadScenarios(),
      storage.loadDraft(),
      storage.loadDriftItems(),
      storage.loadSavingsItems(),
      storage.loadDriftYearly(),
      storage.loadSession(),
      storage.loadGlobalConstants(),
      storage.loadDraftConstants(),
    ])
    // One-time carry-over: a returning user's unsaved (non-default) session
    // becomes the scratch draft so their in-progress calc isn't lost. The legacy
    // session key is then retired so a discarded draft won't regenerate from it.
    let draftInputs = draft
    if (!draftInputs && session?.inputs) {
      const merged = { ...DEFAULT_INPUTS, ...session.inputs }
      if (!sameInputs(merged, DEFAULT_INPUTS)) {
        draftInputs = merged
        storage.saveDraft(merged)
      }
    }
    if (session) storage.clearSession()
    // A scenario saved before this load was done is newer than what was read,
    // and may have an edit waiting. Keep it.
    const own = get().scenarios
    set({
      scenarios: [...scenarios.filter((s) => !own.some((o) => o.id === s.id)), ...own],
      draftInputs: draftInputs ?? null,
      draftConstants: draftC ?? null,
      // Saved defaults load as saved. Without any, this year's official cap applies.
      globalConstants: globalC ?? constantsFor(swedishFigures(stockholmYear()).figures),
      driftItems,
      savingsItems,
      driftYearly,
      hydrated: true,
    })
  }),

  openScenario: (id) => {
    const sc = get().scenarios.find((x) => x.id === id)
    if (!sc) return false
    set({
      inputs: { ...DEFAULT_INPUTS, ...sc.inputs },
      constants: cloneConstants(sc.constants ?? get().globalConstants),
      mode: 'bound',
      activeScenarioId: id,
    })
    return true
  },

  openDraft: () => {
    const d = get().draftInputs
    set({
      inputs: d ? { ...DEFAULT_INPUTS, ...d } : { ...DEFAULT_INPUTS },
      constants: cloneConstants(get().draftConstants ?? get().globalConstants),
      mode: 'draft',
      activeScenarioId: null,
    })
  },

  saveDraftAsScenario: (name) => {
    const { inputs, constants } = get()
    const scenario: Scenario = {
      id: newId(),
      name: name.trim() || 'Namnlöst',
      savedAt: nowISO(),
      inputs,
      constants: cloneConstants(constants),
    }
    const scenarios = [...get().scenarios, scenario]
    set({ scenarios, mode: 'bound', activeScenarioId: scenario.id, draftInputs: null, draftConstants: null })
    persist(storage.saveScenarios(scenarios))
    storage.clearDraft()
    storage.clearDraftConstants()
    return scenario.id
  },

  renameScenario: (id, name) => {
    const scenarios = get().scenarios.map((s) => (s.id === id ? { ...s, name } : s))
    set({ scenarios })
    persist(storage.saveScenarios(scenarios))
  },

  duplicateScenario: (id, name) => {
    const s = get().scenarios.find((x) => x.id === id)
    if (!s) return null
    const copy: Scenario = {
      id: newId(),
      name: name?.trim() || s.name,
      savedAt: nowISO(),
      inputs: { ...s.inputs },
      // A scenario without its own constants follows the global ones. Keep it that
      // way: writing today's globals into the copy would silently freeze them.
      ...(s.constants ? { constants: cloneConstants(s.constants) } : {}),
    }
    const scenarios = [...get().scenarios, copy]
    set({ scenarios })
    persist(storage.saveScenarios(scenarios))
    return copy.id
  },

  deleteScenario: (id) => {
    const deleted = get().scenarios.find((s) => s.id === id)
    if (!deleted) return null
    const remaining = get().scenarios.filter((s) => s.id !== id)
    set({ scenarios: remaining })
    // saveScenarios is upsert-only (plan 43), so the removed row must be deleted
    // explicitly rather than inferred from its absence in the list.
    persist(storage.saveScenarios(remaining))
    persist(storage.deleteScenarios([id]))
    return { deleted }
  },

  // With a new id: the cloud remembers deleted ones and refuses them, so that a
  // device that was offline can't bring them back.
  restoreScenario: ({ deleted }) => {
    const back: Scenario = { ...deleted, id: newId() }
    const scenarios = [...get().scenarios, back]
    set({ scenarios })
    persist(storage.saveScenarios(scenarios))
    return back.id
  },

  // Without `constants` it follows the common settings (see duplicateScenario).
  addScenario: (name, inputs, constants) => {
    const scenario: Scenario = {
      id: newId(),
      name: name.trim(),
      savedAt: nowISO(),
      inputs: { ...inputs },
      ...(constants ? { constants: cloneConstants(constants) } : {}),
    }
    const scenarios = [...get().scenarios, scenario]
    set({ scenarios })
    persist(storage.saveScenarios(scenarios))
    return scenario.id
  },

  discardDraft: () => {
    set({ draftInputs: null, draftConstants: null })
    storage.clearDraft()
    storage.clearDraftConstants()
  },

  restoreDraft: (inputs, constants) => {
    set({ draftInputs: inputs, draftConstants: constants })
    persist(storage.saveDraft(inputs))
    if (constants) persist(storage.saveDraftConstants(constants))
  },

  // Persist only — label edits + adding a (zero) item must NOT touch
  // driftkostnad (matches legacy: add/label → saveDriftItems, no apply).
  setDriftItems: (items) => {
    set({ driftItems: items })
    persist(storage.saveDriftItems(items))
  },

  // Apply — amount edits + removes write the monthly sum into driftkostnad
  // (incl. 0, so clearing items doesn't leave a stale value).
  applyDriftItems: (items) => {
    set({ driftItems: items })
    persist(storage.saveDriftItems(items))
    get().setField('driftkostnad', sumAmounts(items))
  },

  setDriftYearly: (yearly) => {
    set({ driftYearly: yearly })
    storage.saveDriftYearly(yearly)
  },

  setSavingsItems: (items) => {
    set({ savingsItems: items })
    persist(storage.saveSavingsItems(items))
  },
}))
