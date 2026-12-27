import { useState } from 'react'

const KEY = 'hemma-explanations'

/** Whether the explanations are shown. Chosen per device; shown until turned off. */
export function useExplanations(): [shown: boolean, toggle: () => void] {
  const [shown, setShown] = useState(() => { try { return localStorage.getItem(KEY) !== 'off' } catch { return true } })
  const toggle = () => {
    try { if (shown) localStorage.setItem(KEY, 'off'); else localStorage.removeItem(KEY) } catch { /* for this visit only */ }
    setShown(!shown)
  }
  return [shown, toggle]
}
