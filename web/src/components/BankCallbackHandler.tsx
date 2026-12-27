import { useEffect } from 'react'
import { useLang, useMessages } from './LanguageProvider'
import { useSecondFactor } from './useSecondFactor'
import { m } from './messages'
import { linkResultMessage, parseBankCallback, postBankNotice, stripBankCallbackParams } from '../lib/bank-callback'

// Handles Enable Banking's redirect back to the app root (plan 169). Rendered
// inside AuthGate, so it runs once the user is signed in. The params are
// stripped from the URL synchronously, before any await: that is also the
// StrictMode double-effect guard (the second run sees a clean URL), and it
// keeps the single-use code/state out of history and the address bar. If this
// session has to enter a code from the authenticator app first (plan 170), they
// wait in memory: the refused try did not use them up.
export default function BankCallbackHandler() {
  // Read once at mount: the effect runs once per redirect.
  const { lang } = useLang()
  const t = useMessages(m).bankCallback
  const withSecondFactor = useSecondFactor()
  useEffect(() => {
    const cb = parseBankCallback(window.location.search)
    if (cb.kind === 'none') return
    window.history.replaceState(window.history.state, '', stripBankCallbackParams(window.location.href))

    const finish = (msg: string) => {
      window.location.hash = '#/manadsavslut'
      postBankNotice(msg)
    }
    if (cb.kind === 'cancelled') { finish(t.cancelled); return }
    // Only now: every visit to the home page would otherwise wait for the bank code.
    withSecondFactor(async () => (await import('../lib/bank-feed-store')).completeLink(cb.code, cb.state)).then(
      link => finish(link.done ? linkResultMessage(link.value, lang) : t.cancelled),
      err => finish((err as { code?: unknown } | null)?.code === 'invalid_state'
        ? t.failedRetry
        : t.failed),
    )
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
