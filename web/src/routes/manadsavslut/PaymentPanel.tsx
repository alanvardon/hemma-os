import type { ReactNode } from 'react'
import DialogShell from '../../components/DialogShell'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import type { Item, Payment, Person } from '../../lib/manadsavslut'
import { m, NO_DESCRIPTION } from './messages'
import { fmtMoney } from './shared'
import TransferState from './TransferState'
import type { SettlementTransfers } from './useSettlementTransfers'
import { vm } from './views/messages'

/** A settled month: what was paid, the purchases in it, and opening it again. */
export default function PaymentPanel({ open, payment, items, transfers, nameOf, onReopen, onClose, toasts }: {
  open: boolean
  payment: Payment | null
  items: Item[]
  transfers: SettlementTransfers
  nameOf: (p: Person) => string
  onReopen: (id: string) => void
  onClose: () => void
  toasts?: ReactNode
}) {
  const t = useMessages(m)
  const v = useMessages(vm)
  if (!payment) return null
  const paid = payment.from_person && payment.to_person && payment.amount > 0
  const howOf = (item: Item) => (item.split ? v.purchases.split : v.purchases.full(nameOf(item.owed_by)))
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose} className="ma-dialog">
      <PanelHeader title={payment.period_label || payment.created_at.slice(0, 10)} />
      <PanelBody>
        <div className="ma-paid">
          <p className="big">{fmtMoney(payment.amount)}</p>
          <p className="view-soft">{paid ? v.settle.paid(nameOf(payment.from_person!), nameOf(payment.to_person!)) : t.history.even} · {v.settle.when(payment.created_at.slice(0, 10))}</p>
          {payment.note && <p className="ma-paid-note">{payment.note}</p>}
          <TransferState payment={payment} transfers={transfers} nameOf={nameOf} />
        </div>
        <ul className="lines history-list">
          {items.map((item) => (
            <li key={item.id} className="line is-small">
              <span className="line-text">
                <b>{item.description === NO_DESCRIPTION ? t.noDescription : item.description}</b>
                <small>{v.purchases.lineHow(item.date_purchased || payment.created_at.slice(0, 10), nameOf(item.fronted_by), howOf(item))}</small>
                {(item.personal_items ?? []).map((entry, i) => (
                  <small key={i}>{t.history.personal}{nameOf(entry.person)} {fmtMoney(entry.amount)}{entry.note && ` · ${entry.note}`}</small>
                ))}
              </span>
              <span className="line-number"><b>{fmtMoney(item.enter_amount)}</b><small>{(item.amount < 0 ? v.purchases.gets : v.purchases.owes)(nameOf(item.owed_by), fmtMoney(Math.abs(item.amount)))}</small></span>
            </li>
          ))}
        </ul>
        <p className="panel-note">{v.settle.reopenText}</p>
      </PanelBody>
      <PanelFooter>
        <button type="button" className="btn btn-ghost" onClick={() => onReopen(payment.id)}>{t.history.reopen}</button>
      </PanelFooter>
      {toasts}
    </DialogShell>
  )
}
