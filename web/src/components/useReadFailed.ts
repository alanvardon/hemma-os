import { useSyncExternalStore } from 'react'
import { failedReads, subscribeFailedReads } from '../lib/read-status'

/** True while the last read of `resource` from the cloud failed (read-status.ts). */
export function useReadFailed(resource: string): boolean {
  return useSyncExternalStore(subscribeFailedReads, failedReads).has(resource)
}
