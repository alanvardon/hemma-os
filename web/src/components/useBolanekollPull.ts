import { useEffect, useRef, useState } from 'react'

export type PullStatus = 'idle' | 'loading' | 'error' | 'empty'

export interface Pull {
  status: PullStatus
  /** The fetched amount, waiting for the user to use or cancel it. */
  preview: number | null
  pull: () => void
  apply: () => void
  dismiss: () => void
}

/**
 * One "fetch from Bolånekoll" control: fetch, preview, then use or cancel.
 * `load` answers null when the read failed, and 0 or less when there is nothing
 * to fetch, so neither is ever written into a field.
 */
export function useBolanekollPull(load: () => Promise<number | null>, onUse: (amount: number) => void): Pull {
  const [status, setStatus] = useState<PullStatus>('idle')
  const [preview, setPreview] = useState<number | null>(null)
  // Discards a stale answer after a rapid re-click, a cancel or leaving the page.
  const requestRef = useRef(0)

  useEffect(() => {
    const requests = requestRef
    return () => { requests.current++ }
  }, [])

  const pull = async () => {
    const request = ++requestRef.current
    setStatus('loading')
    setPreview(null)
    let amount: number | null
    try {
      amount = await load()
    } catch {
      amount = null
    }
    if (request !== requestRef.current) return
    if (amount == null) { setStatus('error'); return }
    if (amount <= 0) { setStatus('empty'); return }
    setStatus('idle')
    setPreview(amount)
  }

  const apply = () => {
    if (preview == null) return
    onUse(preview)
    setPreview(null)
    setStatus('idle')
  }

  const dismiss = () => {
    requestRef.current++
    setPreview(null)
    setStatus('idle')
  }

  return { status, preview, pull: () => void pull(), apply, dismiss }
}
