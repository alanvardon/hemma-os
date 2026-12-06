import { useEffect, useState } from 'react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import { useConfirm } from '../../components/useConfirm'
import { parseAmount, todayISO } from '../../lib/mortgage'
import type { Valuation } from '../../lib/mortgage'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'

interface ValDlgProps {
  open: boolean; id: string | null; valuations: Valuation[]
  onSave: (data: Omit<Valuation, 'id' | 'created_at'>) => void
  onDelete: (id: string) => void; onClose: () => void
}
export default function ValuationDialog({ open, id, valuations, onSave, onDelete, onClose }: ValDlgProps) {
  const confirm = useConfirm()
  const t = useMessages(m)
  const c = t.common, d = t.valDlg
  const rec = id ? valuations.find(v => v.id === id) : null
  const [form, setForm] = useState({ date: todayISO(), value: '', note: '', is_purchase: false })
  useEffect(() => { if (open) setForm({ date: rec?.date || todayISO(), value: rec?.value ? String(rec.value) : '', note: rec?.note || '', is_purchase: !!rec?.is_purchase }) }, [open, id]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: string) => setForm(p => ({ ...p, [k]: v }))
  function submit(e: React.FormEvent) { e.preventDefault(); onSave({ date: form.date, value: parseAmount(form.value) || 0, note: form.note, is_purchase: form.is_purchase }) }
  return (
    <DialogShell open={open} onClose={onClose} className="bk-dialog">
      <form className="dialog-body" onSubmit={submit}>
        <h3 className="dialog-title">{id ? d.edit : d.add}</h3>
        <div className="form-grid">
          <FormField label={c.date}><input type="date" value={form.date} onChange={e => set('date', e.target.value)} /></FormField>
          <FormField label={t.val.value}><input type="text" inputMode="decimal" placeholder="0" value={form.value} onChange={e => set('value', e.target.value)} /></FormField>
          <FormField label={d.noteOptional} wide><input type="text" placeholder={d.notePlaceholder} value={form.note} onChange={e => set('note', e.target.value)} /></FormField>
          <label className="form-field checkbox-field form-wide">
            <input type="checkbox" checked={form.is_purchase} onChange={e => setForm(p => ({ ...p, is_purchase: e.target.checked }))} />
            <span>{d.purchase}</span>
          </label>
        </div>
        <p className="form-hint">{d.hint}</p>
        <div className="dialog-actions">
          {id && <button type="button" className="btn btn-ghost btn-danger" onClick={async () => { if (await confirm({ title: c.deleteValuationTitle })) onDelete(id) }}>{c.delete}</button>}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>{c.cancel}</button>
          <button type="submit" className="btn btn-primary">{c.save}</button>
        </div>
      </form>
    </DialogShell>
  )
}
