// TransferConfirmPage — plan 172's public, token-only page at
// `#/overforing/<token>` (rewritten to `#/overforing` on mount, see linkToken.ts). Rendered by App.tsx BEFORE AuthGate, the router, or
// any store, exactly like SalarySubmitPage: this module's import graph must
// never reach `lib/supabase` or a `*-store.ts` (see the import-boundary test).
// It talks to the `salary-transfer-confirm` Edge Function with a plain `fetch`
// and the publishable key.
//
// Opening the page only calls `context` (read-only). Only the explicit button
// sends `confirm`, and "confirmed" is never shown before the server says so.
import { useCallback, useEffect, useState } from 'react'
import { useLang, useMessages } from '../components/LanguageProvider'
import LanguageToggle from '../components/LanguageToggle'
import { money } from '../lib/format'
import { m as submitMessages, monthLabel } from './SalarySubmitPage.messages'
import { m } from './TransferConfirmPage.messages'
import { stashLinkToken, TRANSFER_LINK } from './linkToken'

const FUNCTIONS_PATH = '/functions/v1/salary-transfer-confirm'
// A real navigation to the app root (no hash), not `#/`: App.tsx picks the
// token branch once at mount, so a hash-only change would leave this page up.
const APP_ROOT_HREF = './'
const LONER_HREF = './#/loner'

// App.tsx picks the token page vs the app once, at mount, and a hash-only
// navigation never remounts it. So following ./#/loner from here would change
// the URL but leave this page showing; set the hash, then reload to remount.
export function openLonerWithReload(event: { preventDefault: () => void }) {
  event.preventDefault()
  window.location.hash = '#/loner'
  window.location.reload()
}

interface TransferContext {
  month: string
  payerName: string
  payeeName: string
  amount: number
  status: 'awaiting' | 'confirmed' | 'changed'
  confirmedAt: string | null
}

function parseContext(body: unknown): TransferContext | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (typeof b.month !== 'string' || typeof b.payerName !== 'string' || typeof b.payeeName !== 'string') return null
  if (typeof b.amount !== 'number' || !Number.isFinite(b.amount)) return null
  if (b.status !== 'awaiting' && b.status !== 'confirmed' && b.status !== 'changed') return null
  return {
    month: b.month, payerName: b.payerName, payeeName: b.payeeName, amount: b.amount, status: b.status,
    confirmedAt: typeof b.confirmedAt === 'string' ? b.confirmedAt : null,
  }
}

