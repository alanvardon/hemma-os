import { useEffect, useRef, useState } from 'react'
import DialogShell from '../../components/DialogShell'
import SecondFactorCodeForm from '../../components/SecondFactorCodeForm'
import { useMessages } from '../../components/LanguageProvider'
import type { SecondFactorSetup } from '../../lib/second-factor'
import { m } from './messages'

/** Adds Hemma OS to an authenticator app: the QR code, the same key as text for
    an app on this phone, and the first code. */
export default function SecondFactorSetupDialog({ open, setup, confirm, onConfirmed, onClose }: {
  open: boolean
  setup: SecondFactorSetup | null
  confirm: (code: string) => Promise<void>
  onConfirmed: () => void
  onClose: () => void
}) {
  const t = useMessages(m).secondFactor
  const heading = useRef<HTMLHeadingElement>(null)
  // On the heading, not in the field: on a phone the keyboard would cover the key.
  useEffect(() => { if (open) heading.current?.focus() }, [open])
  return (
    // Tapping outside, for example to put the keyboard away, must not throw away a
    // key that may be in the app already.
    <DialogShell open={open} onClose={onClose} className="ma-dialog ma-dialog-sm" ariaLabel={t.setupTitle} closeOnBackdrop={false}>
      {setup && (
        <div className="dialog-body ma-code-setup" key={setup.factorId}>
          <h3 className="dialog-title" tabIndex={-1} ref={heading}>{t.setupTitle}</h3>
          <p>{t.setupLead}</p>
          <img className="ma-code-qr" src={setup.qrCode} alt={t.qrAlt} />
          <SetupKey value={setup.key} />
          <SecondFactorCodeForm confirm={confirm} onConfirmed={onConfirmed} onCancel={onClose} submitLabel={t.turnOn} busyLabel={t.turningOn}>
            <p>{t.enterCode}</p>
          </SecondFactorCodeForm>
        </div>
      )}
    </DialogShell>
  )
}

function SetupKey({ value }: { value: string }) {
  const t = useMessages(m).secondFactor
  const [copied, setCopied] = useState<boolean | null>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="form-field">
      <span>{t.key}</span>
      <div className="ma-code-key-row">
        {/* Groups of four are easier to read. The gap is only style: the text has no spaces. */}
        <code className="ma-code-key">{(value.match(/.{1,4}/g) ?? []).map((part, i) => <span key={i}>{part}</span>)}</code>
        <button type="button" className="btn btn-ghost" onClick={() => void copy()}>{copied ? t.copied : t.copyKey}</button>
      </div>
      {copied === false && <p className="form-error" role="alert">{t.copyFailed}</p>}
      <p className="config-note">{t.saveKey}</p>
    </div>
  )
}
