import { useLang, useMessages } from '../../components/LanguageProvider'
import type { SalarySubmission } from '../../lib/hushallsbudget'
import type { MonthView as Month, Slot } from '../../lib/loner'
import type { MonthEntry } from '../../lib/salary-year'
import { monthStatusText, monthTitle } from '../loner-labels'
import { m } from '../Loner.messages'
import { kr } from './shared'
import SplitLines, { type SplitPerson } from './SplitLines'
import TransferState from './TransferState'
import type { Transfers } from './useTransfers'
import { otherOf, SLOTS, type Who } from './useWho'

/** One month, however far it has come: the drawing says all of it, and under it is the
 *  one thing that is left to do. */
export default function MonthView({ entry, thisMonth, who, transfers, changed, sending, onSend, onNew, onEdit, figure }: {
  entry: MonthEntry
  thisMonth: string
  who: Who
  transfers: Transfers
  /** The month was changed after its results were emailed. */
  changed: boolean
  /** They are being emailed again. */
  sending: boolean
  onSend: () => void
  onNew: (month: string, slot: Slot) => void
  onEdit: (view: Month, slot: Slot, row: SalarySubmission | null) => void
  figure: (element: HTMLElement | null) => void
}) {
  const t = useMessages(m)
  const v = t.month
  const { lang } = useLang()
  const { view, row, duplicate } = entry
  const nameOf = (slot: Slot) => (row ? who.nameIn(row, slot) : who.name(slot))
  const missing = SLOTS.filter((slot) => !view.halves[slot])
  const moves = row !== null && (row.transfer_amount || 0) >= 0.5
  const from: Slot = row?.transfer_from === 'b' ? 'b' : 'a'
  // Your own first.
  const asked = [who.mine, ...missing].find((slot): slot is Slot => slot !== null && missing.includes(slot) && who.canCreate(slot)) ?? null
  const personOf = (slot: Slot): SplitPerson => {
    const total = row ? (slot === 'a' ? row.income_a : row.income_b) || 0 : view.halves[slot]?.total ?? null
    return {
      name: nameOf(slot), self: who.mine === slot, other: who.mine !== null && who.mine !== slot, total,
      open: total !== null ? () => onEdit(view, slot, row) : who.canCreate(slot) ? () => onNew(view.month, slot) : null,
      label: total !== null ? `${who.editLabel(slot)}: ${kr(total)}` : who.fillLabel(slot),
      // A month that hasn't come yet can wait.
      asks: total === null && slot === asked && view.month <= thisMonth,
    }
  }
  const status = view.status === 'empty' ? v.none : monthStatusText(view, who.nameOrYou, t.status)

  return (
    <section className="lo-month" aria-label={monthTitle(view.month, lang)}>
      {/* What the drawing says, in words. */}
      {row && (
        <div className="visually-hidden">
          {moves && <p>{t.transfer.pays(nameOf(from), nameOf(otherOf(from)), kr(row.transfer_amount))}</p>}
          {row.equal_share > 0 && <p className="lo-share">{v.getEach(kr(row.equal_share))}</p>}
        </div>
      )}
      <SplitLines id={entry.key} people={{ a: personOf('a'), b: personOf('b') }} each={row?.equal_share || 0} figure={figure}
        transfer={row ? { amount: row.transfer_amount || 0, from } : null} moved={!!row && transfers.statusOf(row)?.kind === 'confirmed'}>
        {!row && <p className="lo-say">{status}</p>}
      </SplitLines>
      <div className="lo-do">
        {asked && <button type="button" className="btn-go" onClick={() => onNew(view.month, asked)}>{who.submitLabel(asked)}</button>}
        {row && moves && <TransferState key={entry.key} row={row} transfers={transfers} who={who} />}
        {row && !moves && <p className="lo-soft">{v.evenText}</p>}
        {view.status === 'zero_total' && <p className="lo-soft">{v.zeroHint}</p>}
        {who.ready && who.mine === null && missing.length > 0 && !asked && <p className="lo-soft">{v.noSlotHint}</p>}
      </div>
      {duplicate && <p className="view-note lo-note"><b>{t.year.duplicate}.</b> {t.year.duplicateText}</p>}
      {changed && (
        <div className="lo-changed">
          <p>{t.email.changed}</p>
          <button type="button" className="btn-quiet" disabled={sending} aria-busy={sending} onClick={onSend}>{t.email.again}</button>
        </div>
      )}
    </section>
  )
}
