import { Pencil, X } from 'lucide-react'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import { useConfirm } from '../../../components/useConfirm'
import { extraAmorteringAllocation, type MortgageSettings } from '../../../lib/mortgage'
import { m as bk } from '../messages'
import { fmtMoney } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

// A linked canonical projection — it does not own its own data.
export default function ExtraAmortisationsSection({ figures, settings, onShowPayments, onOpenPayment, onDeletePayment }: {
  figures: MortgageFigures
  settings: MortgageSettings
  onShowPayments: () => void
  onOpenPayment: (id: string | null) => void
  onDeletePayment: (id: string) => void
}) {
  const t = useMessages(bk)
  const c = t.common
  const confirm = useConfirm()
  const { extraAmortizationPayments, partNameById, ownerName } = figures
  return (
    <section className="card" id="extra-amorteringar">
      <div className="card-head">
        <h2>{t.insats.extraTitle}</h2>
        <span className="count-pill">{extraAmortizationPayments.length}</span>
        <div className="card-actions"><button type="button" className="btn btn-ghost" onClick={onShowPayments}>{t.insats.openPayments}</button></div>
      </div>
      <p className="contrib-note">{t.insats.extraNote}</p>
      {!extraAmortizationPayments.length ? <p className="empty">{t.insats.extraEmpty}</p> : (
        <div className="table-wrap">
          <table className="data-table table-cards insats-table extra-amort-table">
            <thead><tr><th className="col-date">{c.date}</th><th>{c.paidByTransfer}</th><th>{c.allocation}</th><th>{c.loanPart}</th><th className="num">{c.amount}</th><th className="col-act" /></tr></thead>
            <tbody>{extraAmortizationPayments.map(p => {
              // Betald av is who sent the money to the bank; Fördelning is
              // the person-level capital allocation. One payer must never
              // stand in for a two-person split — always resolve and show
              // both named shares (explicit when reviewed, derived from
              // the configured ownership split for a legacy unsplit row).
              const alloc = extraAmorteringAllocation(p, settings)
              return (
              <tr key={p.id} data-source-payment-id={p.id}>
                <td className="col-date">{p.date || '—'}</td>
                <td className="col-owner">{p.paid_by === 'joint' ? c.joint : ownerName(p.paid_by)}</td>
                <td className="col-alloc">
                  <span className="alloc-chip"><b>{ownerName('a')}</b> {fmtMoney(alloc.a)}</span>
                  <span className="alloc-chip"><b>{ownerName('b')}</b> {fmtMoney(alloc.b)}</span>
                  {alloc.provenance === 'derived' && (
                    <span className="row-flag row-flag-estimated" title={c.derivedTitle}>{c.derived}</span>
                  )}
                </td>
                <td className="col-part">{partNameById(p.loan_part_id)}</td>
                <td className="num col-amt">{fmtMoney(p.amount)}</td>
                <td className="col-act"><button type="button" className="icon-btn" title={t.insats.editInPayments} aria-label={t.insats.editInPayments} onClick={() => onOpenPayment(p.id)}><Icon icon={Pencil} /></button><button type="button" className="icon-btn" title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deletePaymentTitle })) onDeletePayment(p.id) }}><Icon icon={X} /></button></td>
              </tr>
              )
            })}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}
