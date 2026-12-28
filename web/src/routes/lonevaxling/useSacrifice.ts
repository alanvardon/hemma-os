import { useCallback, useEffect, useRef, useState } from 'react'
import { useSaveFlash } from '../../components/useSaveFlash'
import { defaultInputs, type LonevaxlingInputs } from '../../lib/lonevaxling'
import * as store from '../../lib/lonevaxling-store'
import { tidyKommun } from '../../lib/municipal-tax'
import { reportPersistenceError } from '../../lib/persistence-error'
import { failedReads } from '../../lib/read-status'

const RESOURCE = 'tool_state:lonevaxling'
const SAVE_AFTER = 250

/** 'example' until something is changed: made-up figures, which are never saved. */
export type SacrificeStatus = 'loading' | 'failed' | 'example' | 'own'

/** The salary and the rates: read once, and saved a moment after every change, or at
 *  once when the page is left. */
export function useSacrifice() {
  const [inputs, setInputs] = useState<LonevaxlingInputs>(defaultInputs)
  const [status, setStatus] = useState<SacrificeStatus>('loading')
  const { saveVisible, flashSaved } = useSaveFlash()

  useEffect(() => {
    let alive = true
    store.load().then((saved) => {
      if (!alive) return
      if (saved) setInputs(saved)
      // Nothing came, and not because there is nothing: the example would be saved
      // over the household's own figures with the first change.
      setStatus(saved ? 'own' : failedReads().has(RESOURCE) ? 'failed' : 'example')
    }, () => { if (alive) setStatus('failed') })
    return () => { alive = false }
  }, [])

  const now = useRef(inputs)
  useEffect(() => { now.current = inputs }, [inputs])
  const unsaved = useRef<LonevaxlingInputs | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const saveNow = useCallback(() => {
    clearTimeout(timer.current)
    const next = unsaved.current
    unsaved.current = null
    if (next) void store.save(next).then(flashSaved).catch(reportPersistenceError)
  }, [flashSaved])
  useEffect(() => {
    window.addEventListener('pagehide', saveNow)
    return () => { window.removeEventListener('pagehide', saveNow); saveNow() }
  }, [saveNow])

  const edit = useCallback((change: Partial<LonevaxlingInputs>) => {
    const next = tidyKommun({ ...now.current, ...change })
    now.current = next
    unsaved.current = next
    setInputs(next)
    setStatus('own')
    clearTimeout(timer.current)
    timer.current = setTimeout(saveNow, SAVE_AFTER)
  }, [saveNow])

  return { inputs, status, edit, saved: saveVisible }
}
