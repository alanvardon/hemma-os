import { useEffect, useRef } from 'react'
import { confirmCode } from '../lib/second-factor'
import CentredDialog from './CentredDialog'
import { useMessages } from './LanguageProvider'
import { m } from './messages'
import SecondFactorCodeForm from './SecondFactorCodeForm'

/** Asks for a code from the authenticator app. Presentational, like
    ConfirmDialog: SecondFactorProvider opens it and gets the answer. `round`
    is new for every question, so that it starts with an empty field. */
export default function SecondFactorDialog({ open, round, onAnswer }: {
  open: boolean
  round: number
  onAnswer: (approved: boolean) => void
}) {
  const t = useMessages(m).secondFactor
  const input = useRef<HTMLInputElement>(null)
  // After CentredDialog's own effect, which opens the dialog.
  useEffect(() => { if (open) input.current?.focus() }, [open])
  return (
    <CentredDialog open={open} onClose={() => onAnswer(false)} className="confirm-dialog" ariaLabel={t.title}>
      <div className="confirm-body">
        <h2 className="confirm-title">{t.title}</h2>
        <SecondFactorCodeForm key={round} inputRef={input} confirm={(code) => confirmCode(code)} submitLabel={t.confirm} busyLabel={t.confirming}
          onConfirmed={() => onAnswer(true)} onCancel={() => onAnswer(false)}>
          <p className="confirm-message">{t.lead}</p>
        </SecondFactorCodeForm>
      </div>
    </CentredDialog>
  )
}
