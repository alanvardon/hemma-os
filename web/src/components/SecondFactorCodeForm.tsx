import { useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { OTP_LENGTH, sanitizeOtpInput } from '../lib/auth-otp'
import { secondFactorErrorMessage, secondFactorProblem } from '../lib/second-factor-error'
import FormField from './FormField'
import { useLang, useMessages } from './LanguageProvider'
import { m } from './messages'

/** The field for a code from the authenticator app, with its error and buttons.
    Shared by the step-up dialog and the setup. Like the login code, a complete
    code is sent at once. */
export default function SecondFactorCodeForm({ confirm, onConfirmed, onCancel, submitLabel, busyLabel, inputRef, children }: {
  /** Throws when the code is refused. */
  confirm: (code: string) => Promise<void>
  onConfirmed: () => void
  onCancel: () => void
  submitLabel: string
  busyLabel: string
  inputRef?: Ref<HTMLInputElement>
  /** Shown above the field. */
  children?: ReactNode
}) {
  const { lang } = useLang()
  const t = useMessages(m)
  const errorId = useId()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const form = useRef<HTMLFormElement>(null)
  // State updates are async: without this, the last digit and Enter could send
  // the same code twice. Stays set after a code that was right.
  const inFlight = useRef(false)

  async function submit(value: string) {
    if (value.length !== OTP_LENGTH || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      await confirm(value)
    } catch (err) {
      inFlight.current = false
      setBusy(false)
      // The next try needs a new code, so make room for it.
      if (secondFactorProblem(err) === 'wrongCode') setCode('')
      setError(secondFactorErrorMessage(err, lang))
      form.current?.querySelector('input')?.focus()
      return
    }
    onConfirmed()
  }

  function onCodeChange(raw: string) {
    const next = sanitizeOtpInput(raw)
    if (next === code || inFlight.current) return
    setCode(next)
    if (next.length === OTP_LENGTH) void submit(next)
  }

  return (
    <form ref={form} className="code-form" aria-busy={busy} onSubmit={(e) => { e.preventDefault(); void submit(code) }}>
      {children}
      <FormField label={t.secondFactor.codeLabel}>
        {/* No maxLength: it would cut a pasted "123 456" to "123 45". */}
        <input ref={inputRef} type="text" className="auth-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*"
          value={code} onChange={(e) => onCodeChange(e.target.value)} readOnly={busy}
          aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} />
      </FormField>
      {/* Reserved height, so that an error doesn't move the buttons. */}
      <div className="code-form-feedback">
        {error && <p id={errorId} className="code-form-error" role="alert">{error}</p>}
      </div>
      <div className="confirm-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>{t.common.cancel}</button>
        <button type="submit" className="btn btn-primary" disabled={busy || code.length !== OTP_LENGTH}>{busy ? busyLabel : submitLabel}</button>
      </div>
    </form>
  )
}
