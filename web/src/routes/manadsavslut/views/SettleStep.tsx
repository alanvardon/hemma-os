import { useEffect, useMemo, useRef, useState } from 'react'
import Collapse from '../../../components/Collapse'
import DoneMark from '../../../components/DoneMark'
import FormField from '../../../components/FormField'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { stockholmTodayISO } from '../../../lib/date'
import { buildSettlement, monthLabel, type Item, type Payment, type Person } from '../../../lib/manadsavslut'
import { settlementMonth } from '../../../lib/month-end-page'
import { boxOf, burst } from '../../../lib/page-motion'
import { m } from '../messages'
import { clean } from '../shared'
import TransferState from '../TransferState'
import type { SettlementDraft } from '../useMonthEnd'
import type { SettlementTransfers } from '../useSettlementTransfers'
import { vm } from './messages'

/** How far a settlement has come on screen: 1 while it is saved, 2 when it is. */
export type Closing = 1 | 2 | null

/** What the user has written, kept while the step is closed. */
export interface SettleForm { more: boolean; named: string | null; note: string }
export const EMPTY_FORM: SettleForm = { more: false, named: null, note: '' }

/** One transfer closes the month. The sum beside it is what is saved, to the öre. */
export default function SettleStep({ open, month, when, several, waits, certain, closing, busy, form, setForm, onAll, onSettle }: {
  open: readonly Item[]
  /** YYYY-MM, '' or 'all', and in words. */
  month: string; when: string
  /** The month can be settled together with the others that are open. */
  several: { name: string; all: boolean } | null
  /** How many are not sorted, by either of you, or not decided. */
  waits: number
  /** Nothing more is to be waited for. */
  certain: boolean
  closing: Closing
  /** Purchases are still being saved. */
  busy: boolean
  form: SettleForm
  setForm: (form: SettleForm) => void
  onAll: (all: boolean) => void
  onSettle: (draft: SettlementDraft) => Promise<boolean>
}) {
  const t = useMessages(m)
  const v = useMessages(vm).month.settle
  const { lang } = useLang()
  const draft = useMemo(() => buildSettlement([...open], {}), [open])
  const about = settlementMonth(month, open, stockholmTodayISO())
  const period = about === '' ? t.noDate : monthLabel(about, lang)
  const [saving, setSaving] = useState(false)
  const { more, named, note } = form
  async function submit() {
    if (!draft.item_ids.length || saving) return
    setSaving(true)
    if (await onSettle({ ...draft, period_label: clean(named ?? period), note: clean(note) })) setForm(EMPTY_FORM)
    setSaving(false)
  }
  const owes = !!draft.from_person && !!draft.to_person && draft.amount > 0
  return (<>
    {several && <Segmented small value={several.all ? 'all' : 'one'} ariaLabel={v.which} options={[{ v: 'one', label: v.only(several.name) }, { v: 'all', label: v.all }]} onChange={(one) => onAll(one === 'all')} />}
    {!draft.item_ids.length ? <p className="view-soft">{v.nothing}</p> : <>
      {waits > 0 && <p className="view-soft ma-waits">{v.waits(waits)}</p>}
      <div className="ma-go-row">
        <button type="button" className={(certain ? 'btn-go' : 'btn-quiet') + ' balance-settle'} disabled={busy || saving || !!closing} aria-busy={saving} onClick={() => void submit()}>{owes ? v.button(when) : v.close(when)}</button>
        <button type="button" className="btn-quiet" aria-expanded={more} onClick={() => setForm({ ...form, more: !more })}>{v.addNote}</button>
      </div>
      <Collapse open={more} animateFirst={false}>
        <div className="form-grid ma-send-more">
          <FormField label={t.settle.period}><input type="text" autoComplete="off" placeholder={t.settle.periodPlaceholder} value={named ?? period} onChange={(e) => setForm({ ...form, named: e.target.value })} /></FormField>
          <FormField label={`${t.common.note} ${t.common.optional}`}><input type="text" autoComplete="off" value={note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></FormField>
        </div>
      </Collapse>
    </>}
  </>)
}

/** The month is settled. */
export function SettledStep({ when, payment, date, next, celebrate, transfers, nameOf, onNext, onOpenPayment }: {
  when: string
  payment: Payment | null
  /** The day it was settled. */
  date: string | null
  next: { name: string } | null
  /** Goes up by one for every settlement made here. */
  celebrate: number
  transfers: SettlementTransfers
  nameOf: (p: Person) => string
  onNext: () => void
  onOpenPayment: (id: string) => void
}) {
  const s = useMessages(vm).month.settle
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!celebrate) return
    const wait = setTimeout(() => burst(boxOf(box.current?.querySelector('svg')), 34), 620)
    return () => clearTimeout(wait)
  }, [celebrate])
  return (
    <div className="ma-settled" ref={box}>
      <DoneMark />
      <div><h3>{s.done(when)}</h3>{date && <p className="view-soft">{date}</p>}</div>
      {payment && <TransferState payment={payment} transfers={transfers} nameOf={nameOf} />}
      <div className="ma-go-row">
        {next && <button type="button" className={payment && transfers.isMyTurn(payment) ? 'btn-quiet' : 'btn-go'} onClick={onNext}>{s.next(next.name)}</button>}
        {payment && <button type="button" className="btn-quiet" aria-haspopup="dialog" onClick={() => onOpenPayment(payment.id)}>{s.show}</button>}
      </div>
    </div>
  )
}
