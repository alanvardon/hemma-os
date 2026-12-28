// SalarySubmitPage — plan 132's public, token-only page at `#/lon/<token>`
// (rewritten to `#/lon` on mount, see linkToken.ts).
// Rendered by App.tsx BEFORE AuthGate, the router, or any store: this module's
// import graph must never reach `lib/supabase` or a `*-store.ts` (there is no
// Supabase session here — the link token in the request body is the only
// credential). It talks to the `salary-reminder` Edge Function with a plain
// `fetch`, reading the project URL and publishable ("anon") key straight from
// Vite env vars rather than importing the shared client (see the
// import-boundary test, SalarySubmitPage.test.tsx).
//
// How it looks is shared with the other page that an email opens (SalaryMailCard).
import { useCallback, useEffect, useRef, useState } from 'react'
import { SalaryItemColumn, type SalaryItem } from './SalaryItemColumn'
import SalaryMailCard, { SalaryMailPage } from './SalaryMailCard'
import { useLang, useMessages } from '../components/LanguageProvider'
import type { Messages } from '../lib/i18n/lang'
import { m, monthLabel } from './SalarySubmitPage.messages'
import { SALARY_LINK, stashLinkToken } from './linkToken'

type T = Messages<typeof m.sv>

const FUNCTIONS_PATH = '/functions/v1/salary-reminder'
// A real navigation to the app root (no hash), not `#/`: App.tsx picks the
// token branch once at mount, so a hash-only change would leave this page up.
const APP_ROOT_HREF = './'

interface ContextItem { label: string; amount: number }

type ContextResponse =
  | { status: 'already_logged'; month: string }
  | {
      month: string
      slot: 'a' | 'b'
      displayName: string
      status: 'open' | 'submitted'
      items: ContextItem[]
      note: string | null
      expiresAt: string
    }

type SubmitStatus = 'submitted' | 'finalized' | 'already_logged' | 'zero_total'
type SubmitResponse =
  | { status: SubmitStatus }
  | { error: 'invalid'; field: string; message: string }
  | { error: string }

function isContextResponse(body: unknown): body is ContextResponse {
  if (!body || typeof body !== 'object') return false
  const b = body as Record<string, unknown>
  if (b.status === 'already_logged') return typeof b.month === 'string'
  return (
    typeof b.month === 'string' &&
    (b.slot === 'a' || b.slot === 'b') &&
    typeof b.displayName === 'string' &&
    (b.status === 'open' || b.status === 'submitted') &&
    Array.isArray(b.items) &&
    typeof b.expiresAt === 'string'
  )
}

