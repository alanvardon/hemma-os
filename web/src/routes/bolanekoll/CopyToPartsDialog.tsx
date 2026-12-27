import { useEffect, useState, type ReactNode } from 'react'
import DialogShell from '../../components/DialogShell'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import type { LoanPart, Payment } from '../../lib/mortgage'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'

interface CopyDlgProps {
  open: boolean; source: Payment | null; parts: LoanPart[]
  onConfirm: (targetIds: string[]) => void; onClose: () => void
  /** Messages, while the dialog is the one on top. */
  toasts?: ReactNode
}
export default function CopyToPartsDialog({ open, source, parts, onConfirm, onClose, toasts }: CopyDlgProps) {
  const t = useMessages(m)
  const candidates = source
    ? (source.loan_part_id == null ? parts : parts.filter(p => p.id !== source.loan_part_id))
    : []
  const [checked, setChecked] = useState<Set<string>>(new Set())
  useEffect(() => { if (open) setChecked(new Set(candidates.map(p => p.id))) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setChecked(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })
  return (
    <DialogShell variant="panel" open={open} onClose={onClose} className="bk-dialog">
      <PanelHeader title={t.copyDlg.title} />
      <PanelBody>
        <p className="config-note" style={{ marginBottom: '1rem' }}>{t.copyDlg.note}</p>
        <div className="copy-parts-list">
          {candidates.map(pt => (
            <label key={pt.id} className="copy-part-row">
              <input type="checkbox" checked={checked.has(pt.id)} onChange={() => toggle(pt.id)} />
              <span>{pt.label || pt.id}</span>
            </label>
          ))}
        </div>
      </PanelBody>
      <PanelFooter>
        <button type="button" className="btn btn-ghost" onClick={onClose}>{t.common.cancel}</button>
        <button type="button" className="btn btn-primary" disabled={checked.size === 0}
          onClick={() => onConfirm([...checked])}>
          {t.copyDlg.confirm(checked.size)}
        </button>
      </PanelFooter>
      {toasts}
    </DialogShell>
  )
}
