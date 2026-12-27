import { Fragment, useMemo, type Dispatch, type SetStateAction } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronRight, Copy, EllipsisVertical, Pencil, X } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { useConfirm } from '../../../components/useConfirm'
import { extraAmorteringAllocation, isExtraAmortering } from '../../../lib/mortgage'
import type { LoanPart, MortgageSettings, Payment } from '../../../lib/mortgage'
import { m as bk } from '../messages'
import { buildPayBuckets, CellReveal, fmtMoney, kindLabel, monthLabelFor } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

// Shares one card with NextChargeSection, so the <section> is the caller's.
export default function PaymentsSection({
  figures, parts, payments, settings, reduceMotion, paymentFilter, setPaymentFilter,
  payMonthsShown, setPayMonthsShown, expandedPays, toggleExpandPay,
  onOpenPayment, onCopyPayment, onDeletePayment, onClearPayments,
}: {
  figures: MortgageFigures
  parts: LoanPart[]
  payments: Payment[]
  settings: MortgageSettings
  reduceMotion: boolean | null
  paymentFilter: string
  setPaymentFilter: (filter: string) => void
  payMonthsShown: number | 'all'
  setPayMonthsShown: Dispatch<SetStateAction<number | 'all'>>
  expandedPays: Set<string>
  toggleExpandPay: (id: string) => void
  onOpenPayment: (id: string | null) => void
  onCopyPayment: (source: Payment) => void
  onDeletePayment: (id: string) => void
  onClearPayments: () => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const c = t.common
  const confirm = useConfirm()
  const { activeViewPayments, activeParts, estimatedPaymentIds, partNameById, ownerName } = figures

  const filteredPayments = paymentFilter === 'all' ? activeViewPayments : activeViewPayments.filter(p => p.loan_part_id === paymentFilter)
  // Month buckets over the already-ordered (newest-first) filtered ledger —
  // see buildPayBuckets in shared.tsx for the grouping contract.
  const payBuckets = useMemo(() => buildPayBuckets(filteredPayments, mk => monthLabelFor(mk, lang, t)), [filteredPayments, lang, t])
  const visiblePayBucketCount = payMonthsShown === 'all' ? payBuckets.length : Math.min(payMonthsShown, payBuckets.length)
  const shownPayments = useMemo(
    () => payBuckets.slice(0, visiblePayBucketCount).flatMap(b => b.rows),
    [payBuckets, visiblePayBucketCount])
  const hiddenPayBucketCount = payBuckets.length - visiblePayBucketCount
  const nextPayBucket = payBuckets[visiblePayBucketCount] ?? null

  return (
    <>
      <div className="card-head" id="betalningar" tabIndex={-1}>
        <h2>{t.pay.title}</h2>
        <span className="count-pill">{filteredPayments.length}</span>
        <div className="card-actions">
          <Segmented value={paymentFilter} onChange={setPaymentFilter} ariaLabel={t.pay.filterAria}
            options={[{ v: 'all', label: t.pay.all }, ...activeParts.map(p => ({ v: p.id, label: p.label || t.pay.partFallback }))]} />
          <button type="button" className="btn btn-ghost" onClick={() => onOpenPayment(null)}>{t.pay.add}</button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger className="icon-btn" aria-label={t.pay.moreAria} title={t.pay.moreTitle}>
              <Icon icon={EllipsisVertical} size={16} />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="kebab-menu" align="end" sideOffset={6}>
                <DropdownMenu.Item className="kebab-item kebab-danger" disabled={!filteredPayments.length} onSelect={onClearPayments}>
                  {paymentFilter === 'all' ? t.pay.deleteAll : t.pay.deletePart(partNameById(paymentFilter))}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      <p className="contrib-note">{t.pay.note}</p>
      <motion.div key={paymentFilter} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.13, ease: [0.22, 1, 0.36, 1] }}>
        {!filteredPayments.length ? (
          <p className="empty">{payments.length ? t.pay.emptyPart : t.pay.empty}</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table table-cards payments-table">
              <thead><tr><th className="col-date">{c.date}</th><th>{c.loanPart}</th><th>{c.type}</th><th className="num">{c.amount}</th><th className="num">{c.balance}</th><th className="col-act"></th></tr></thead>
              <tbody>
                {shownPayments.map(p => {
                  const isExp = expandedPays.has(p.id)
                  return (
                  <Fragment key={p.id}>
                    <tr className={(p.is_insats ? 'is-insats' : '') + (isExp ? ' is-expanded' : '')}>
                      <td className="col-date">
                        {/* The chevron slot is reserved on EVERY row (empty
                            on non-insats rows) so the date text always
                            starts at the same x — insats rows no longer
                            shunt their date to the right. */}
                        <span className="pay-date-slot">
                          {p.is_insats && (
                            <motion.button
                              type="button"
                              className="icon-btn expand-btn"
                              title={isExp ? t.pay.hideAlloc : t.pay.showAlloc}
                              aria-expanded={isExp}
                              onClick={() => toggleExpandPay(p.id)}
                              animate={{ rotate: isExp ? 90 : 0 }}
                              transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
                            ><Icon icon={ChevronRight} size={12} /></motion.button>
                          )}
                        </span>
                        {p.date || '—'}
                      </td>
                      <td className="col-part">{partNameById(p.loan_part_id)}</td>
                      <td className="col-kind"><span className={'kind-tag kind-' + (p.kind || 'other')}>{kindLabel(p.kind, t)}</span>{p.source === 'predicted' && <span className="row-flag row-flag-predicted">{t.pay.approvedForecast}</span>}{p.kind === 'amortization' && p.is_insats && <span className="row-flag row-flag-insats">{t.pay.extraFlag}</span>}{estimatedPaymentIds.has(p.id) && <span className="row-flag row-flag-estimated">{t.pay.estimatedFlag}</span>}</td>
                      <td className="num col-amount">{fmtMoney(p.amount)}</td>
                      <td className="num col-balance">{p.balance_after != null ? fmtMoney(p.balance_after) : '—'}</td>
                      <td className="col-act">
                        <button type="button" className="icon-btn" title={c.rowEdit} aria-label={c.rowEdit} onClick={() => onOpenPayment(p.id)}><Icon icon={Pencil} /></button>
                        {parts.length > 1 && (
                          <button type="button" className="icon-btn" title={t.pay.copyToParts} aria-label={t.pay.copyToParts} onClick={() => onCopyPayment(p)}><Icon icon={Copy} /></button>
                        )}
                        <button type="button" className="icon-btn" data-del-pay title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deletePaymentTitle })) onDeletePayment(p.id) }}><Icon icon={X} /></button>
                      </td>
                    </tr>
                    <AnimatePresence initial={false}>
                      {p.is_insats && isExp && (
                        <motion.tr key="detail" className="pay-detail">
                          <td colSpan={6}>
                            <CellReveal reduce={reduceMotion}>
                            <div className="pay-detail-inner">
                              {isExtraAmortering(p) ? (
                                <>
                                  {/* Extra amortering: Betald av (the bank transfer) and
                                      Fördelning (each person's paid-in capital) are two
                                      independent facts — one payer must not stand in for
                                      a two-person allocation. */}
                                  <span className="pay-detail-label">{c.paidByTransfer}</span>
                                  <span className="alloc-chip">{p.paid_by === 'joint' ? c.joint : ownerName(p.paid_by)}</span>
                                  <span className="pay-detail-label">{c.allocation}</span>
                                  {(() => {
                                    const alloc = extraAmorteringAllocation(p, settings)
                                    return (
                                      <>
                                        <span className="alloc-chip"><b>{ownerName('a')}</b> {fmtMoney(alloc.a)}</span>
                                        <span className="alloc-chip"><b>{ownerName('b')}</b> {fmtMoney(alloc.b)}</span>
                                        {alloc.provenance === 'derived' && (
                                          <span className="row-flag row-flag-estimated" title={c.derivedTitle}>{c.derived}</span>
                                        )}
                                      </>
                                    )
                                  })()}
                                </>
                              ) : (
                                <>
                                  <span className="pay-detail-label">{c.paidBy}</span>
                                  {p.paid_split ? (
                                    <>
                                      <span className="alloc-chip"><b>{ownerName('a')}</b> {fmtMoney(p.paid_split.a)}</span>
                                      <span className="alloc-chip"><b>{ownerName('b')}</b> {fmtMoney(p.paid_split.b)}</span>
                                    </>
                                  ) : (
                                    <span className="alloc-chip">{p.paid_by === 'joint'
                                      ? c.jointBySplit
                                      : <><b>{ownerName(p.paid_by === 'b' ? 'b' : 'a')}</b> {fmtMoney(p.amount)}</>}</span>
                                  )}
                                </>
                              )}
                              {p.description && <span className="pay-detail-note">{p.description}</span>}
                            </div>
                            </CellReveal>
                          </td>
                        </motion.tr>
                      )}
                    </AnimatePresence>
                  </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </motion.div>
      {/* Month disclosure (plan 115): reveal one populated month at a time,
          or all at once. Hidden entirely for a single-bucket ledger; the
          collapse action survives once more than the newest month shows. */}
      {payBuckets.length > 1 && (
        <div className="table-more">
          {hiddenPayBucketCount > 0 && nextPayBucket && (
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setPayMonthsShown(n => (n === 'all' ? n : n + 1))}>
                {t.pay.moreMonth}
                <span className="more-count">{t.pay.left(nextPayBucket.label, hiddenPayBucketCount)}</span>
              </button>
              <button type="button" className="link-btn" onClick={() => setPayMonthsShown('all')}>{t.pay.allMonths}</button>
            </>
          )}
          {visiblePayBucketCount > 1 && (
            <button type="button" className="link-btn" onClick={() => setPayMonthsShown(1)}>{t.pay.latestMonth}</button>
          )}
        </div>
      )}
    </>
  )
}
