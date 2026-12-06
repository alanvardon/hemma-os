import { useEffect } from 'react'
import { completeLink, BankFeedClientError } from '../lib/bank-feed-store'
import { useLang, useMessages } from './LanguageProvider'
import { m } from './messages'
import { linkResultMessage, parseBankCallback, postBankNotice, stripBankCallbackParams } from '../lib/bank-callback'

// Handles Enable Banking's redirect back to the app root (plan 169). Rendered
// inside AuthGate, so it runs once the user is signed in. The params are
// stripped from the URL synchronously, before any await: that is also the
// StrictMode double-effect guard (the second run sees a clean URL), and it
// keeps the single-use code/state out of history and the address bar.
export default function BankCallbackHandler() {
  // Read once at mount: the effect runs once per redirect.
  const { lang } = useLang()
  const t = useMessages(m).bankCallback
  useEffect(() => {
    const cb = parseBankCallback(window.location.search)
    if (cb.kind === 'none') return
    window.history.replaceState(window.history.state, '', stripBankCallbackParams(window.location.href))

    const finish = (msg: string) => {
      window.location.hash = '#/manadsavslut'
      postBankNotice(msg)
    }
    if (cb.kind === 'cancelled') { finish(t.cancelled); return }
    completeLink(cb.code, cb.state).then(
      result => finish(linkResultMessage(result, lang)),
      err => finish(err instanceof BankFeedClientError && err.code === 'invalid_state'
        ? t.failedRetry
        : t.failed),
    )
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
