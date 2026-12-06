import { useEffect, useMemo, useState } from 'react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import { Money } from '../../components/AnimatedNumber'
import { usePersonNames } from '../../components/usePersonNames'
import { CURRENCY_SUFFIX } from '../../lib/format'
import { buildSettlement, monthLabel, monthsWithOpenItems, itemsForMonth } from '../../lib/manadsavslut'
import type { Item, Payment, MonthEndSettings } from '../../lib/manadsavslut'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { m as sharedM } from '../../components/messages'
import { currencyState, clean, defaultPeriodLabel } from './shared'
import { m } from './messages'

interface SettleDlgProps {
  open: boolean; openItems: Item[]; pendingCount: number; settings: MonthEndSettings
  displayNames?: { a: string; b: string }; selfSlot?: 'a' | 'b' | null
  onConfirm: (draft: Omit<Payment, 'id' | 'created_at'>) => void; onClose: () => void
}
export default function SettleDialog({ open, openItems, pendingCount, settings, displayNames, selfSlot, onConfirm, onClose }: SettleDlgProps) {
  const { lang } = useLang()
  const t = useMessages(m)
  const self = useMessages(sharedM).householdPeople.self
  const monthText = (mk: string) => (mk === '' ? t.noDate : monthLabel(mk, lang))
  const { nameOf } = usePersonNames(displayNames?.a ?? settings.person_a_name, displayNames?.b ?? settings.person_b_name)
  const duName = (p: 'a' | 'b' | null | undefined) => (selfSlot && p === selfSlot ? self(nameOf(p)) : nameOf(p))
  const months = useMemo(() => monthsWithOpenItems(openItems), [openItems])
  const [month, setMonth] = useState<string>('')
  const [period, setPeriod] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    if (open) { const m = months[0] ?? '__all__'; setMonth(m); setNote(''); setPeriod(m === '__all__' ? defaultPeriodLabel(lang) : monthText(m)) }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const scope = month === '__all__' ? openItems : itemsForMonth(openItems, month)
  const pending = useMemo(() => buildSettlement(scope, {}), [scope])

  function onMonthChange(mk: string) { setMonth(mk); setPeriod(mk === '__all__' ? defaultPeriodLabel(lang) : monthText(mk)) }
  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!pending.item_ids.length) return
    onConfirm({ ...pending, period_label: clean(period), note: clean(note) })
  }
  const transfer = pending.from_person && pending.amount > 0
    ? <>{duName(pending.from_person)} → {duName(pending.to_person)} · <strong><Money value={pending.amount} currencySuffix={CURRENCY_SUFFIX[currencyState.current] || 'kr'} maxDecimals={2} rollIn /></strong></>
    : <>{t.settle.even}</>
  return (
    <DialogShell open={open} onClose={onClose} className="ma-dialog">
      <form className="dialog-body" onSubmit={submit}>
        <h3 className="dialog-title">{t.settle.title}</h3>
        <div className="form-grid">
          <FormField label={t.settle.which} wide>
            <select className="select" value={month} onChange={e => onMonthChange(e.target.value)}>
              {months.map(mk => <option key={mk} value={mk}>{monthText(mk)} ({itemsForMonth(openItems, mk).length})</option>)}
              <option value="__all__">{t.settle.allOpen(openItems.length)}</option>
            </select>
          </FormField>
        </div>
        <p className="settle-line">
          {pending.item_ids.length
            ? <>{transfer}{t.settle.closing(pending.item_ids.length)}</>
            : t.settle.noneOpen}
        </p>
        {pendingCount > 0 && (
          <p className="settle-pending-note">{t.settle.pendingNote(pendingCount)}</p>
        )}
        <div className="form-grid">
          <FormField label={t.settle.period} wide><input type="text" autoComplete="off" placeholder={t.settle.periodPlaceholder} value={period} onChange={e => setPeriod(e.target.value)} /></FormField>
          <FormField label={`${t.common.note} ${t.common.optional}`} wide><input type="text" autoComplete="off" value={note} onChange={e => setNote(e.target.value)} /></FormField>
        </div>
        <p className="form-hint">{t.settle.hint}</p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t.common.cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={!pending.item_ids.length}>{t.settle.confirm}</button>
        </div>
      </form>
    </DialogShell>
  )
}
