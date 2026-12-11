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
// It reuses SalaryItemColumn (hushallsbudget-salary.tsx) and the modal's own
// CSS classnames (modal-head/-body/-foot, field, income-col, sal-row…), which
// are scoped under `.hb-root` via CSS nesting in hushallsbudget.css (loaded
// globally by main.tsx regardless of route). This page supplies that scope
// through `.salary-submit-shell` without taking on `.hb-root`'s own
// full-viewport split-view layout — see salary-submit.css.
import { useCallback, useEffect, useRef, useState } from 'react'
import { SalaryItemColumn, type SalaryItem } from './hushallsbudget-salary'
import { useLang, useMessages } from '../components/LanguageProvider'
import LanguageToggle from '../components/LanguageToggle'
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

// ── Loading skeleton — the column's shape, no amounts (no "0 kr" flash) ─────
function Skeleton({ t }: { t: T }) {
  return (
    <div className="modal hb-root salary-submit-card" aria-hidden="true">
      <div className="modal-head">
        <span className="modal-title">{t.submitTitle}</span>
      </div>
      <div className="modal-body">
        <div className="salary-submit-skeleton">
          <div className="salary-submit-skeleton-row" style={{ width: '60%' }} />
          <div className="salary-submit-skeleton-row" />
          <div className="salary-submit-skeleton-row" />
        </div>
      </div>
    </div>
  )
}

// ── A terminal, form-less message (invalid link / already logged / finalized) ─
function StatusCard({ title, message, t }: { title: string; message: string; t: T }) {
  return (
    <div className="modal hb-root salary-submit-card">
      <div className="modal-head">
        <span className="modal-title">{title}</span>
      </div>
      <div className="modal-body">
        <p className="salary-submit-status" role="status" aria-live="polite">
          {message} <a href={APP_ROOT_HREF}>{t.goToApp}</a>
        </p>
      </div>
    </div>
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

  const page = (children: React.ReactNode) => (
    <div className="salary-submit-page">
      <div className="salary-submit-lang"><LanguageToggle /></div>
      {children}
    </div>
  )

  if (phase === 'loading') {
    return page(<Skeleton t={t} />)
  }

  if (phase === 'invalid_link') {
    return page(<StatusCard t={t} title={t.invalidTitle} message={t.invalidMessage} />)
  }

  if (phase === 'context_error') {
    return page(
      <div className="modal hb-root salary-submit-card">
        <div className="modal-head">
          <span className="modal-title">{t.submitTitle}</span>
        </div>
        <div className="modal-body">
          <p className="salary-submit-status" role="alert">{t.loadError}</p>
          <button type="button" className="btn btn-primary" onClick={() => void loadContext()}>{t.retry}</button>
        </div>
      </div>,
    )
  }

  if (phase === 'already_logged') {
    return page(<StatusCard t={t} title={t.alreadyLoggedTitle} message={t.alreadyLogged(monthLabel(month, lang))} />)
  }

  if (phase === 'finalized') {
    return page(<StatusCard t={t} title={t.finalizedTitle} message={t.finalized(monthLabel(month, lang))} />)
  }

  return page(
      <div className="modal hb-root salary-submit-card">
        <div className="modal-head">
          <div>
            <span className="modal-title">{t.submitTitle}</span>
            <p className="modal-subtitle">{displayName} · {monthLabel(month, lang)}</p>
          </div>
        </div>
        <div className="modal-body">
          <p className="modal-note">{t.intro}</p>
          <SalaryItemColumn
            name={displayName}
            total={total}
            items={items}
            firstAmountRef={firstAmountRef}
            onItemChange={patchItem}
            onRemoveItem={removeItem}
            onAddItem={addItem}
            copy={t.column}
          />
          <div className="field">
            <label htmlFor="salaryNote">{t.note} <span className="field-optional">{t.optional}</span></label>
            <input
              type="text" id="salaryNote" value={note} placeholder={t.notePlaceholder} autoComplete="off"
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {formNote === 'submitted' && (
            <p className="salary-submit-status" role="status" aria-live="polite">
              {t.submitted}
            </p>
          )}
          {formNote === 'zero_total' && (
            <p className="salary-submit-status" role="status" aria-live="polite">
              {t.zeroTotal}
            </p>
          )}
          {saveError && (
            <div className="salary-submit-error" role="alert">
              <span>{saveError}</span>
              <button type="button" className="btn btn-ghost" onClick={() => void submit()} disabled={saving}>{t.retry}</button>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void submit()}>
            {saving ? t.saving : t.confirm}
          </button>
        </div>
      </div>,
  )
}
