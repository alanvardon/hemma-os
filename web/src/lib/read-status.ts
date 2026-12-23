// read-status.ts — which resources could not be read from the cloud the last
// time (plan 204), so the app can say that what it shows may be old. In memory
// only. Made for `useSyncExternalStore(subscribeFailedReads, failedReads)`.
//
// It imports nothing at runtime: both sync.ts and cloud-read.ts depend on it.

import type { SyncIdentity } from './sync-coordinator'

export type ReadSource =
  | 'cloud' // complete and current
  | 'pending' // this device's own copy is the right one: it has changes the answer may lack
  | 'failed' // the cloud could not be read; this is the last saved copy

let failed: ReadonlySet<string> = new Set()
let owner = ''
const listeners = new Set<() => void>()

/** Replaced on every change and never edited, so React can compare snapshots. */
export function failedReads(): ReadonlySet<string> {
  return failed
}

export function subscribeFailedReads(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function publish(next: ReadonlySet<string>): void {
  failed = next
  for (const listener of listeners) listener()
}

/** 'pending' changes nothing: the cloud was not asked, or its answer was not used. */
export function reportRead(resource: string, source: ReadSource): void {
  if (source === 'pending' || failed.has(resource) === (source === 'failed')) return
  const next = new Set(failed)
  if (source === 'failed') next.add(resource)
  else next.delete(resource)
  publish(next)
}

/** Whose reads these are. A new user or household, or none, starts from nothing. */
export function setReadOwner(identity: SyncIdentity | null): void {
  const next = identity ? JSON.stringify([identity.userId, identity.householdId]) : ''
  if (next === owner) return
  owner = next
  if (failed.size) publish(new Set())
}
