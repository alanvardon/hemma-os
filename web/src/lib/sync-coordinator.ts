import { PersistenceError, toPersistenceError, type PersistenceErrorCategory } from './persistence-error'

export interface KeyValueStorage {
  readonly length: number
  clear(): void
  getItem(key: string): string | null
  key(index: number): string | null
  removeItem(key: string): void
  setItem(key: string, value: string): void
}

export interface SyncIdentity {
  userId: string
  householdId: string
}

export type SyncOperationKind = 'upsert' | 'delete'
export type SyncOperationState = 'pending' | 'failed'
export type ServerRevision = number | null
export type RevisionMap = Record<string, ServerRevision>

export interface ReplayResult {
  /** Server revisions after the acknowledged transaction, keyed as table:id. */
  revisions?: RevisionMap
}

export interface SyncOperation {
  version: 1 | 2
  id: string
  operation: SyncOperationKind
  resource: string
  payload: unknown
  entityIds: string[]
  userId: string
  householdId: string
  localRevision: number
  createdAt: string
  state: SyncOperationState
  attempts: number
  lastErrorCategory?: PersistenceErrorCategory
  /** Missing on Plan 97 entries. Those are retained as visible conflicts. */
  expectedRevisions?: RevisionMap
  /** Current server revisions returned with an optimistic-lock conflict. */
  conflictRevisions?: RevisionMap
}

export type SyncSaveState = 'idle' | 'saving' | 'saved' | 'waiting' | 'failed'

export interface SyncStatus {
  state: SyncSaveState
  pending: number
}

export interface MutationInput {
  resource: string
  operation: SyncOperationKind
  payload: unknown
  entityIds: string[]
  expectedRevisions?: RevisionMap
  /** Runs only after the operation is durably queued, before foreground replay. */
  applyLocal?: (operation: SyncOperation) => void
}

type ReplayHandler = (operation: SyncOperation) => Promise<ReplayResult | void>
type ReplayValidator = (operation: SyncOperation) => boolean

interface CoordinatorAdapters {
  storage: KeyValueStorage
  now?: () => string
  createId?: () => string
  publishStatus?: (status: SyncStatus) => void
}

const ROOT = 'hemma-sync-v1'
const OUTBOX = 'outbox'
const QUARANTINE = 'quarantine'
const REVISIONS = 'revisions'

function validIdentity(identity: SyncIdentity | null): identity is SyncIdentity {
  return !!identity?.userId && !!identity.householdId
}

function validOperation(raw: unknown): raw is SyncOperation {
  if (!raw || typeof raw !== 'object') return false
  const op = raw as Partial<SyncOperation>
  return (op.version === 1 || op.version === 2)
    && typeof op.id === 'string' && !!op.id
    && (op.operation === 'upsert' || op.operation === 'delete')
    && typeof op.resource === 'string' && !!op.resource
    && Array.isArray(op.entityIds) && op.entityIds.every((id) => typeof id === 'string')
    && typeof op.userId === 'string' && !!op.userId
    && typeof op.householdId === 'string' && !!op.householdId
    && typeof op.localRevision === 'number' && Number.isSafeInteger(op.localRevision) && op.localRevision > 0
    && typeof op.createdAt === 'string' && !!op.createdAt
    && (op.state === 'pending' || op.state === 'failed')
    && typeof op.attempts === 'number' && Number.isSafeInteger(op.attempts) && op.attempts >= 0
    && (op.expectedRevisions === undefined || validRevisionMap(op.expectedRevisions))
    && (op.conflictRevisions === undefined || validRevisionMap(op.conflictRevisions))
}

function validRevisionMap(raw: unknown): raw is RevisionMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  return Object.entries(raw).every(([key, revision]) => !!key
    && (revision === null || (typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0)))
}

function conflictRevisionMap(error: unknown): RevisionMap | undefined {
  if (!error || typeof error !== 'object') return undefined
  const raw = (error as { currentRevisions?: unknown }).currentRevisions
  return validRevisionMap(raw) ? raw : undefined
}

