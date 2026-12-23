import { supabase } from './supabase'
import { syncCoordinator, type SyncScope } from './sync'
import type { SyncOperation } from './sync-coordinator'
import { expectedRevisions, receiptRpc, rejectLegacyRowOperation, syncRpcResult } from './sync-rpc'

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

export async function queueTableUpsert(
  resource: string,
  rows: Record<string, unknown>[],
  entityIds: string[],
  applyLocal: () => void,
): Promise<void> {
  if (!rows.length) { applyLocal(); return }
  await syncCoordinator.mutate({
    resource,
    operation: 'upsert',
    payload: { rows },
    entityIds,
    expectedRevisions: expectedRevisions(resource, entityIds),
    applyLocal,
  })
}

export async function queueTableDelete(
  resource: string,
  ids: string[],
  applyLocal: (operation: SyncOperation) => void,
): Promise<void> {
  const clean = ids.filter(Boolean)
  if (!clean.length) return
  await syncCoordinator.mutate({
    resource,
    operation: 'delete',
    payload: { ids: clean },
    entityIds: clean,
    expectedRevisions: expectedRevisions(resource, clean),
    applyLocal,
  })
}
