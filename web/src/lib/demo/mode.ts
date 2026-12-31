/* mode.ts — demo mode: the whole app on fictional data, for showing it to others.

   While it is on, nothing real can be seen, sent or changed:
   - `localStorage` is replaced by a copy in memory, so no page reads the
     household's cached data and nothing the demo writes stays on the device.
   - `lib/supabase.ts` answers from memory (backend.ts) instead of the network.

   Both happen while modules load, so main.tsx must import this file before
   everything else, and it may import nothing itself. Switching reloads the page;
   that is also what empties every store. The choice is remembered on the device
   until it is turned off, so opening the app again during a demo never shows the
   real figures. */

const FLAG_KEY = 'hemma-demo-mode'
/** Choices about the screen, not the household: the real ones are used and kept. */
const SHARED_KEYS: readonly string[] = ['bostadskalkyl_theme', 'hemma_lang']

/** An empty storage in memory, except that SHARED_KEYS go to `real`. */
export function createDemoStorage(real: Storage): Storage {
  const rows = new Map<string, string>()
  const shared = (key: string) => SHARED_KEYS.includes(key)
  return {
    get length() { return rows.size },
    key: (index) => [...rows.keys()][index] ?? null,
    getItem: (key) => shared(key) ? real.getItem(key) : rows.get(String(key)) ?? null,
    setItem: (key, value) => { if (shared(key)) real.setItem(key, value); else rows.set(String(key), String(value)) },
    removeItem: (key) => { if (shared(key)) real.removeItem(key); else rows.delete(String(key)) },
    clear: () => rows.clear(),
  }
}

let real: Storage | null = null

function start(): boolean {
  if (typeof window === 'undefined') return false
  try {
    real = window.localStorage
    if (!real || real.getItem(FLAG_KEY) !== '1') return false
  } catch { return false } // no storage at all: nothing to remember the choice in
  const demo = createDemoStorage(real)
  Object.defineProperty(window, 'localStorage', { configurable: true, value: demo })
  // Better no app than real figures in a demo.
  if (localStorage !== demo) throw new Error('Demo mode could not replace localStorage')
  return true
}

/** Fixed for as long as the page is open. */
export const demoMode: boolean = start()

/** Remembers the choice and starts the app over on the first page. Throws when
    the device can't store it, and then nothing changes. */
export function setDemoMode(on: boolean): void {
  if (!real) throw new Error('No storage for demo mode')
  if (on) real.setItem(FLAG_KEY, '1')
  else real.removeItem(FLAG_KEY)
  // Not by assigning the hash: the router would open the page before the reload.
  window.history.replaceState(null, '', '#/')
  window.location.reload()
}
