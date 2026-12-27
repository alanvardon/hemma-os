import { Fragment, type Dispatch, type SetStateAction } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronRight, Pencil, Percent, TriangleAlert, X } from 'lucide-react'
import Collapse from '../../../components/Collapse'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { useConfirm } from '../../../components/useConfirm'
import { daysUntil } from '../../../lib/date'
import { effectiveRatePeriod, partBalance } from '../../../lib/mortgage'
import type { Bank, LoanPart, LoanPartGroup, Mortgage, Payment, RatePeriod } from '../../../lib/mortgage'
import { fmtRateDate, repriceLabel } from '../format'
import { m as bk } from '../messages'
import { CellReveal, fmtMoney, fmtPct } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

/** Enumeration for a short list of names: "A", "A och B", "A, B och C"
 * (English: "and"). Display formatting only — the list itself is decided in
 * lib/mortgage. */
function listJoin(names: string[], and: string): string {
  if (names.length <= 1) return names[0] ?? ''
  return names.slice(0, -1).join(', ') + and + names[names.length - 1]
}

// Mortgage agreement (loan parts nested beneath).
export default function AgreementSection({
  figures, parts, payments, periods, activeMortgage, activeBank, reduceMotion,
  expandedGroups, toggleGroup, kommandeOpen, setKommandeOpen, avslutadeOpen, setAvslutadeOpen,
  onOpenPart, onDeletePart, onNewRate, onEditPeriod, onOpenProfile, onOpenSurcharge, onChangeBank, onOpenHistory,
}: {
  figures: MortgageFigures
  parts: LoanPart[]
  payments: Payment[]
  periods: RatePeriod[]
  activeMortgage: Mortgage | null
  activeBank: Bank | null
  reduceMotion: boolean | null
  expandedGroups: Set<string>
  toggleGroup: (key: string) => void
  kommandeOpen: boolean
  setKommandeOpen: Dispatch<SetStateAction<boolean>>
  avslutadeOpen: boolean
  setAvslutadeOpen: Dispatch<SetStateAction<boolean>>
  onOpenPart: (id: string | null) => void
  onDeletePart: (id: string) => void
  onNewRate: (partId: string) => void
  onEditPeriod: (partId: string, periodId: string | null) => void
  onOpenProfile: () => void
  onOpenSurcharge: (agreement: Mortgage) => void
  onChangeBank: () => void
  onOpenHistory: () => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const c = t.common
  const confirm = useConfirm()
  const {
    today, activeViewParts, activeParts, archivedParts, effectiveProfile, missingRate, missingCurrentRate,
    upcoming, loanGroups, insattShareActive, costBasisEq, shareOf,
  } = figures

  const repriceMeta = (g: LoanPartGroup) => (
    <span className="ld-meta">
      <span className="ld-date">{g.end_date}</span>
      {g.days_left != null && <span className={'ld-countdown' + (g.expired ? ' is-expired' : '')}>{repriceLabel(g.days_left, g.expired, t)}</span>}
    </span>
  )
  // Rate pill.
  const rateBadge = (rate: number | null, type: 'rörlig' | 'bunden' | null) =>
    rate == null ? null : (
      <span className={'ld-rate' + (type === 'bunden' ? ' is-bunden' : '')}>
        {fmtPct(rate)}{type ? ' · ' + (type === 'bunden' ? t.rateType.bunden : t.rateType.rörlig) : ''}
      </span>
    )
  // `active` adds the one-click "Ny räntesats" action (plan 127 §2) — only for
  // the live Lånedelar rows, never the Avslutade (archived) list, which reuses
  // this same function for its Edit/Ta bort pair.
  const partActs = (p: LoanPart, active?: boolean) => (
    <>
      {active && (
        <button type="button" className="icon-btn" title={t.page.newRate} aria-label={t.page.newRate}
          onClick={() => onNewRate(p.id)}>
          <Icon icon={Percent} />
        </button>
      )}
      <button type="button" className="icon-btn" title={c.rowEdit} aria-label={c.rowEdit} onClick={() => onOpenPart(p.id)}><Icon icon={Pencil} /></button>
      <button type="button" className="icon-btn" data-del-part title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deletePartTitle, message: c.deletePartMessage })) onDeletePart(p.id) }}><Icon icon={X} /></button>
    </>
  )

  return (
    <section className="card">
      <div className="card-head">
        <h2>{t.agreement.title}</h2>
        <span className="count-pill">{activeViewParts.length}</span>
        <div className="card-actions">
          {(activeMortgage || parts.length > 0) && (
            <button type="button" className="btn btn-ghost" onClick={() => onOpenPart(null)}>{t.agreement.addPart}</button>
          )}
        </div>
      </div>
      {/* Plan 109c — the agreement is the visible parent: name, bank, and the
          relationship start ("hos banken sedan …", never binding-flavoured),
          with the bank profile, bank change and history actions. The convention
          controls moved into the Bankprofil modal; a compact drift badge is the
          only convention signal left on the page and opens that modal. */}
      {activeMortgage && (
        <div className="agreement-head">
          <div className="agreement-summary">
            <span className="agreement-name">{activeMortgage.label || c.mortgageFallback}</span>
            <span className="agreement-sep">·</span>
            <span className="agreement-bank">{activeBank?.label || c.unknownBank}</span>
            {activeMortgage.start_date && (
              <span className="agreement-since">{t.agreement.since(activeMortgage.start_date)}</span>
            )}
            <span className="agreement-status">{t.agreement.active}</span>
            <span className="agreement-parts-count">{t.agreement.parts(activeParts.length)}</span>
            {effectiveProfile && effectiveProfile.drift.length > 0 && (
              <button type="button" className="agreement-drift-badge" onClick={() => onOpenProfile()}
                title={t.agreement.driftTitle}><Icon icon={TriangleAlert} size={11} className="flag-icon" />{t.agreement.driftBadge}</button>
            )}
          </div>
          <div className="agreement-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenProfile()}>{t.agreement.bankProfile}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenSurcharge(activeMortgage)}>{t.surcharge.action}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChangeBank()}>{t.agreement.changeBank}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenHistory()}>{t.agreement.history}</button>
          </div>
        </div>
      )}
      {/* Plan 109c — parts without a current rate period (the state a fresh
          agreement is in right after a bank change): prompt to add räntevillkor
          so the forecast never silently reads as 0 %. Clears once every part
          has a rate period. */}
      {activeMortgage && missingRate.length > 0 && (
        <div className="missing-rate-prompt" role="status">
          <span className="missing-rate-text">
            <b>{t.agreement.missingLead}</b>{t.agreement.missingBody(missingRate.length)}
          </span>
          <span className="missing-rate-parts">
            {missingRate.map(m => (
              <button key={m.loan_part_id} type="button" className="btn btn-ghost btn-sm"
                onClick={() => onOpenPart(m.loan_part_id)}>
                {t.agreement.addTerms(m.label || c.partFallback)}
              </button>
            ))}
          </span>
        </div>
      )}
      {/* Plan 126 §2 — räntevillkor exist but none covers today (a gap, a
          lapsed timeline, an all-future one, or overlapping rows). The part
          has no current rate anywhere on the page, so say so and point at
          the periods to correct. Distinct from the prompt above, which is
          for parts with no villkor at all. */}
      {activeMortgage && missingCurrentRate.length > 0 && (
        <div className="missing-rate-prompt" role="status">
          <span className="missing-rate-text">
            <b>{t.agreement.missingTodayLead}</b>{t.agreement.missingTodayBody(listJoin(missingCurrentRate.map(m => m.label || c.partFallback), t.and))}
          </span>
          <span className="missing-rate-parts">
            {missingCurrentRate.map(m => (
              <button key={m.loan_part_id} type="button" className="btn btn-ghost btn-sm"
                onClick={() => onOpenPart(m.loan_part_id)}>
                {t.agreement.open(m.label || c.partFallback)}
              </button>
            ))}
          </span>
        </div>
      )}
      {/* Plan 127 §4 — Kommande: rate periods that have not started yet on
          the live Lånedelar rows. Default-collapsed, no empty state (the
          whole band renders only when something is actually upcoming),
          and structurally the same disclosure pattern as Avslutade below
          (chevron toggle + Collapse) so the two preview/archive bands
          read as one family. A SEPARATE table from Lånedelar, never a
          merged row, so Balance/Share still close to exactly 100 % once —
          these parts' balances are already counted in their current
          Lånedelar row. */}
      {upcoming.groups.length > 0 && (() => {
        const days = daysUntil(upcoming.earliestStartDate!, today)
        const n = upcoming.uniquePartCount
        return (
          <div className="kommande-section">
            <button type="button" className="kommande-toggle" aria-expanded={kommandeOpen}
              aria-label={t.agreement.upcomingToggle(kommandeOpen)}
              onClick={() => setKommandeOpen(v => !v)}>
              <motion.span
                className="expand-btn"
                animate={{ rotate: kommandeOpen ? 90 : 0 }}
                transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              ><Icon icon={ChevronRight} size={12} /></motion.span>
              {t.agreement.upcoming}
              {days != null && <span className="kommande-chip">{t.inDays(days)}</span>}
              <span className="count-pill">{t.agreement.parts(n)}</span>
            </button>
            <Collapse open={kommandeOpen}>
              <div className="table-wrap kommande-table-wrap">
                <table className="data-table kommande-table">
                  <thead>
                    <tr>
                      <th>{t.agreement.startDate}</th><th>{t.agreement.rate}</th><th>{c.loanPart}</th><th>{t.agreement.endDate}</th><th className="col-act"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {upcoming.groups.flatMap(g => g.items.map(it => (
                      <tr key={it.period.id}>
                        <td className="col-date">{fmtRateDate(g.start_date, lang)}</td>
                        <td>{rateBadge(it.period.rate, it.period.rate_type)}</td>
                        <td>{it.partLabel || c.noName}</td>
                        <td className="col-date">{it.period.end_date ? fmtRateDate(it.period.end_date, lang) : '—'}</td>
                        <td className="col-act">
                          <button type="button" className="icon-btn" title={c.edit} aria-label={t.agreement.editPeriodFor(it.partLabel || c.partFallback)}
                            onClick={() => onEditPeriod(it.partId, it.period.id)}>
                            <Icon icon={Pencil} />
                          </button>
                        </td>
                      </tr>
                    )))}
                  </tbody>
                </table>
              </div>
            </Collapse>
          </div>
        )
      })()}
      {!activeViewParts.length ? (
        <p className="empty">
          {activeMortgage
            ? t.agreement.emptyParts
            : t.agreement.emptyAgreement}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="data-table table-cards lanedelar-table">
            <thead><tr><th>{c.loanPart}</th><th className="num">{c.balance}</th><th className="num">{t.agreement.share}</th><th className="col-act"></th></tr></thead>
            <tbody>
              {loanGroups.map(g => {
                // Every date+rate group is a uniform collapsible folder — even a
                // one-part group — so the list reads consistently.
                const isExp = expandedGroups.has(g.key)
                return (
                  <Fragment key={g.key}>
                    <tr className={'ld-group' + (g.expired ? ' is-expired' : '') + (g.is_catchall ? ' is-catchall' : '') + (isExp ? ' is-open' : '')}>
                      <td>
                        <button type="button" className="ld-disclose" aria-expanded={isExp} title={isExp ? t.agreement.collapse : t.agreement.expand} onClick={() => toggleGroup(g.key)}>
                          <motion.span
                            className="ld-tri"
                            animate={{ rotate: isExp ? 90 : 0 }}
                            transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                          ><Icon icon={ChevronRight} size={12} /></motion.span>
                          {g.is_catchall
                            ? <span className="ld-needs">{t.agreement.noReprice}</span>
                            : <>{repriceMeta(g)}{rateBadge(g.rate, g.rate_type)}</>}
                          <span className="ld-count">{t.agreement.groupParts(g.parts.length)}</span>
                        </button>
                      </td>
                      <td className="num ld-sum">{fmtMoney(g.total_balance)}</td>
                      <td className="num ld-sum">{shareOf(g.total_balance)}</td>
                      <td className="col-act"></td>
                    </tr>
                    <AnimatePresence initial={false}>
                      {isExp && g.parts.map(p => {
                        const bal = partBalance(p, payments)
                        // Plan 126 §2 — the member badge shows the rate in
                        // force TODAY, not the newest one entered.
                        const per = effectiveRatePeriod(p, periods, today)
                        return (
                          <motion.tr key={p.id} className="ld-member">
                            <td>
                              <CellReveal reduce={reduceMotion}>
                                <span className="ld-member-label">
                                  <span className="ld-name">{p.label || c.noName}{p.loan_number && <span className="ld-loanno">#{p.loan_number}</span>}</span>
                                  {rateBadge(per?.rate ?? null, per?.rate_type ?? null)}
                                  {p.mortgage_id == null && <span className="row-flag row-flag-estimated" title={t.agreement.notLinkedTitle}><Icon icon={TriangleAlert} size={11} className="flag-icon" />{c.notLinked}</span>}
                                </span>
                              </CellReveal>
                            </td>
                            <td className="num"><CellReveal reduce={reduceMotion}>{fmtMoney(bal)}</CellReveal></td>
                            <td className="num"><CellReveal reduce={reduceMotion}>{shareOf(bal)}</CellReveal></td>
                            <td className="col-act"><CellReveal reduce={reduceMotion}>{partActs(p, true)}</CellReveal></td>
                          </motion.tr>
                        )
                      })}
                    </AnimatePresence>
                  </Fragment>
                )
              })}
              {/* Insatt kapital closes the Share column to 100 %: the loan
                  parts above cover loan/price, this row covers the equity
                  that's already been paid in (deposit + amortised). */}
              {insattShareActive && (
                <tr className="ld-insatt">
                  <td>
                    <span className="ld-member-label">
                      <span className="ld-name">{t.agreement.insatt}</span>
                      <span className="ld-count">{t.agreement.paidIn}</span>
                    </span>
                  </td>
                  <td className="num ld-sum">{fmtMoney(costBasisEq)}</td>
                  <td className="num ld-sum">{shareOf(costBasisEq)}</td>
                  <td className="col-act"></td>
                </tr>
              )}
            </tbody>
          </table>
          {archivedParts.length > 0 && (
            <div className="avslutade-section">
              <button type="button" className="avslutade-toggle" aria-expanded={avslutadeOpen} onClick={() => setAvslutadeOpen(v => !v)}>
                <motion.span
                  className="expand-btn"
                  animate={{ rotate: avslutadeOpen ? 90 : 0 }}
                  transition={reduceMotion ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                ><Icon icon={ChevronRight} size={12} /></motion.span> {t.agreement.closed} <span className="count-pill">{archivedParts.length}</span>
              </button>
              <Collapse open={avslutadeOpen}>
                <table className="data-table avslutade-table">
                  <tbody>
                    {archivedParts.map(p => {
                      const bal = partBalance(p, payments)
                      return (
                        <tr key={p.id} className="is-settled">
                          <td><span className="ld-name">{p.label || c.noName}{p.loan_number && <span className="ld-loanno">#{p.loan_number}</span>}</span></td>
                          <td className="num">{fmtMoney(bal)}</td>
                          <td className="col-act">{partActs(p)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </Collapse>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
