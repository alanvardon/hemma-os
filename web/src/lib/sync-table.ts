import { supabase } from './supabase'
import { syncCoordinator, type SyncScope } from './sync'
import { PersistenceError } from './persistence-error'
import type { MutationInput, SyncOperation } from './sync-coordinator'
import { expectedRevisions, receiptRpc, rejectLegacyRowOperation, revisionKey, syncRpcResult } from './sync-rpc'

interface TablePayload {
  rows?: Record<string, unknown>[]
  ids?: string[]
  seed?: boolean
}

const TOMBSTONE_TOOL = 'sync-tombstones-v1'
const TOMBSTONE_CACHE = 'sync-tombstones-cache-v1'
interface TombstoneLedger { version: 1; resources: Record<string, Record<string, string>> }

function parseLedger(raw: unknown): TombstoneLedger | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<TombstoneLedger>
  if (value.version !== 1 || !value.resources || typeof value.resources !== 'object') return null
  return value as TombstoneLedger
}

function cachedLedger(scope: SyncScope): TombstoneLedger | null {
  try {
    const raw = scope.read(TOMBSTONE_CACHE)
    return raw ? parseLedger(JSON.parse(raw)) : null
  } catch { return null }
}

export function cachedTombstoneIds(scope: SyncScope, resource: string): Set<string> {
  return new Set(Object.keys(cachedLedger(scope)?.resources?.[resource] ?? {}))
}

/**
 * Requests for the deletion list that are in progress, by user and household. A
 * page reads many tables at once and each needs the list, so they share the
 * request, never the result: a read that starts after an answer asks again.
 * Joining a request that is already on its way is safe. The caller's rows are
 * fetched now, and readTable notices this device's own deletions by itself.
 */
const ledgersInFlight = new Map<string, Promise<TombstoneLedger | null>>()

/** The deletion list, also saved on the device; null when it could not be read. */
async function fetchLedger(scope: SyncScope): Promise<TombstoneLedger | null> {
  const { data, error } = await supabase.from('tool_state').select('data').eq('tool', TOMBSTONE_TOOL).maybeSingle()
  if (!scope.isActive() || error) return null
  const ledger = data ? parseLedger((data as { data?: unknown }).data) : { version: 1 as const, resources: {} }
  if (!ledger) return null
  try { scope.write(TOMBSTONE_CACHE, JSON.stringify(ledger)) } catch { /* best effort */ }
  return ledger
}

function sharedLedger(scope: SyncScope): Promise<TombstoneLedger | null> {
  const key = JSON.stringify([scope.identity.userId, scope.identity.householdId])
  const running = ledgersInFlight.get(key)
  if (running) return running
  const request = fetchLedger(scope)
  ledgersInFlight.set(key, request)
  const settled = () => { ledgersInFlight.delete(key) }
  request.then(settled, settled)
  return request
}

export async function loadTombstoneIds(scope: SyncScope, resource: string): Promise<Set<string>> {
  // Never start a request for others to join on behalf of a household that is not active.
  const ledger = scope.isActive() ? await sharedLedger(scope) : null
  if (!ledger || !scope.isActive()) return cachedTombstoneIds(scope, resource)
  return new Set(Object.keys(ledger.resources[resource] ?? {}))
}

export function withoutTombstones<T extends { id?: string }>(rows: T[], ids: Set<string>): T[] {
  return rows.filter((row) => !row.id || !ids.has(String(row.id)))
}

