import { useEffect, useRef, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import * as salaryEmailStore from '../../lib/salary-email-store'
import { m } from '../Loner.messages'
import type { Salaries } from './useSalaries'

const OFFER_MS = 10_000

/** Sends a finished month's result again, and offers to after it was changed (D8). */
export function useResultEmails(salaries: Salaries, showToast: (text: string) => void) {
  const t = useMessages(m).msg
  const [sending, setSending] = useState<Record<string, boolean>>({})
  // What was offered stays readable while it goes away.
  const [offer, setOffer] = useState<{ id: string; open: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = () => { if (timer.current) clearTimeout(timer.current) }
  const close = () => { stop(); setOffer((now) => now && { ...now, open: false }) }
  const wait = () => { stop(); timer.current = setTimeout(close, OFFER_MS) }
  useEffect(() => stop, [])

  async function send(id: string) {
    if (sending[id]) return
    setSending((now) => ({ ...now, [id]: true }))
    let text: string
    try {
      text = (await salaryEmailStore.requestResultsEmail(id)) === 'queued' ? t.resendQueued : t.resendAlready
    } catch { text = t.resendFailed }
    setSending((now) => ({ ...now, [id]: false }))
    showToast(text)
    await salaries.reloadEmails()
  }
  return {
    send,
    isSending: (id: string) => sending[id] === true,
    offerOpen: offer?.open ?? false,
    offerFor(id: string) { setOffer({ id, open: true }); wait() },
    accept() { if (offer) { close(); void send(offer.id) } },
    hold: (held: boolean) => { if (held) stop(); else if (offer?.open) wait() },
  }
}
export type ResultEmails = ReturnType<typeof useResultEmails>