async function postTransferConfirm(body: Record<string, unknown>): Promise<{ httpStatus: number; body: unknown }> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
  if (!url || !anonKey) throw new Error('salary-transfer-confirm: Supabase env vars are not configured')
  const res = await fetch(`${url.replace(/\/$/, '')}${FUNCTIONS_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    body: JSON.stringify(body),
  })
  let json: unknown = null
  try { json = await res.json() } catch { /* empty or non-JSON body */ }
  return { httpStatus: res.status, body: json }
}

type Phase = 'loading' | 'invalid_link' | 'context_error' | 'awaiting' | 'confirmed' | 'changed'

// token is null when the tab is at the token-free `#/overforing` with no
// stored token (App.tsx): there is nothing to load, so the link is invalid.
export default function TransferConfirmPage({ token }: { token: string | null }) {
  const { lang } = useLang()
  const t = useMessages(m)
  const s = useMessages(submitMessages)
  const [phase, setPhase] = useState<Phase>('loading')
  const [ctx, setCtx] = useState<TransferContext | null>(null)
  const [confirmedAt, setConfirmedAt] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState(false)

  // Review S12: move the token out of the URL/history into this tab's
  // sessionStorage. It is kept after a terminal state, so a reload still
  // shows the confirmed state (the used token stays live for that).
  useEffect(() => { if (token) stashLinkToken(TRANSFER_LINK, token) }, [token])

  const loadContext = useCallback(async () => {
    if (!token) { setPhase('invalid_link'); return }
    setPhase('loading')
    try {
      const { httpStatus, body } = await postTransferConfirm({ action: 'context', token })
      if (httpStatus === 404) { setPhase('invalid_link'); return }
      const parsed = httpStatus === 200 ? parseContext(body) : null
      if (!parsed) { setPhase('context_error'); return }
      setCtx(parsed)
      setConfirmedAt(parsed.confirmedAt)
      setPhase(parsed.status)
    } catch {
      setPhase('context_error')
    }
  }, [token])

  useEffect(() => { void loadContext() }, [loadContext])
  useEffect(() => { document.title = t.docTitle }, [t])

  async function confirm() {
    if (confirming || !token) return
    setConfirming(true)
    setError(false)
    try {
      const { httpStatus, body } = await postTransferConfirm({ action: 'confirm', token })
      if (httpStatus === 404) { setPhase('invalid_link'); return }
      const answer = body as { status?: unknown; confirmedAt?: unknown } | null
      if (httpStatus === 200 && answer && (answer.status === 'confirmed' || answer.status === 'already_confirmed')) {
        setConfirmedAt(typeof answer.confirmedAt === 'string' ? answer.confirmedAt : null)
        setPhase('confirmed')
        return
      }
      if (httpStatus === 200 && answer && answer.status === 'changed') { setPhase('changed'); return }
      setError(true)
    } catch {
      setError(true)
    } finally {
      setConfirming(false)
    }
  }

  const page = (children: React.ReactNode) => (
    <div className="salary-submit-page">
      <div className="salary-submit-lang"><LanguageToggle /></div>
      {children}
    </div>
  )
  const card = (title: string, body: React.ReactNode) => (
    <div className="modal hb-root salary-submit-card">
      <div className="modal-head"><span className="modal-title">{title}</span></div>
      <div className="modal-body">{body}</div>
    </div>
  )

  if (phase === 'loading') {
    return page(
      <div className="modal hb-root salary-submit-card" aria-hidden="true">
        <div className="modal-head"><span className="modal-title">{t.title}</span></div>
        <div className="modal-body">
          <div className="salary-submit-skeleton">
            <div className="salary-submit-skeleton-row" style={{ width: '60%' }} />
            <div className="salary-submit-skeleton-row" />
          </div>
        </div>
      </div>,
    )
  }

  if (phase === 'invalid_link') {
    return page(card(s.invalidTitle,
      <p className="salary-submit-status" role="status" aria-live="polite">
        {t.invalidMessage} <a href={APP_ROOT_HREF}>{s.goToApp}</a>
      </p>))
  }

  if (phase === 'context_error' || !ctx) {
    return page(card(t.title,
      <>
        <p className="salary-submit-status" role="alert">{s.loadError}</p>
        <button type="button" className="btn btn-primary" onClick={() => void loadContext()}>{s.retry}</button>
      </>))
  }

  const month = monthLabel(ctx.month, lang)

  if (phase === 'confirmed') {
    const when = confirmedAt && !Number.isNaN(Date.parse(confirmedAt))
      ? new Date(confirmedAt).toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'long', year: 'numeric' })
      : null
    return page(card(t.confirmedTitle,
      <p className="salary-submit-status" role="status" aria-live="polite">
        {t.confirmed}{when ? ' ' + t.confirmedOn(when) : ''}
      </p>))
  }

  if (phase === 'changed') {
    return page(card(t.changedTitle,
      <p className="salary-submit-status" role="status" aria-live="polite">
        {t.changed(month)} <a href={LONER_HREF} onClick={openLonerWithReload}>{t.openLoner}</a>
      </p>))
  }

  return page(
    <div className="modal hb-root salary-submit-card">
      <div className="modal-head"><span className="modal-title">{t.title}</span></div>
      <div className="modal-body">
        <p className="modal-note">{t.awaiting(ctx.payerName, money(ctx.amount), ctx.payeeName, month)}</p>
        <p className="modal-note">{t.hint}</p>
        {error && (
          <div className="salary-submit-error" role="alert">
            <span>{t.confirmError}</span>
          </div>
        )}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn btn-primary" disabled={confirming} aria-busy={confirming} onClick={() => void confirm()}>
          {confirming ? t.confirming : t.confirm}
        </button>
      </div>
    </div>,
  )
}