// The revisions this save can have produced itself: a save raises a row by exactly
// one, and a seed only adds rows. An import or a bank change that was already done
// is answered with today's revision, which may be the partner's. Taking that over
// would let the next edit overwrite a change nobody here has seen. Left out, the
// next edit becomes a conflict instead, and the user chooses.
function ownRevisions(operation: SyncOperation, revisions: unknown): RevisionMap {
  if (!validRevisionMap(revisions)) return {}
  const seed = (operation.payload as { seed?: unknown } | null)?.seed === true
  return Object.fromEntries(Object.entries(revisions).filter(([key, revision]) => {
    const before = seed ? null : operation.expectedRevisions?.[key]
    return revision === null || revision === (before ?? 0) + 1
  }))
}

function permanent(category: PersistenceErrorCategory): boolean {
  return category === 'validation' || category === 'conflict'
}

export function createSyncCoordinator(adapters: CoordinatorAdapters) {
  const { storage } = adapters
  const handlers = new Map<string, ReplayHandler>()
  const validators = new Map<string, ReplayValidator>()
  const changeCounts = new Map<string, number>()
  let identity: SyncIdentity | null = null
  let fallbackSequence = 0
  let replayInFlight: Promise<void> | null = null
  let mutationsPaused = false

  const now = adapters.now ?? (() => new Date().toISOString())
  const createId = adapters.createId ?? (() => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
    fallbackSequence += 1
    return `sync-${Date.now()}-${fallbackSequence}`
  })
  const publishStatus = adapters.publishStatus ?? (() => undefined)

  function namespacePrefix(target: SyncIdentity = requireIdentity()): string {
    return `${ROOT}:${encodeURIComponent(target.userId)}:${encodeURIComponent(target.householdId)}:`
  }

  function requireIdentity(): SyncIdentity {
    if (!validIdentity(identity)) throw new Error('Sync identity is not active')
    return identity
  }

  function scopedStorageKey(base: string): string {
    return namespacePrefix() + base
  }

  function captureScope() {
    const captured = { ...requireIdentity() }
    const prefix = namespacePrefix(captured)
    return {
      identity: captured,
      isActive: () => identityMatches(captured),
      read: (base: string): string | null => {
        try { return storage.getItem(prefix + base) } catch { return null }
      },
      write: (base: string, value: string): void => { storage.setItem(prefix + base, value) },
      remove: (base: string): void => { storage.removeItem(prefix + base) },
    }
  }

  function outboxStorageKey(): string { return scopedStorageKey(OUTBOX) }
  function quarantineStorageKey(): string { return scopedStorageKey(QUARANTINE) }
  function revisionsStorageKey(): string { return scopedStorageKey(REVISIONS) }

  function readScoped(base: string): string | null {
    if (!validIdentity(identity)) return null
    try { return storage.getItem(scopedStorageKey(base)) } catch { return null }
  }

  function writeScoped(base: string, value: string): void {
    requireIdentity()
    storage.setItem(scopedStorageKey(base), value)
  }

  function removeScoped(base: string): void {
    if (!validIdentity(identity)) return
    storage.removeItem(scopedStorageKey(base))
  }

  function quarantineMalformed(malformed: unknown[]): boolean {
    if (!malformed.length) return true
    let current: unknown[] = []
    try {
      const raw = storage.getItem(quarantineStorageKey())
      const parsed = raw ? JSON.parse(raw) : []
      if (Array.isArray(parsed)) current = parsed
    } catch { /* replace an unreadable quarantine */ }
    try {
      storage.setItem(quarantineStorageKey(), JSON.stringify([...current, ...malformed]))
      return true
    } catch {
      publishStatus({ state: 'failed', pending: 0 })
      return false
    }
  }

  function getOutbox(): SyncOperation[] {
    if (!validIdentity(identity)) return []
    let parsed: unknown
    let raw: string | null = null
    try {
      raw = storage.getItem(outboxStorageKey())
      parsed = raw ? JSON.parse(raw) : []
    } catch {
      if (!quarantineMalformed([{ raw, reason: 'invalid-json' }])) return []
      storage.setItem(outboxStorageKey(), '[]')
      return []
    }
    if (!Array.isArray(parsed)) {
      if (!quarantineMalformed([parsed])) return []
      storage.setItem(outboxStorageKey(), '[]')
      return []
    }
    const valid: SyncOperation[] = []
    const malformed: unknown[] = []
    const active = requireIdentity()
    for (const entry of parsed) {
      if (validOperation(entry)
        && entry.userId === active.userId
        && entry.householdId === active.householdId) valid.push(entry)
      else malformed.push(entry)
    }
    if (malformed.length) {
      // Never discard evidence unless it was first copied durably into the
      // namespace quarantine. Quota/private-mode failures block replay until
      // quarantine storage becomes writable again.
      if (!quarantineMalformed(malformed)) return []
      storage.setItem(outboxStorageKey(), JSON.stringify(valid))
    }
    return valid
  }

  function writeOutbox(entries: SyncOperation[]): void {
    storage.setItem(outboxStorageKey(), JSON.stringify(entries))
  }

  function pendingCount(): number {
    return getOutbox().length
  }

  function emit(state: SyncSaveState): void {
    publishStatus({ state, pending: pendingCount() })
  }

  function register(resource: string, handler: ReplayHandler, validator?: ReplayValidator): () => void {
    handlers.set(resource, handler)
    if (validator) validators.set(resource, validator)
    return () => {
      if (handlers.get(resource) === handler) handlers.delete(resource)
      if (validators.get(resource) === validator) validators.delete(resource)
    }
  }

  function activate(nextIdentity: SyncIdentity): void {
    if (!validIdentity(nextIdentity)) throw new Error('A user and household are required for sync')
    identity = { ...nextIdentity }
  }

  function quarantineActive(): void {
    identity = null
  }

  function getActiveIdentity(): SyncIdentity | null {
    return validIdentity(identity) ? { ...identity } : null
  }

  function isDirty(resource: string): boolean {
    return getOutbox().some((operation) => operation.resource === resource)
  }

  /**
   * How many local changes of `resource` have been accepted since the page
   * loaded, saved or not. A read compares it before and after its request:
   * `isDirty` is false again once a change is saved, but the answer to a request
   * sent earlier can still lack that change. Only for comparing; never stored,
   * so changes in another tab are not counted.
   */
  function changeCount(resource: string): number {
    return changeCounts.get(resource) ?? 0
  }

  function getRevisions(): RevisionMap {
    if (!validIdentity(identity)) return {}
    try {
      const raw = storage.getItem(revisionsStorageKey())
      const parsed = raw ? JSON.parse(raw) : {}
      return validRevisionMap(parsed) ? parsed : {}
    } catch { return {} }
  }

  function getRevision(key: string): ServerRevision {
    return getRevisions()[key] ?? null
  }

  /**
   * The revisions of many keys, null when unknown. Reads the saved map once: it
   * holds every row of the household, so reading it per key takes seconds for a
   * long list.
   */
  function getRevisionsFor(keys: string[]): RevisionMap {
    const revisions = getRevisions()
    return Object.fromEntries(keys.map((key) => [key, revisions[key] ?? null]))
  }

  function recordRevisions(revisions: RevisionMap): void {
    if (!validRevisionMap(revisions)) throw new Error('Invalid server revision map')
    const merged = { ...getRevisions() }
    for (const [key, revision] of Object.entries(revisions)) {
      if (revision === null) delete merged[key]
      else merged[key] = revision
    }
    storage.setItem(revisionsStorageKey(), JSON.stringify(merged))
  }

  /** False when the device has no room for them. */
  function tryRecordRevisions(revisions: RevisionMap): boolean {
    if (!Object.keys(revisions).length) return true
    try { recordRevisions(revisions); return true } catch { return false }
  }

  function nextRevision(entries: SyncOperation[]): number {
    return entries.reduce((max, entry) => Math.max(max, entry.localRevision), 0) + 1
  }

  function identityMatches(expected: SyncIdentity): boolean {
    return validIdentity(identity)
      && identity.userId === expected.userId
      && identity.householdId === expected.householdId
  }

  async function attempt(operation: SyncOperation): Promise<boolean> {
    const active = requireIdentity()
    if (operation.userId !== active.userId || operation.householdId !== active.householdId) return false
    const handler = handlers.get(operation.resource)
    if (!handler) return false
    try {
      const result = await handler(operation)
      // Membership/session changes can happen while a request is in flight.
      // Never touch the new namespace or continue replay under it. Leaving the
      // old operation queued is safe because every registered replay is
      // required to be idempotent.
      if (!identityMatches(active)) {
        emit('waiting')
        return false
      }
      const acknowledged = ownRevisions(operation, result?.revisions)
      const recorded = tryRecordRevisions(acknowledged)
      // Rewrite later operations before removing this one. If the response was
      // lost, the durable server receipt returns the same revisions and this
      // transformation is safely repeated after a restart.
      const remaining = getOutbox()
        .filter((entry) => entry.id !== operation.id)
        .map((entry): SyncOperation => {
          if (entry.localRevision <= operation.localRevision || !entry.expectedRevisions) return entry
          let changed = false
          const expectedRevisions = { ...entry.expectedRevisions }
          for (const [key, revision] of Object.entries(acknowledged)) {
            if (!Object.prototype.hasOwnProperty.call(expectedRevisions, key)) continue
            expectedRevisions[key] = revision
            changed = true
          }
          return changed ? { ...entry, expectedRevisions } : entry
        })
      writeOutbox(remaining)
      // On a full device the finished save has now made room. If the revisions
      // still don't fit, the next edit of these rows becomes a conflict. Keeping
      // the save in the queue instead would block every later one.
      if (!recorded) tryRecordRevisions(acknowledged)
      emit(remaining.length ? 'waiting' : 'saved')
      return true
    } catch (error) {
      const persistenceError = toPersistenceError(error)
      const currentRevisions = conflictRevisionMap(error)
      const entries = getOutbox().map((entry): SyncOperation => entry.id === operation.id
        ? {
            ...entry,
            attempts: entry.attempts + 1,
            state: permanent(persistenceError.category) ? 'failed' : 'pending',
            lastErrorCategory: persistenceError.category,
            ...(currentRevisions ? { conflictRevisions: currentRevisions } : {}),
          }
        : entry)
      writeOutbox(entries)
      emit(persistenceError.category === 'offline' || persistenceError.category === 'auth' ? 'waiting' : 'failed')
      throw persistenceError
    }
  }

  async function mutateBatch(inputs: MutationInput[]): Promise<void> {
    if (!inputs.length) return
    if (mutationsPaused) throw new PersistenceError('auth')
    const active = requireIdentity()
    const entries = getOutbox()
    let revision = nextRevision(entries)
    const operations = inputs.map((input): SyncOperation => ({
      version: 2,
      id: createId(),
      operation: input.operation,
      resource: input.resource,
      payload: input.payload,
      entityIds: input.entityIds.filter((id) => typeof id === 'string' && !!id),
      userId: active.userId,
      householdId: active.householdId,
      localRevision: revision++,
      createdAt: now(),
      state: 'pending',
      attempts: 0,
      expectedRevisions: input.expectedRevisions ? { ...input.expectedRevisions } : {},
    }))
    let queued = false
    try {
      // Journal the complete logical batch before the first cloud request.
      writeOutbox([...entries, ...operations])
      queued = true
      for (const { resource } of operations) changeCounts.set(resource, changeCount(resource) + 1)
      inputs.forEach((input, index) => input.applyLocal?.(operations[index]))
    } catch (error) {
      emit('failed')
      throw new PersistenceError(toPersistenceError(error).category, { queued })
    }
    await replay()
    const operationIds = new Set(operations.map((operation) => operation.id))
    // An identity-activation replay can be completing while this mutation is
    // appended. If that pass observed the old empty queue, start one fresh
    // pass instead of reporting the newly journaled operation as unknown.
    if (getOutbox().some((entry) => operationIds.has(entry.id) && entry.state === 'pending' && entry.attempts === 0)) {
      await replay()
    }
    const retained = getOutbox().find((entry) => operationIds.has(entry.id))
    if (retained) {
      const blocker = getOutbox()
        .filter((entry) => entry.localRevision <= retained.localRevision)
        .sort((a, b) => a.localRevision - b.localRevision || a.id.localeCompare(b.id))[0]
      throw new PersistenceError(blocker?.lastErrorCategory ?? retained.lastErrorCategory ?? 'unknown', { queued: true })
    }
  }

  async function mutate(input: MutationInput): Promise<void> {
    await mutateBatch([input])
  }

  function discardMalformedOperation(operation: SyncOperation, reason: string): boolean {
    if (!quarantineMalformed([{ ...operation, quarantineReason: reason }])) return false
    writeOutbox(getOutbox().filter((entry) => entry.id !== operation.id))
    return true
  }

  async function replayNow(): Promise<void> {
    const active = requireIdentity()
    while (identityMatches(active)) {
      const ordered = getOutbox()
        .filter((operation) => operation.userId === active.userId && operation.householdId === active.householdId)
        .sort((a, b) => a.localRevision - b.localRevision || a.id.localeCompare(b.id))
      let progressed = false
      for (const operation of ordered) {
        if (operation.state === 'failed') continue
        if (!handlers.has(operation.resource)) {
          if (!discardMalformedOperation(operation, 'unknown-resource')) return
          progressed = true
          continue
        }
        const validator = validators.get(operation.resource)
        if (validator && !validator(operation)) {
          if (!discardMalformedOperation(operation, 'malformed-payload')) return
          progressed = true
          continue
        }
        emit('saving')
        try {
          const completed = await attempt(operation)
          if (!completed || !identityMatches(active)) return
          progressed = true
          // Acknowledgement may have advanced revision preconditions on later
          // entries. Re-read the durable queue before dispatching the next one.
          break
        } catch (error) {
          const category = toPersistenceError(error).category
          if (!permanent(category)) return
          progressed = true
        }
      }
      // Recompute after the pass so operations appended while a request was in
      // flight are drained in the same serialized namespace queue.
      const pending = getOutbox().some((operation) => operation.state === 'pending' && handlers.has(operation.resource))
      if (!progressed || !pending) return
    }
  }

  function replay(): Promise<void> {
    if (!validIdentity(identity)) return Promise.resolve()
    if (replayInFlight) return replayInFlight
    const active = replayNow()
    replayInFlight = active
    void active.finally(() => { if (replayInFlight === active) replayInFlight = null })
    return active
  }

  function waitForIdle(): Promise<void> {
    return replayInFlight ?? Promise.resolve()
  }

  function pauseMutations(): void {
    mutationsPaused = true
  }

  function resumeMutations(): void {
    mutationsPaused = false
  }

  function retryFailed(): Promise<void> {
    const entries = getOutbox().map((entry): SyncOperation => ({ ...entry, state: 'pending' }))
    writeOutbox(entries)
    return replay()
  }

  function discardFailed(): number {
    const entries = getOutbox()
    const remaining = entries.filter((entry) => entry.state !== 'failed')
    const removed = entries.length - remaining.length
    writeOutbox(remaining)
    emit(remaining.length ? 'waiting' : 'idle')
    return removed
  }

  /**
   * Drop exactly one queued operation, leaving every other entry (including
   * later edits of the same entity) untouched. For a write the caller has
   * already reported as failed and must not replay behind the user's back.
   */
  function discardOperation(operationId: string): boolean {
    const entries = getOutbox()
    const remaining = entries.filter((entry) => entry.id !== operationId)
    if (remaining.length === entries.length) return false
    writeOutbox(remaining)
    emit(remaining.length ? 'waiting' : 'idle')
    return true
  }

  function conflictChain(operationId: string): Set<string> {
    const ordered = getOutbox().slice().sort((a, b) => a.localRevision - b.localRevision || a.id.localeCompare(b.id))
    const start = ordered.find((entry) => entry.id === operationId)
    if (!start) return new Set()
    const expectedKeys = Object.keys(start.expectedRevisions ?? {})
    // A Plan 97 operation has no trusted expected revision. Once its handler
    // reads the server state and surfaces the mandatory conflict, those
    // returned keys safely identify its connected newer operations.
    const keys = new Set(expectedKeys.length ? expectedKeys : Object.keys(start.conflictRevisions ?? {}))
    const ids = new Set([start.id])
    for (const entry of ordered) {
      if (entry.localRevision <= start.localRevision) continue
      const entryKeys = Object.keys(entry.expectedRevisions ?? {})
      if (!entryKeys.some((key) => keys.has(key))) continue
      ids.add(entry.id)
      entryKeys.forEach((key) => keys.add(key))
    }
    return ids
  }

  function reloadConflict(operationId: string): number {
    const ids = conflictChain(operationId)
    if (!ids.size) return 0
    writeOutbox(getOutbox().filter((entry) => !ids.has(entry.id)))
    emit(pendingCount() ? 'waiting' : 'idle')
    return ids.size
  }

  async function keepConflict(operationId: string): Promise<void> {
    const entries = getOutbox()
    const conflict = entries.find((entry) => entry.id === operationId)
    if (!conflict || conflict.lastErrorCategory !== 'conflict' || !conflict.conflictRevisions) return
    const chain = conflictChain(operationId)
    const revisionlessLegacy = conflict.expectedRevisions === undefined
    const expectedRevisions = { ...(conflict.expectedRevisions ?? {}) }
    for (const [key, revision] of Object.entries(conflict.conflictRevisions)) {
      if (revisionlessLegacy || Object.prototype.hasOwnProperty.call(expectedRevisions, key)) expectedRevisions[key] = revision
    }
    writeOutbox(entries.map((entry): SyncOperation => {
      if (entry.id === operationId) {
        return { ...entry, expectedRevisions, conflictRevisions: undefined, lastErrorCategory: undefined, state: 'pending' }
      }
      // Later local edits on the same entity were attempted only after the
      // stale base failed, so reactivate them as one user choice. Each prior
      // acknowledgement rewrites the next operation's expected revision.
      if (chain.has(entry.id)) {
        return { ...entry, conflictRevisions: undefined, lastErrorCategory: undefined, state: 'pending' }
      }
      return entry
    }))
    await replay()
  }

  function getConflicts(): SyncOperation[] {
    return getOutbox().filter((entry) => entry.state === 'failed' && entry.lastErrorCategory === 'conflict')
  }

  function removeNamespace(target: SyncIdentity): void {
    if (!validIdentity(target)) return
    const prefix = namespacePrefix(target)
    const keys: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key?.startsWith(prefix)) keys.push(key)
    }
    for (const key of keys) storage.removeItem(key)
  }

  function removeUserNamespaces(userId: string): void {
    if (!userId) return
    const prefix = `${ROOT}:${encodeURIComponent(userId)}:`
    const keys: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key?.startsWith(prefix)) keys.push(key)
    }
    for (const key of keys) storage.removeItem(key)
  }

  function removeActiveNamespace(): void {
    const active = getActiveIdentity()
    if (active) removeNamespace(active)
  }

  return {
    activate,
    quarantineActive,
    getActiveIdentity,
    register,
    mutate,
    mutateBatch,
    replay,
    waitForIdle,
    pauseMutations,
    resumeMutations,
    retryFailed,
    discardFailed,
    discardOperation,
    reloadConflict,
    keepConflict,
    getConflicts,
    isDirty,
    changeCount,
    getRevision,
    getRevisionsFor,
    recordRevisions,
    getOutbox,
    readScoped,
    writeScoped,
    removeScoped,
    scopedStorageKey,
    captureScope,
    outboxStorageKey,
    quarantineStorageKey,
    revisionsStorageKey,
    removeActiveNamespace,
    removeNamespace,
    removeUserNamespaces,
  }
}
