import { useCallback, useEffect, useRef, useState } from 'react'
import { useConfirm } from '../../components/useConfirm'
import { useSecondFactor } from '../../components/useSecondFactor'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { abandonSetup, confirmCode, SecondFactorError, secondFactorState, startSetup, turnOff, type SecondFactorSetup } from '../../lib/second-factor'
import { secondFactorErrorMessage } from '../../lib/second-factor-error'
import { m } from './messages'

/** How long a closed dialog takes to fade out, see `.ma-dialog`. */
const FADE_MS = 300

/** Turning the extra code for bank purchases on and off (plan 170). The state is
    asked from the server each time the settings open, and is never guessed. */
export function useSecondFactorSettings(open: boolean) {
  const { lang } = useLang()
  const t = useMessages(m).secondFactor
  const confirm = useConfirm()
  const withSecondFactor = useSecondFactor()
  const [status, setStatus] = useState<'checking' | 'off' | 'on' | 'unknown'>('checking')
  const [busy, setBusy] = useState<'checking' | 'preparing' | 'turningOff' | null>(null)
  const [error, setError] = useState('')
  // The key lives here and nowhere else, and only while its dialog is showing.
  const [setup, setSetup] = useState<SecondFactorSetup | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const openNow = useRef(open)
  const working = useRef(false)
  const confirming = useRef<Promise<void> | null>(null)

  const check = useCallback(async () => {
    try {
      setStatus((await secondFactorState()) === 'off' ? 'off' : 'on')
    } catch {
      setStatus('unknown')
    }
  }, [])

  useEffect(() => {
    openNow.current = open
    if (!open) return
    setStatus('checking')
    setError('')
    void check()
  }, [open, check])

  useEffect(() => {
    if (setupOpen || !setup) return
    const fade = window.setTimeout(() => setSetup(null), FADE_MS)
    return () => window.clearTimeout(fade)
  }, [setupOpen, setup])

  /** One thing at a time, with its failure in words. */
  async function work(kind: 'checking' | 'preparing' | 'turningOff', job: () => Promise<void>) {
    if (working.current) return
    working.current = true
    setBusy(kind)
    setError('')
    try {
      await job()
    } catch (err) {
      setError(secondFactorErrorMessage(err, lang))
    } finally {
      working.current = false
      setBusy(null)
    }
  }

  const start = () => work('preparing', async () => {
    try {
      const started = await startSetup()
      if (!openNow.current) { await abandonSetup(started.factorId); return }
      confirming.current = null // from an earlier setup
      setSetup(started)
      setSetupOpen(true)
    } catch (err) {
      if (!(err instanceof SecondFactorError && err.code === 'already_on')) throw err
      setStatus('on')
    }
  })

  function confirmSetup(code: string): Promise<void> {
    if (!setup) return Promise.resolve()
    confirming.current = confirmCode(code, setup.factorId)
    return confirming.current
  }

  function finishSetup() {
    setSetupOpen(false)
    setStatus('on')
  }

  /** Closed before a code was accepted: nothing is left behind. A code that is on
      its way at that moment decides, so that what the settings say is true. */
  function closeSetup() {
    setSetupOpen(false)
    if (!setup) return
    const { factorId } = setup
    const answer = confirming.current
    confirming.current = null
    void work('checking', async () => {
      const accepted = answer !== null && await answer.then(() => true, () => false)
      if (!accepted) await abandonSetup(factorId)
      await check()
    })
  }

  async function stop() {
    if (working.current) return
    const ok = await confirm({ title: t.confirmOffTitle, message: t.confirmOffMessage, confirmLabel: t.turnOff })
    if (!ok) return
    await work('turningOff', async () => {
      if ((await withSecondFactor(turnOff)).done) setStatus('off')
    })
  }

  return { status, busy, error, setup, setupOpen, retry: () => work('checking', check), start, stop, confirmSetup, finishSetup, closeSetup }
}
