import { useEffect, useMemo, useRef, useState } from 'react'
import { Hourglass } from 'lucide-react'
import { Money } from '../../../components/AnimatedNumber'
import Collapse from '../../../components/Collapse'
import DoneMark from '../../../components/DoneMark'
import FormField from '../../../components/FormField'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { CURRENCY_SUFFIX } from '../../../lib/format'
import { buildSettlement, monthLabel, otherPerson, type Item, type Payment, type Person } from '../../../lib/manadsavslut'
import { owedFor } from '../../../lib/month-end-sort'
import { boxOf, burst } from '../../../lib/page-motion'
import { m } from '../messages'
import { clean, currencyState, defaultPeriodLabel, fmtMoney } from '../shared'
import type { SettlementDraft } from '../useMonthEnd'
import { vm } from './messages'

/** How far a settlement has come on screen: the two sides take each other out, then the rest goes. */
export type Closing = 1 | 2 | null

/** One transfer closes the month. The sum here is what is saved, to the öre. */
export default function SettleStep({ open, month, when, several, waits, over, closing, busy, nameOf, onAll, onSettle }: {
  open: readonly Item[]
  /** YYYY-MM, '' or 'all', and in words. */
  month: string; when: string
  /** The month can be settled together with the others that are open. */
  several: { name: string; all: boolean } | null
  /** How many are not sorted, by either of you, or to talk about. */
  waits: number
  /** The month has ended. */
  over: boolean
  closing: Closing
  /** Purchases are still being saved. */
  busy: boolean
  nameOf: (p: Person) => string
  onAll: (all: boolean) => void
  onSettle: (draft: SettlementDraft) => Promise<boolean>
}) {
  const t = useMessages(m)
  const v = useMessages(vm).month.settle
  const { lang } = useLang()
  const draft = useMemo(() => buildSettlement([...open], {}), [open])
  const sides = useMemo(() => (['a', 'b'] as const).map((payer) => ({ payer, total: owedFor(open, payer).total })), [open])
  const period = month === 'all' ? defaultPeriodLabel(lang) : month === '' ? t.noDate : monthLabel(month, lang)
  const [more, setMore] = useState(false)
  const [named, setNamed] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  async function submit() {
    if (!draft.item_ids.length || saving) return
    setSaving(true)
    if (await onSettle({ ...draft, period_label: clean(named ?? period), note: clean(note) })) { setNote(''); setNamed(null); setMore(false) }
    setSaving(false)
  }
  const { from_person: from, to_person: to, amount } = draft
  const owes = !!from && !!to && amount > 0
  const longest = Math.max(1, ...sides.map((side) => side.total)), both = Math.max(0, Math.min(...sides.map((side) => side.total)))
  const shown = (total: number) => (closing === 2 ? 0 : closing ? total - both : total)
  return (
    <div className="ma-box ma-send">
      {several && <Segmented small value={several.all ? 'all' : 'one'} ariaLabel={v.which} options={[{ v: 'one', label: v.only(several.name) }, { v: 'all', label: v.all }]} onChange={(one) => onAll(one === 'all')} />}
      {!draft.item_ids.length ? <p className="view-soft">{v.nothing}</p> : <>
        <p className="view-soft">{owes ? v.sends(nameOf(from), nameOf(to), when) : v.even}</p>
        <p className="big settle-amount"><Money value={closing === 2 ? 0 : amount} currencySuffix={CURRENCY_SUFFIX[currencyState.current] || 'kr'} maxDecimals={2} /></p>
        <div className="ma-cancel" aria-label={v.how} role="group">
          {sides.map(({ payer, total }) => (
            <p key={payer} data-side={payer}>
              <span>{v.part(nameOf(otherPerson(payer)))}</span><b>{fmtMoney(total)}</b>
              <i aria-hidden="true" style={{ width: `${Math.max(0, shown(total)) / longest * 100}%` }} />
            </p>
          ))}
        </div>
        {(waits > 0 || !over) && <p className="ma-note"><Icon icon={Hourglass} size={18} /><span>{waits > 0 ? v.waits(waits) : v.notOver}</span></p>}
        <div className="ma-box-go">
          <button type="button" className="btn-go is-tall balance-settle" disabled={busy || saving || !!closing} aria-busy={saving} onClick={() => void submit()}>{owes ? v.button(when) : v.close(when)}</button>
          <button type="button" className="btn-quiet is-tall" aria-expanded={more} onClick={() => setMore(!more)}>{v.addNote}</button>
        </div>
        <Collapse open={more}>
          <div className="form-grid ma-send-more">
            <FormField label={t.settle.period}><input type="text" autoComplete="off" placeholder={t.settle.periodPlaceholder} value={named ?? period} onChange={(e) => setNamed(e.target.value)} /></FormField>
            <FormField label={`${t.common.note} ${t.common.optional}`}><input type="text" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
          </div>
        </Collapse>
        <p className="view-soft">{v.later}</p>
      </>}
    </div>
  )
}

/** The month is settled. */
export function SettledStep({ when, payment, paidText, leftText, next, celebrate, onNext, onOpenPayment }: {
  when: string
  payment: Payment | null
  /** Who paid whom, and when. */
  paidText: string
  /** What was not sorted when it was settled. */
  leftText: string | null
  next: { name: string } | null
  /** Goes up by one for every settlement made here. */
  celebrate: number
  onNext: () => void
  onOpenPayment: (id: string) => void
}) {
  const v = useMessages(vm).month.settle
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!celebrate) return
    const wait = setTimeout(() => burst(boxOf(box.current?.querySelector('svg')), 34), 620)
    return () => clearTimeout(wait)
  }, [celebrate])
  return (
    <div className="ma-box ma-settled" ref={box}>
      <DoneMark />
      <h3 className="big">{v.done(when)}</h3>
      <p className="view-soft">{paidText}</p>
      {leftText && <p className="view-soft">{leftText}</p>}
      <div className="ma-box-go">
        {next && <button type="button" className="btn-go is-tall" onClick={onNext}>{v.next(next.name)}</button>}
        {payment && <button type="button" className="btn-quiet" aria-haspopup="dialog" onClick={() => onOpenPayment(payment.id)}>{v.show}</button>}
      </div>
    </div>
  )
}
