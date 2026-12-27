import { useEffect, useRef, useState } from 'react'
import { parseScenarioRate } from './format'

/**
 * The rate in the what-if, before it is saved: `undefined` shows the saved one,
 * `null` is today's rate, and text is what the field holds.
 */
export type RateDraft = string | null | undefined

/** Two decimals and a comma, as numbers are written everywhere else. */
export const rateFixed = (rate: number) => rate.toFixed(2).replace('.', ',')
export const rateText = (rate: number) => (Number(rate.toFixed(2)) === rate ? rateFixed(rate) : String(rate).replace('.', ','))

interface Wanted {
  rate: number | null
  /** Today's rate, which is what no saved rate stands for. */
  today: number | null
  change: number
}

/**
 * The rate is saved for the household, so a movement only changes the draft.
 * `commit` saves it, and is safe to call from every event that can end a change:
 * without a new draft since the last time, it does nothing.
 */
export function useWhatIfRate({ saved, save }: {
  saved: number | null
  /** False when the rate isn't kept, neither in the cloud nor on this device. */
  save: (rate: number | null) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<RateDraft>(undefined)
  const [error, setError] = useState<'invalid' | 'failed' | null>(null)
  // Refs, because a release and the blur after it can come before a render.
  const uncommitted = useRef<string | null>(null)
  /** Goes up with each change: a save may finish after the value it was for. */
  const change = useRef(0)
  const latestSaved = useRef(saved)
  useEffect(() => { latestSaved.current = saved }, [saved])
  const wanted = useRef<Wanted | null>(null)
  const failed = useRef<Wanted | null>(null)
  const saving = useRef(false)
  const grabbed = useRef<{ draft: RateDraft; error: typeof error; uncommitted: string | null; failed: Wanted | null; change: number } | null>(null)

  function begin(next: RateDraft, text: string | null) {
    change.current++
    uncommitted.current = text
    failed.current = null
    setDraft(next)
    setError(null)
  }
  const move = (text: string) => begin(text, text)

  /** One at a time. What is chosen meanwhile is saved after it, and is never put back. */
  async function store(next: Wanted) {
    wanted.current = next
    if (saving.current) return
    saving.current = true
    try {
      while (wanted.current) {
        const now: Wanted = wanted.current
        wanted.current = null
        const same = now.rate === latestSaved.current || (latestSaved.current == null && now.rate === now.today)
        const kept = same || await save(now.rate)
        if (kept && !same) latestSaved.current = now.rate
        if (now.change !== change.current) continue
        if (kept) setDraft(now.rate == null ? null : rateText(now.rate))
        else {
          failed.current = now
          setError('failed')
        }
      }
    } finally {
      saving.current = false
    }
  }

  function commit(today: number) {
    const text = uncommitted.current
    if (text == null) return
    uncommitted.current = null
    const rate = parseScenarioRate(text)
    if (rate == null) setError('invalid')
    else void store({ rate, today, change: change.current })
  }

  // Chrome moves the thumb to the finger at once, also when the finger goes on to
  // scroll the page. That is not a choice of rate, so it must not be saved.
  function grab() {
    grabbed.current = { draft, error, uncommitted: uncommitted.current, failed: failed.current, change: change.current }
  }
  function cancel() {
    const before = grabbed.current
    if (!before) return
    grabbed.current = null
    uncommitted.current = before.uncommitted
    failed.current = before.failed
    change.current = before.change
    setDraft(before.draft)
    setError(before.error)
  }

  return {
    draft, error, move, commit, grab, cancel,
    /** A choice made with one press. */
    choose(rate: number, today: number) { move(rateText(rate)); commit(today) },
    /** Back to today's rate, whatever it is from day to day. */
    reset() {
      begin(null, null)
      void store({ rate: null, today: null, change: change.current })
    },
    retry() {
      const again = failed.current
      if (!again) return
      failed.current = null
      setError(null)
      void store(again)
    },
  }
}

export type WhatIfRate = ReturnType<typeof useWhatIfRate>
