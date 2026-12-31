import { useEffect, useRef } from 'react'
import DoneMark from '../../components/DoneMark'
import { useLang, useMessages } from '../../components/LanguageProvider'
import type { SalarySubmission } from '../../lib/hushallsbudget'
import { boxOf, burst } from '../../lib/page-motion'
import { shortDate } from '../loner-labels'
import { m } from '../Loner.messages'
import { kr } from './shared'
import type { Transfers } from './useTransfers'
import type { Who } from './useWho'

/** Whether the month's transfer is made, and the button to say that it is. Only
 *  the one who pays has that; the other one can remind them. */
export default function TransferState({ row, transfers, who }: { row: SalarySubmission; transfers: Transfers; who: Who }) {
  const t = useMessages(m).confirm
  const { lang } = useLang()
  const status = transfers.statusOf(row)
  const box = useRef<HTMLDivElement>(null)
  const last = useRef({ id: row.id, kind: status?.kind })
  useEffect(() => {
    const before = last.current
    last.current = { id: row.id, kind: status?.kind }
    if (before.id === row.id && before.kind && before.kind !== 'confirmed' && status?.kind === 'confirmed') burst(boxOf(box.current?.querySelector('.done-mark')), 24)
  }, [row.id, status?.kind])

  if (!transfers.read || !status || status.kind === 'none_needed') return null
  const payer = transfers.isPayer(row)
  const busy = transfers.isBusy(row)
  const button = (label: string, look: string) => (
    <button type="button" className={look} disabled={busy} aria-busy={busy} onClick={() => transfers.mark(row)}>{label}</button>
  )
  // From before this could be said: a quiet way to say it, and nothing that calls for it.
  if (status.kind === 'untracked') return payer ? button(t.markDone, 'btn-quiet') : null
  if (status.kind === 'confirmed') {
    return (
      <div className="lo-made" ref={box}>
        <DoneMark />
        <p>{t.confirmed(shortDate(status.at, lang))}</p>
        {payer && <button type="button" className="btn-quiet" aria-label={t.undo} disabled={busy} onClick={() => void transfers.takeBack(row)}>{t.undoShort}</button>}
      </div>
    )
  }
  const from = row.transfer_from
  return (<>
    {status.kind === 'stale'
      ? <p className="lo-stale">{t.stale(kr(status.confirmedAmount), kr(row.transfer_amount))}</p>
      // The dotted arrow says it too.
      : <p className="visually-hidden">{t.awaiting}</p>}
    {payer ? button(status.kind === 'stale' ? t.confirmNew : t.markDone, 'btn-go')
      : (from === 'a' || from === 'b') && <button type="button" className="btn-quiet" disabled={busy} onClick={() => transfers.remind(row)}>{t.remindPayer(who.name(from))}</button>}
  </>)
}
