import { useEffect, useState, type ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import DialogShell from '../../components/DialogShell'
import Icon from '../../components/Icon'
import { useConfirm } from '../../components/useConfirm'
import { partBalance, partsForMortgage, paymentsForMortgage, effectiveRatePeriod } from '../../lib/mortgage'
import type { Bank, LoanPart, Mortgage, Payment, RatePeriod } from '../../lib/mortgage'
import { fmtMoney, fmtPct, kindLabel } from './shared'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { m, saveErrorText } from './messages'

// Tidigare avtal (plan 109 decision 7): the closed agreements, newest first,
// then an editable detail scoped to the selected one. Editing history reuses the
// SAME Part/Payment dialogs the page uses (via the parent callbacks) so a
// historical row never reactivates the agreement or moves to the active one —
// the edit keeps the row's existing agreement link.
//
// The most recent bank change also offers Ångra bankbyte here, but ONLY while
// the new (active) agreement is still transaction-free (computed by the parent;
// the RPC re-verifies). Reverting deletes the new agreement and its parts and
// reactivates the predecessor.
export default function AgreementHistoryDialog({
  open, mortgages, banks, parts, periods, payments,
  canRevert, revertTargetLabel, onRevert, onEditPart, onEditPayment, onClose, toasts,
}: {
  open: boolean
  mortgages: Mortgage[]
  banks: Bank[]
  parts: LoanPart[]
  periods: RatePeriod[]
  payments: Payment[]
  canRevert: boolean
  revertTargetLabel: string
  onRevert: () => Promise<void>
  onEditPart: (id: string) => void
  onEditPayment: (id: string) => void
  onClose: () => void
  /** The page's messages. This dialog stays open under the payment dialog, and only what is inside it can be used. */
  toasts?: ReactNode
}) {
  const confirm = useConfirm()
  const t = useMessages(m)
  const { lang } = useLang()
  const h = t.history, c = t.common
  const archived = mortgages
    .filter(m => m && m.archived)
    .sort((a, b) => String(b.end_date ?? '').localeCompare(String(a.end_date ?? '')))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reverting, setReverting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setSelectedId(archived[0]?.id ?? null)
    setReverting(false)
    setError(null)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps -- archived derives from props

  const selected = selectedId ? archived.find(m => m.id === selectedId) ?? null : null
  const bankLabel = (m: Mortgage | null) => m?.bank_id ? (banks.find(b => b.id === m.bank_id)?.label || c.unknownBank) : c.unknownBank
  const dateRange = (m: Mortgage) => `${m.start_date || '—'} → ${m.end_date || '—'}`

  const detailParts = selected ? partsForMortgage(parts, selected.id) : []
  const detailPeriods = (partId: string) => periods
    .filter(p => p.loan_part_id === partId)
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)))
  const detailPayments = selected ? paymentsForMortgage(payments, parts, selected.id) : []

  async function handleRevert() {
    if (!(await confirm({
      title: h.revertTitle,
      message: h.revertMessage(revertTargetLabel),
      confirmLabel: h.revert,
    }))) return
    setReverting(true)
    setError(null)
    try {
      await onRevert()
      onClose()
    } catch (err) {
      // No partial state — the RPC is atomic. Show the failure in place.
      setError(saveErrorText(err, lang))
    } finally {
      setReverting(false)
    }
  }

  return (
    <DialogShell open={open} onClose={onClose} className="bk-dialog bk-history" ariaLabel={h.title}>
      <div className="dialog-body">
        <h3 className="dialog-title">{h.title}</h3>

        {canRevert && (
          <div className="history-revert" role="group" aria-label={h.revert}>
            <p>
              <b>{h.revertLead}</b>{h.revertBody(revertTargetLabel)}
            </p>
            {error && <p className="dialog-error" role="alert">{error}</p>}
            <button type="button" className="btn btn-ghost btn-danger" onClick={handleRevert} disabled={reverting}>
              {reverting ? h.reverting : h.revert}
            </button>
          </div>
        )}

        {archived.length === 0 ? (
          <p className="empty">{h.empty}</p>
        ) : (
          <div className="history-layout">
            <ul className="history-list">
              {archived.map(m => (
                <li key={m.id}>
                  <button type="button"
                    className={'history-item' + (m.id === selectedId ? ' is-selected' : '')}
                    aria-pressed={m.id === selectedId}
                    onClick={() => setSelectedId(m.id)}>
                    <span className="history-item-bank">{bankLabel(m)}</span>
                    <span className="history-item-dates">{dateRange(m)}</span>
                  </button>
                </li>
              ))}
            </ul>

            {selected && (
              <div className="history-detail">
                <div className="history-detail-head">
                  <span className="agreement-status is-closed">{h.closed}</span>
                  <span className="history-detail-name">{selected.label || c.mortgageFallback}</span>
                  <span className="history-detail-bank">{bankLabel(selected)}</span>
                  <span className="history-detail-range">{dateRange(selected)}</span>
                </div>

                <h4 className="history-section-head">{h.parts}</h4>
                {detailParts.length === 0 ? <p className="empty">{h.noParts}</p> : (
                  <ul className="history-parts">
                    {detailParts.map(p => {
                      const per = effectiveRatePeriod(p, periods)
                      const myPeriods = detailPeriods(p.id)
                      return (
                        <li key={p.id} className="history-part">
                          <div className="history-part-head">
                            <span className="ld-name">{p.label || c.noName}{p.loan_number && <span className="ld-loanno">#{p.loan_number}</span>}</span>
                            <span className="history-part-bal">{fmtMoney(partBalance(p, payments))}</span>
                            {per?.rate != null && <span className="ld-rate">{fmtPct(per.rate)}</span>}
                            <button type="button" className="icon-btn" title={h.editPart} aria-label={h.editPart}
                              onClick={() => onEditPart(p.id)}><Icon icon={Pencil} /></button>
                          </div>
                          {myPeriods.length > 0 && (
                            <ul className="history-periods">
                              {myPeriods.map(r => (
                                <li key={r.id}>
                                  <span>{r.start_date || '—'} → {r.end_date || h.now}</span>
                                  <span>{r.rate != null ? fmtPct(r.rate) : '—'} · {r.rate_type === 'bunden' ? t.rateTypeCap.bunden : t.rateTypeCap.rörlig}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}

                <h4 className="history-section-head">{h.transactions} <span className="count-pill">{detailPayments.length}</span></h4>
                {detailPayments.length === 0 ? <p className="empty">{h.noTransactions}</p> : (
                  <div className="table-wrap">
                    <table className="data-table history-payments">
                      <thead><tr><th className="col-date">{c.date}</th><th>{c.type}</th><th className="num">{c.amount}</th><th className="col-act" /></tr></thead>
                      <tbody>
                        {detailPayments.map(p => (
                          <tr key={p.id}>
                            <td className="col-date">{p.date || '—'}</td>
                            <td><span className={'kind-tag kind-' + (p.kind || 'other')}>{kindLabel(p.kind, t)}</span></td>
                            <td className="num">{fmtMoney(p.amount)}</td>
                            <td className="col-act">
                              <button type="button" className="icon-btn" title={h.editTransaction} aria-label={h.editTransaction}
                                onClick={() => onEditPayment(p.id)}><Icon icon={Pencil} /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="form-hint">{h.note}</p>
              </div>
            )}
          </div>
        )}

        <div className="dialog-actions">
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>{c.close}</button>
        </div>
      </div>
      {toasts}
    </DialogShell>
  )
}