async function postSalaryReminder(body: Record<string, unknown>): Promise<{ httpStatus: number; body: unknown }> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
  if (!url || !anonKey) throw new Error('salary-reminder: Supabase env vars are not configured')
  const res = await fetch(`${url.replace(/\/$/, '')}${FUNCTIONS_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    body: JSON.stringify(body),
  })
  let json: unknown = null
  try { json = await res.json() } catch { /* empty or non-JSON body */ }
  return { httpStatus: res.status, body: json }
}

// ── A last, form-less message (invalid link / already logged / finalized) ────
function StatusCard({ title, message, done, t }: { title: string; message: string; done?: boolean; t: T }) {
  return (
    <SalaryMailCard title={title} done={done}>
      <p className="salary-submit-status" role="status" aria-live="polite">
        {message} <a href={APP_ROOT_HREF}>{t.goToApp}</a>
      </p>
    </SalaryMailCard>
  )
}

let uidCounter = 0
function itemsFromContext(items: ContextItem[]): SalaryItem[] {
  return items.map((it) => ({ uid: uidCounter++, label: it.label, amount: it.amount }))
}

// token is null when the tab is at the token-free `#/lon` with no stored
// token (App.tsx): there is nothing to load, so the link is invalid.
export default function SalarySubmitPage({ token }: { token: string | null }) {
  const { lang } = useLang()
  const t = useMessages(m)
  const [phase, setPhase] = useState<'loading' | 'invalid_link' | 'context_error' | 'already_logged' | 'finalized' | 'form'>('loading')
  const [month, setMonth] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [items, setItems] = useState<SalaryItem[]>([])
  const [note, setNote] = useState('')
  const [formNote, setFormNote] = useState<'submitted' | 'zero_total' | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const firstAmountRef = useRef<HTMLInputElement>(null)

  // Review S12: move the token out of the URL/history into this tab's
  // sessionStorage. It is kept after a terminal state, so a reload still
  // shows that state.
  useEffect(() => { if (token) stashLinkToken(SALARY_LINK, token) }, [token])

  const loadContext = useCallback(async () => {
    if (!token) { setPhase('invalid_link'); return }
    setPhase('loading')
    try {
      const { httpStatus, body } = await postSalaryReminder({ action: 'context', token })
      if (httpStatus === 404) { setPhase('invalid_link'); return }
      if (httpStatus !== 200 || !isContextResponse(body)) { setPhase('context_error'); return }
      if (body.status === 'already_logged') {
        setMonth(body.month)
        setPhase('already_logged')
        return
      }
      setMonth(body.month)
      setDisplayName(body.displayName)
      setItems(itemsFromContext(body.items))
      setNote(body.note ?? '')
      setFormNote(body.status === 'submitted' ? 'submitted' : null)
      setPhase('form')
    } catch {
      setPhase('context_error')
    }
  }, [token])

  useEffect(() => { void loadContext() }, [loadContext])
  useEffect(() => { document.title = t.docTitle }, [t])

  // Focus the first amount field once the form appears, matching the modal.
  useEffect(() => {
    if (phase !== 'form') return
    const t = setTimeout(() => { firstAmountRef.current?.focus(); firstAmountRef.current?.select() }, 30)
    return () => clearTimeout(t)
  }, [phase])

  function patchItem(uidv: number, patch: Partial<SalaryItem>) {
    setItems((list) => list.map((it) => (it.uid === uidv ? { ...it, ...patch } : it)))
  }
  function removeItem(uidv: number) {
    setItems((list) => list.filter((it) => it.uid !== uidv))
  }
  function addItem() {
    setItems((list) => [...list, { uid: uidCounter++, label: '', amount: 0 }])
  }

  const total = items.reduce((t, it) => t + (it.amount || 0), 0)

  async function submit() {
    if (!token) return
    setSaving(true)
    setSaveError(null)
    try {
      const { httpStatus, body } = await postSalaryReminder({
        action: 'submit',
        token,
        items: items.map((it) => ({ label: it.label, amount: it.amount })),
        note: note.trim() === '' ? null : note,
      })
      const payload = body as SubmitResponse | null
      // 'message' only exists on the {error:'invalid', field, message} member —
      // checking for it (rather than `error === 'invalid'`) is what actually
      // narrows the union, since the other error member's `error: string` is
      // too wide for equality narrowing to rule out.
      if (httpStatus === 422 && payload && 'message' in payload && typeof payload.message === 'string') {
        setSaveError(t.validation(payload.message))
        return
      }
      if (httpStatus === 404) {
        // The token died between load and submit (finalised or expired
        // elsewhere) — same user-facing treatment as an invalid link.
        setPhase('invalid_link')
        return
      }
      if (httpStatus !== 200 || !payload || !('status' in payload)) {
        setSaveError(t.saveFailed)
        return
      }
      if (payload.status === 'finalized') { setPhase('finalized'); return }
      if (payload.status === 'already_logged') { setPhase('already_logged'); return }
      setFormNote(payload.status) // 'submitted' | 'zero_total'
    } catch {
      setSaveError(t.saveFailed)
    } finally {
      setSaving(false)
    }
  }

  if (phase === 'loading') return <SalaryMailPage><SalaryMailCard title={t.submitTitle} loading /></SalaryMailPage>
  if (phase === 'invalid_link') return <SalaryMailPage><StatusCard t={t} title={t.invalidTitle} message={t.invalidMessage} /></SalaryMailPage>
  if (phase === 'context_error') {
    return (
      <SalaryMailPage>
        <SalaryMailCard title={t.submitTitle} foot={<button type="button" className="btn-go is-tall" onClick={() => void loadContext()}>{t.retry}</button>}>
          <p className="salary-submit-status" role="alert">{t.loadError}</p>
        </SalaryMailCard>
      </SalaryMailPage>
    )
  }
  if (phase === 'already_logged') return <SalaryMailPage><StatusCard t={t} done title={t.alreadyLoggedTitle} message={t.alreadyLogged(monthLabel(month, lang))} /></SalaryMailPage>
  if (phase === 'finalized') return <SalaryMailPage><StatusCard t={t} done title={t.finalizedTitle} message={t.finalized(monthLabel(month, lang))} /></SalaryMailPage>

  return (
    <SalaryMailPage>
      <SalaryMailCard title={t.submitTitle} subtitle={`${displayName} · ${monthLabel(month, lang)}`}
        foot={<button type="button" className="btn-go is-tall" disabled={saving} onClick={() => void submit()}>{saving ? t.saving : t.confirm}</button>}>
        <p className="salary-submit-intro">{t.intro}</p>
        <SalaryItemColumn total={total} items={items} firstAmountRef={firstAmountRef} onItemChange={patchItem} onRemoveItem={removeItem} onAddItem={addItem} copy={t.column} />
        <label className="salary-submit-note">
          <span>{t.note} <small>{t.optional}</small></span>
          <input type="text" value={note} placeholder={t.notePlaceholder} autoComplete="off" onChange={(e) => setNote(e.target.value)} />
        </label>
        {formNote && <p className="salary-submit-saved" role="status" aria-live="polite">{formNote === 'submitted' ? t.submitted : t.zeroTotal}</p>}
        {saveError && (
          <div className="salary-submit-error" role="alert">
            <span>{saveError}</span>
            <button type="button" className="btn-quiet" onClick={() => void submit()} disabled={saving}>{t.retry}</button>
          </div>
        )}
      </SalaryMailCard>
    </SalaryMailPage>
  )
}
