import { useEffect, useMemo, useState, type ReactNode } from 'react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import { Money } from '../../components/AnimatedNumber'
import { usePersonNames } from '../../components/usePersonNames'
import { CURRENCY_SUFFIX } from '../../lib/format'
import { buildSettlement, inScope, monthLabel, monthsWithOpenItems, itemsForMonth } from '../../lib/manadsavslut'
import type { Item, Payment, MonthEndSettings } from '../../lib/manadsavslut'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { m as sharedM } from '../../components/messages'
import { currencyState, clean, defaultPeriodLabel } from './shared'
import { m } from './messages'
import { vm } from './views/messages'

interface SettleDlgProps {
  /** The month of the whole tool, or 'all'. Changing it here changes it on the page too. */
  month: string; onMonth: (month: string) => void
  /** The other person's name, when it is known who is signed in. */
  partner: string | null
  open: boolean; openItems: Item[]; waiting: { bank: number; talk: number }; settings: MonthEndSettings
  displayNames?: { a: string; b: string }; selfSlot?: 'a' | 'b' | null
  onConfirm: (draft: Omit<Payment, 'id' | 'created_at'>) => Promise<boolean>; onClose: () => void
  /** The page's messages, while this panel covers them. */
  toasts?: ReactNode
}
export default function SettleDialog({ month: pageMonth, onMonth, partner, open, openItems, waiting, settings, displayNames, selfSlot, onConfirm, onClose, toasts }: SettleDlgProps) {
  const { lang } = useLang()
  const t = useMessages(m)
  const v = useMessages(vm).settle
  const self = useMessages(sharedM).householdPeople.self
  const monthText = (mk: string) => (mk === '' ? t.noDate : monthLabel(mk, lang))
  const { nameOf } = usePersonNames(displayNames?.a ?? settings.person_a_name, displayNames?.b ?? settings.person_b_name)
  const duName = (p: 'a' | 'b' | null | undefined) => (selfSlot && p === selfSlot ? self(nameOf(p)) : nameOf(p))
  const months = useMemo(() => monthsWithOpenItems(openItems), [openItems])
  const month = months.includes(pageMonth) ? pageMonth : months.length === 1 ? months[0] : 'all'
  const periodOf = (mk: string) => (mk === 'all' ? defaultPeriodLabel(lang) : monthText(mk))
  const [period, setPeriod] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (open) { setNote(''); setPeriod(periodOf(month)) }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const pending = useMemo(() => buildSettlement(inScope(openItems, month), {}), [openItems, month])

  function onMonthChange(mk: string) { onMonth(mk); setPeriod(periodOf(mk)) }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!pending.item_ids.length || saving) return
    setSaving(true)
    await onConfirm({ ...pending, period_label: clean(period), note: clean(note) })
    setSaving(false)
  }
  const from = pending.amount > 0 ? pending.from_person : null
  const to = pending.to_person
  const figure = <Money value={pending.amount} currencySuffix={CURRENCY_SUFFIX[currencyState.current] || 'kr'} maxDecimals={2} rollIn />
  const waits = waiting.bank + waiting.talk
  return (
    <DialogShell variant="panel" open={open} onClose={onClose} className="ma-dialog">
      <form onSubmit={(e) => void submit(e)}>
        <PanelHeader title={t.settle.title} />
        <PanelBody>
          <div className="form-grid">
            <FormField label={v.which}>
              <select className="select" value={month} onChange={e => onMonthChange(e.target.value)}>
                {months.map(mk => <option key={mk} value={mk}>{monthText(mk)} ({itemsForMonth(openItems, mk).length})</option>)}
                <option value="all">{t.settle.allOpen(openItems.length)}</option>
              </select>
            </FormField>
          </div>
          {from && to ? (
            <div className="ma-send">
              <p><span>{duName(from)}</span><i className="ma-dots is-wide" aria-hidden="true"><i /><i /><i /><i /></i><span className="visually-hidden">→</span><span>{duName(to)}</span></p>
              <p className="big settle-amount">{figure}</p>
              <p className="panel-note">{v.panelText(nameOf(from), nameOf(to))}</p>
            </div>
          ) : <p className="ma-send big">{pending.item_ids.length ? t.settle.even : t.settle.noneOpen}</p>}
          <dl className="sum">
            <div className="sum-row"><dt>{v.closes}</dt><dd>{pending.item_ids.length}</dd></div>
            {waits > 0 && <div className="sum-row"><dt>{v.waits}</dt><dd>{waits}</dd></div>}
          </dl>
          <p className="panel-note">{v.askPartner(partner)}</p>
          <div className="form-grid">
            <FormField label={t.settle.period}><input type="text" autoComplete="off" placeholder={t.settle.periodPlaceholder} value={period} onChange={e => setPeriod(e.target.value)} /></FormField>
            <FormField label={`${t.common.note} ${t.common.optional}`}><input type="text" autoComplete="off" value={note} onChange={e => setNote(e.target.value)} /></FormField>
          </div>
          <p className="form-hint">{v.later}</p>
        </PanelBody>
        <PanelFooter>
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t.common.cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={!pending.item_ids.length || saving} aria-busy={saving}>{t.settle.confirm}</button>
        </PanelFooter>
      </form>
      {toasts}
    </DialogShell>
  )
}
