import { useEffect, useState } from 'react'
import { Dialog } from 'radix-ui'
import AnimatedDialog from './AnimatedDialog'
import { useMessages } from './LanguageProvider'
import { m } from './messages'

interface Props {
  open: boolean
  mode: 'new' | 'update'
  activeName: string
  onOpenChange: (open: boolean) => void
  onSaveNew: (name: string) => void
  onUpdate: () => void
}

export default function SavePrompt({ open, mode, activeName, onOpenChange, onSaveNew, onUpdate }: Props) {
  const [name, setName] = useState('')
  const t = useMessages(m)

  // Clear the field each time the prompt opens.
  useEffect(() => {
    if (open) setName('')
  }, [open])

  const confirm = () => {
    if (mode === 'update' && !name.trim()) onUpdate()
    else onSaveNew(name)
    onOpenChange(false)
  }

  return (
    <AnimatedDialog open={open} onOpenChange={onOpenChange} contentClassName="save-prompt-box">
      <Dialog.Title className="save-prompt-title">
        {mode === 'update' ? (
          <>
            {t.savePrompt.updateBefore}<em>{activeName}</em>{t.savePrompt.updateAfter}
          </>
        ) : (
          t.savePrompt.saveTitle
        )}
      </Dialog.Title>
      <input
        type="text"
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') confirm()
        }}
        placeholder={
          mode === 'update'
            ? t.savePrompt.placeholderUpdate
            : t.savePrompt.placeholderNew
        }
        aria-label={t.savePrompt.nameLabel}
      />
      <div className="save-prompt-actions">
        <Dialog.Close className="btn btn-ghost">{t.common.cancel}</Dialog.Close>
        <button className="btn btn-primary" onClick={confirm}>
          {t.common.save}
        </button>
      </div>
    </AnimatedDialog>
  )
}