export function registerTableSync(resource: string, table: string): void {
  syncCoordinator.register(resource, async (operation) => {
    const payload = operation.payload as TablePayload
    await rejectLegacyRowOperation(operation, resource)
    if (operation.operation === 'upsert') {
      if (!Array.isArray(payload?.rows)) throw { status: 400, message: 'Malformed row upsert' }
      if (!payload.rows.length) return
      const { data, error } = await receiptRpc('sync_apply_rows', {
        p_operation_id: operation.id,
        p_resource: resource,
        p_rows: payload.rows,
        p_expected_revisions: operation.expectedRevisions,
        p_seed: payload.seed === true,
      })
      if (error) throw error
      return syncRpcResult(data)
    }
    if (!Array.isArray(payload?.ids) || !payload.ids.every((id) => typeof id === 'string')) {
      throw { status: 400, message: 'Malformed row delete' }
    }
    if (!payload.ids.length) return
    if (table !== resource) throw { status: 500, message: 'Sync resource/table mismatch' }
    const { data, error } = await receiptRpc('sync_delete_rows', {
      p_operation_id: operation.id,
      p_resource: resource,
      p_ids: payload.ids,
      p_expected_revisions: operation.expectedRevisions,
    })
    if (error) throw error
    return syncRpcResult(data)
  }, (operation) => {
    const payload = operation.payload as TablePayload
    if (operation.operation === 'upsert') {
      if (!Array.isArray(payload?.rows) || !payload.rows.every((row) => !!row && typeof row === 'object'
        && typeof row.id === 'string' && !!row.id)
        || (payload.seed !== undefined && typeof payload.seed !== 'boolean')) return false
      const rowIds = payload.rows.map((row) => String(row.id))
      return rowIds.length === operation.entityIds.length && rowIds.every((id, index) => id === operation.entityIds[index])
    }
    return Array.isArray(payload?.ids) && payload.ids.every((id) => typeof id === 'string' && !!id)
      && payload.ids.length === operation.entityIds.length
      && payload.ids.every((id, index) => id === operation.entityIds[index])
  })
}

/** The most rows or ids the server takes in one call. */
const CALL_LIMIT = 1000
/**
 * A longer list is sent in parts of half that, so a row may average 10 kB before
 * a part reaches the server's other limit, 5 MB.
 */
const PART_SIZE = 500

/**
 * The operations for a list of `count` rows: one, or several when it is too long
 * for one call. `applyLocal` runs once, when all of them are queued. If sending
 * stops half-way, the rest are still queued and this device shows every row.
 */
function inParts(
  count: number,
  part: (start: number, end: number) => Omit<MutationInput, 'applyLocal'>,
  applyLocal: (operations: SyncOperation[]) => void,
): MutationInput[] {
  const size = count > CALL_LIMIT ? PART_SIZE : count
  const parts: Omit<MutationInput, 'applyLocal'>[] = []
  for (let start = 0; start < count; start += size) parts.push(part(start, Math.min(start + size, count)))
  // The server refuses the same row twice in one call. In two parts it would save both.
  if (parts.length > 1 && new Set(parts.flatMap(({ entityIds }) => entityIds)).size !== count) {
    throw new PersistenceError('validation')
  }
  const queued: SyncOperation[] = []
  return parts.map((input) => ({
    ...input,
    applyLocal: (operation) => { if (queued.push(operation) === parts.length) applyLocal(queued) },
  }))
}

/**
 * The operations that import `rows`, for one `mutateBatch` with the other lists
 * of the import. The server leaves a row that it already has as it is.
 */
export function seedRows(resource: string, rows: Record<string, unknown>[], applyLocal: () => void): MutationInput[] {
  return inParts(rows.length, (start, end) => {
    const part = rows.slice(start, end)
    const entityIds = part.map((row) => String(row.id))
    return {
      resource,
      operation: 'upsert',
      payload: { rows: part, seed: true },
      entityIds,
      expectedRevisions: Object.fromEntries(entityIds.map((id) => [revisionKey(resource, id), null])),
    }
  }, applyLocal)
}

export async function queueTableUpsert(
  resource: string,
  rows: Record<string, unknown>[],
  entityIds: string[],
  applyLocal: () => void,
): Promise<void> {
  if (!rows.length) { applyLocal(); return }
  await syncCoordinator.mutateBatch(inParts(rows.length, (start, end) => {
    const ids = entityIds.slice(start, end)
    return {
      resource,
      operation: 'upsert',
      payload: { rows: rows.slice(start, end) },
      entityIds: ids,
      expectedRevisions: expectedRevisions(resource, ids),
    }
  }, applyLocal))
}

/** `applyLocal` gets the queued operations, for a caller that takes a failed delete back. */
export async function queueTableDelete(
  resource: string,
  ids: string[],
  applyLocal: (operations: SyncOperation[]) => void,
): Promise<void> {
  const clean = ids.filter(Boolean)
  if (!clean.length) return
  await syncCoordinator.mutateBatch(inParts(clean.length, (start, end) => {
    const part = clean.slice(start, end)
    return {
      resource,
      operation: 'delete',
      payload: { ids: part },
      entityIds: part,
      expectedRevisions: expectedRevisions(resource, part),
    }
  }, applyLocal))
}
