/* lonevaxling-store.ts — persistence for Löneväxling. Phase 16g commit 2: the
   whole inputs object persists as one row in the shared tool_state table
   (tool = 'lonevaxling'), with a scoped cache and durable operation outbox.
   The persistence skeleton (cache, first-login import, load/save) lives in
   ./tool-store (createToolStateStore); only the `_merge` sanitizer and the key
   strings are tool-specific. Exported signatures unchanged, so Lonevaxling.tsx
   is untouched. */

import { stockholmYear } from './date'
import { defaultInputs, type LonevaxlingInputs } from './lonevaxling'
import { savedChurch } from './municipal-fees'
import { choiceFor } from './municipal-tax'
import { createToolStateStore } from './tool-store'

export const STORAGE_KEY = 'bostadskalkyl_lonevaxling_v1'

// Merge the saved finite numbers into a fresh defaults object — guards against
// schema drift / bad data. Returns null when nothing valid is present. Runs on
// cloud, cache and legacy blobs alike (idempotent).
function _merge(saved: unknown): LonevaxlingInputs | null {
  if (!saved || typeof saved !== 'object') return null
  const s = saved as Record<string, unknown>
  const d = defaultInputs()
  for (const k of Object.keys(d) as Array<keyof LonevaxlingInputs>) {
    const v = s[k]
    if (v === undefined) continue // absent legacy field → current default
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    ;(d as unknown as Record<string, number>)[k] = v
  }
  // The kommun's tax of this year, also when another year's was saved.
  return { ...d, ...choiceFor(stockholmYear(), { municipalTaxPct: d.municipalTaxPct, kommun: s.kommun }), ...savedChurch(s.church) }
}

const store = createToolStateStore<LonevaxlingInputs>({
  tool: 'lonevaxling',
  storageKey: STORAGE_KEY,
  cacheKey: 'bostadskalkyl_lonevaxling_cache_v1',
  importFlag: 'bostadskalkyl_lonevaxling_supabase_imported',
  merge: _merge,
})

// Read the persisted inputs. null = nothing stored yet (caller keeps defaults).
export const load = store.load
// Persist through the durable outbox; rejects until the cloud acknowledges.
export const save = store.save
