import { useEffect, useRef } from 'react'
import DoneMark from '../../components/DoneMark'
import { useLang, useMessages } from '../../components/LanguageProvider'
import type { Payment, Person } from '../../lib/manadsavslut'
import { boxOf, burst } from '../../lib/page-motion'
import { shortDate } from '../loner-labels'
import { fmtMoney } from './shared'
import type { SettlementTransfers } from './useSettlementTransfers'
import { vm } from './views/messages'

/** Whether the transfer of a settlement is made, and the button to say that it is. Only
 *  the one who pays has that; the other one can remind them. */
export default function TransferState({ payment, transfers, nameOf }: { payment: Payment; transfers: SettlementTransfers; nameOf: (p: Person) => string }) {
  const t = useMessages(vm).transfer
  const { lang } = useLang()
  const status = transfers.statusOf(payment)
  const box = useRef<HTMLDivElement>(null)
  const last = useRef({ id: payment.id, kind: status?.kind })
  useEffect(() => {
    const before = last.current
    last.current = { id: payment.id, kind: status?.kind }
    if (before.id === payment.id && before.kind && before.kind !== 'confirmed' && status?.kind === 'confirmed') burst(boxOf(box.current?.querySelector('.done-mark')), 24)
  }, [payment.id, status?.kind])

  if (!status || status.kind === 'none') return null
  const payer = transfers.isPayer(payment)
  const mark = (label: string, look: string) => <button type="button" className={look} disabled={transfers.busy} aria-busy={transfers.busy} onClick={() => transfers.mark(payment)}>{label}</button>
  // From before this could be said: a quiet way to say it, and nothing that calls for it.
  if (status.kind === 'untracked') return payer ? <div className="ma-transfer">{mark(t.mark, 'btn-quiet')}</div> : null
  if (status.kind === 'confirmed') {
    return (
      <div className="ma-transfer is-made" ref={box}>
        <DoneMark />
        <p>{t.done(shortDate(status.at, lang))}</p>
        {payer && <button type="button" className="btn-quiet" aria-label={t.undo} disabled={transfers.busy} onClick={() => void transfers.unmark(payment)}>{t.undoShort}</button>}
      </div>
    )
  }
  const name = nameOf(payment.from_person!)
  return (
    <div className="ma-transfer">
      <p>{status.kind === 'stale' ? t.stale(fmtMoney(status.confirmedAmount), fmtMoney(payment.amount)) : t.awaiting}</p>
      {payer && mark(status.kind === 'stale' ? t.markNew : t.mark, 'btn-go')}
      {transfers.canRemind(payment) && <button type="button" className="btn-quiet" disabled={transfers.busy} onClick={() => transfers.remind(payment, name)}>{payer ? t.resend : t.remind(name)}</button>}
    </div>
  )
}
