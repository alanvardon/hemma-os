import { useCallback, useEffect, useRef, useState } from 'react'
import { tidyKommun } from '../lib/municipal-tax'
import { reportPersistenceError } from '../lib/persistence-error'
import { failedReads } from '../lib/read-status'
import { useSaveFlash } from './useSaveFlash'

const SAVE_AFTER = 250

/** 'example' until something is changed: made-up figures, which are never saved. */
export type InputsStatus = 'loading' | 'failed' | 'example' | 'own'

/** What a calculator counts with: read once, and saved a moment after every change, or
 *  at once when the page is left. `store` and `tool` must stay the same. */
export function useToolInputs<Inputs extends object>({ store, tool, example }: {
  store: { load: () => Promise<Inputs | null>; save: (inputs: Inputs) => Promise<void> }
  /** Its row in `tool_state`. */
  tool: string
  example: () => Inputs
}) {
  const [inputs, setInputs] = useState<Inputs>(example)
  const [status, setStatus] = useState<InputsStatus>('loading')
  const { saveVisible, flashSaved } = useSaveFlash()

  useEffect(() => {
    let alive = true
    store.load().then((saved) => {
      if (!alive) return
      if (saved) setInputs(saved)
      // Nothing came, and not because there is nothing: the example would be saved
      // over the household's own figures with the first change.
      setStatus(saved ? 'own' : failedReads().has('tool_state:' + tool) ? 'failed' : 'example')
    }, () => { if (alive) setStatus('failed') })
    return () => { alive = false }
  }, [store, tool])

  const now = useRef(inputs)
  useEffect(() => { now.current = inputs }, [inputs])
  const unsaved = useRef<Inputs | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const saveNow = useCallback(() => {
    clearTimeout(timer.current)
    const next = unsaved.current
    unsaved.current = null
    if (next) void store.save(next).then(flashSaved).catch(reportPersistenceError)
  }, [store, flashSaved])
  useEffect(() => {
    window.addEventListener('pagehide', saveNow)
    return () => { window.removeEventListener('pagehide', saveNow); saveNow() }
  }, [saveNow])

  const edit = useCallback((change: Partial<Inputs>) => {
    const next = tidyKommun<Inputs & { kommun?: string; church?: object }>({ ...now.current, ...change })
    now.current = next
    unsaved.current = next
    setInputs(next)
    setStatus('own')
    clearTimeout(timer.current)
    timer.current = setTimeout(saveNow, SAVE_AFTER)
  }, [saveNow])

  return { inputs, status, edit, saved: saveVisible }
}
