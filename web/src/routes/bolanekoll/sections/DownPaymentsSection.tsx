import { Pencil, TriangleAlert, X } from 'lucide-react'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import { useConfirm } from '../../../components/useConfirm'
import { m as bk } from '../messages'
import { fmtMoney } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

// A linked canonical projection — it does not own its own data.
export default function DownPaymentsSection({ figures, onShowPayments, onOpenPayment, onDeletePayment }: {
  figures: MortgageFigures
  onShowPayments: () => void
  onOpenPayment: (id: string | null) => void
  onDeletePayment: (id: string) => void
}) {
  const t = useMessages(bk)
  const c = t.common
  const confirm = useConfirm()
  const { downPayments, ownerName } = figures
  return (
    <section className="card" id="kontantinsatser">
      <div className="card-head">
        <h2>{t.insats.downTitle}</h2>
        <span className="count-pill">{downPayments.length}</span>
        <div className="card-actions"><button type="button" className="btn btn-ghost" onClick={onShowPayments}>{t.insats.openPayments}</button></div>
      </div>
      <p className="contrib-note">{t.insats.downNote}</p>
      {!downPayments.length ? <p className="empty">{t.insats.downEmpty}</p> : (
        <div className="table-wrap">
          <table className="data-table table-cards insats-table kontantinsats-table">
            <thead><tr><th className="col-date">{c.date}</th><th>{c.paidBy}</th><th className="num">{c.amount}</th><th className="col-act" /></tr></thead>
            <tbody>{downPayments.map(p => (
              <tr key={p.id} data-source-payment-id={p.id}>
                <td className="col-date">{p.date || '—'}</td>
                <td className="col-owner">{p.paid_split ? `${ownerName('a')} ${fmtMoney(p.paid_split.a)} · ${ownerName('b')} ${fmtMoney(p.paid_split.b)}` : p.paid_by === 'joint' ? c.joint : ownerName(p.paid_by)}</td>
                <td className="num col-amt">{fmtMoney(p.amount)}</td>
                <td className="col-act">
                  {/* A kontantinsats belongs to a mortgage agreement, not a
                      loan part — the Lånedel column was misleading and is
                      gone; the unlinked-agreement warning it used to carry
                      moves here next to the row's own edit action. */}
                  {!p.mortgage_id && <span className="row-flag row-flag-estimated" title={t.insats.notLinkedTitle}><Icon icon={TriangleAlert} size={11} className="flag-icon" />{c.notLinked}</span>}
                  <button type="button" className="icon-btn" title={t.insats.editInPayments} aria-label={t.insats.editInPayments} onClick={() => onOpenPayment(p.id)}><Icon icon={Pencil} /></button>
                  <button type="button" className="icon-btn" title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deletePaymentTitle })) onDeletePayment(p.id) }}><Icon icon={X} /></button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}
