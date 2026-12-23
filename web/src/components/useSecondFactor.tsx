import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isCodeNeeded } from '../lib/second-factor'
import SecondFactorDialog from './SecondFactorDialog'

// The one way to do something that may need a code from the authenticator app
// (plan 170): "run this; if it needs a code, ask, then run it again once". A
// single dialog is mounted app-wide by SecondFactorProvider, as with
// ConfirmProvider. The action is only repeated because the server refuses it
// before doing anything, so the first try has changed nothing.

/** `done: false` = the user closed the question. Stop quietly: not an error. */
export type SecondFactorOutcome<T> = { done: true; value: T } | { done: false }

interface Asking {
  /** Opens the question, or joins the one that is open. */
  ask: () => Promise<boolean>
  /** For an asker that is gone: the last one to leave closes the question. */
  leave: () => void
}
const SecondFactorContext = createContext<Asking>({ ask: async () => false, leave: () => {} })

export function SecondFactorProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState({ open: false, round: 0 })
  const waiting = useRef<{ answer: Promise<boolean>; settle: (approved: boolean) => void; askers: number } | null>(null)

  // Two actions that need a code at the same time share one question.
  const ask = useCallback(() => {
    if (!waiting.current) {
      let settle: (approved: boolean) => void = () => {}
      const answer = new Promise<boolean>((resolve) => { settle = resolve })
      waiting.current = { answer, settle, askers: 0 }
      setQuestion((q) => ({ open: true, round: q.round + 1 }))
    }
    waiting.current.askers++
    return waiting.current.answer
  }, [])

  const handleAnswer = useCallback((approved: boolean) => {
    setQuestion((q) => ({ ...q, open: false }))
    waiting.current?.settle(approved)
    waiting.current = null
  }, [])

  const leave = useCallback(() => {
    if (waiting.current && --waiting.current.askers === 0) handleAnswer(false)
  }, [handleAnswer])

  const asking = useMemo(() => ({ ask, leave }), [ask, leave])
  return (
    <SecondFactorContext.Provider value={asking}>
      {children}
      <SecondFactorDialog open={question.open} round={question.round} onAnswer={handleAnswer} />
    </SecondFactorContext.Provider>
  )
}

/** Back to the button that started it. It is often disabled while it works, and
    then it lost the focus before the dialog could remember it. */
function returnFocus(opener: Element | null) {
  // Two frames, so that the caller has enabled the button again.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const now = document.activeElement
    const lost = !now || now === document.body || now.closest('dialog:not([open])') !== null
    if (lost && opener instanceof HTMLElement && opener.isConnected) opener.focus()
  }))
}

/** `run(action)`. Every other error is thrown on, from both tries. Nothing is
    asked, or run again, once the component is gone or `wanted` says no. A question
    that is open then closes with its page, so it never lies over the next one. */
export function useSecondFactor() {
  const { ask, leave } = useContext(SecondFactorContext)
  const mounted = useRef(true)
  const open = useRef(0)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      while (open.current > 0) { open.current--; leave() }
    }
  }, [leave])

  return useCallback(async <T,>(action: () => Promise<T>, wanted: () => boolean = () => true): Promise<SecondFactorOutcome<T>> => {
    const opener = document.activeElement
    const stillWanted = () => mounted.current && wanted()
    try {
      return { done: true, value: await action() }
    } catch (error) {
      if (!isCodeNeeded(error)) throw error
    }
    if (!stillWanted()) return { done: false }
    open.current++
    const approved = await ask()
    if (open.current > 0) open.current--
    if (!approved) {
      returnFocus(opener)
      return { done: false }
    }
    return stillWanted() ? { done: true, value: await action() } : { done: false }
  }, [ask])
}
