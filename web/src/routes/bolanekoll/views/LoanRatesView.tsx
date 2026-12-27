import { useMemo, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { ArrowRightLeft, ChevronRight, History, Landmark, Percent, TriangleAlert } from 'lucide-react'
import ActionMenu from '../../../components/ActionMenu'
import AnimatedRows from '../../../components/AnimatedRows'
import Collapse from '../../../components/Collapse'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import ReadFailed from '../../../components/ReadFailed'
import { daysUntil } from '../../../lib/date'
import { effectiveRatePeriod, partBalance } from '../../../lib/mortgage'
import type { Bank, Mortgage, Payment, RatePeriod, Valuation } from '../../../lib/mortgage'
import { lapsedRateEnd } from '../comingUp'
import { fmtRate, fmtRateDate } from '../format'
import { m as bk } from '../messages'
import { rateTimeline, type PartTimeline } from '../rateTimeline'
import { fmtMoney, fmtPct } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

/** The agreement, when each part's rate changes, and what the home is worth. */
export default function LoanRatesView({
  figures, payments, periods, valuations, activeMortgage, activeBank, loaded, valuesUnknown, closedOpen, setClosedOpen, policySection,
  onExplainPart, onOpenPart, onNewRate, onEditPeriod, onOpenProfile, onOpenSurcharge, onChangeBank, onOpenHistory, onOpenValuation,
}: {
  figures: MortgageFigures
  payments: Payment[]
  periods: RatePeriod[]
  valuations: Valuation[]
  activeMortgage: Mortgage | null
  activeBank: Bank | null
  loaded: boolean
  valuesUnknown: boolean
  closedOpen: boolean
  setClosedOpen: Dispatch<SetStateAction<boolean>>
  policySection: ReactNode
  onExplainPart: (partId: string) => void
  onOpenPart: (id: string | null) => void
  onNewRate: (partId: string) => void
  onEditPeriod: (partId: string, periodId: string | null) => void
  onOpenProfile: () => void
  onOpenSurcharge: (agreement: Mortgage) => void
  onChangeBank: () => void
  onOpenHistory: () => void
  onOpenValuation: (id: string | null) => void
}) {
  const t = useMessages(bk)
  const l = t.loan
  const c = t.common
  const { today, activeParts, archivedParts, balance, blended, effectiveProfile } = figures
  const line = useMemo(() => rateTimeline(activeParts, periods, today), [activeParts, periods, today])
  const bankName = activeBank?.label || c.unknownBank

  return (
    <>
      <section className="view-first agreement-summary" role="region" aria-label={t.agreement.title}>
        <div className="view-head">
          <div>
            <h2>{activeMortgage ? bankName : t.agreement.title}</h2>
            <p className="view-soft view-small">
              {activeMortgage && <>
                <span className="agreement-name">{activeMortgage.label || c.mortgageFallback}</span>{' · '}
                <span className="agreement-status">{t.agreement.active}</span>{' · '}
                {activeMortgage.start_date && <><span className="agreement-since">{t.agreement.since(activeMortgage.start_date)}</span>{' · '}</>}
              </>}
              <span className="agreement-parts-count">{t.agreement.parts(activeParts.length)}</span>{' · '}
              <span>{l.left(fmtMoney(balance))}</span>
              {blended > 0 && <>{' · '}<span>{l.average(fmtPct(blended))}</span></>}
            </p>
          </div>
          {activeMortgage && (
            <span className="line-actions">
              {effectiveProfile && effectiveProfile.drift.length > 0 && (
                <button type="button" className="agreement-drift-badge" onClick={onOpenProfile} title={t.agreement.driftTitle}>
                  <Icon icon={TriangleAlert} size={14} className="flag-icon" />{t.agreement.driftBadge}
                </button>
              )}
              <ActionMenu label={l.menu} className="btn-quiet" items={[
                { id: 'profile', label: t.agreement.bankProfile, hint: l.profileHint(bankName), icon: Landmark, onSelect: onOpenProfile },
                { id: 'surcharge', label: t.surcharge.action, icon: Percent, onSelect: () => onOpenSurcharge(activeMortgage) },
                { id: 'change', label: t.agreement.changeBank, icon: ArrowRightLeft, onSelect: onChangeBank },
                { id: 'history', label: t.agreement.history, icon: History, onSelect: onOpenHistory },
              ]}>{l.menu}</ActionMenu>
            </span>
          )}
        </div>
        {!activeParts.length ? (
          <div className="view-empty">
            <p>{t.agreement.emptyParts}</p>
            <button type="button" className="btn-go" onClick={() => onOpenPart(null)}>{t.agreement.addPart}</button>
          </div>
        ) : (
          <div className="timeline">
            <ul>
              {line.parts.map(row => (
                <PartRow key={row.part.id} row={row} now={line.today} today={today} periods={periods}
                  balance={partBalance(row.part, payments)}
                  onExplain={() => onExplainPart(row.part.id)} onNewRate={() => onNewRate(row.part.id)}
                  onEditPeriod={id => onEditPeriod(row.part.id, id)} />
              ))}
            </ul>
            <div className="lt-axis" aria-hidden="true">
              <div>
                {line.years.map(y => <span key={y.year} style={{ left: y.at + '%' }}>{y.year}</span>)}
                <span className="is-today" style={{ left: Math.min(94, Math.max(6, line.today)) + '%' }}>{l.today}</span>
              </div>
            </div>
          </div>
        )}
        {archivedParts.length > 0 && (
          <div className="closed-parts">
            <button type="button" className="line is-button is-small avslutade-toggle" aria-expanded={closedOpen} onClick={() => setClosedOpen(v => !v)}>
              <Icon icon={ChevronRight} size={18} className="line-chevron" />
              <span className="line-text"><b>{t.agreement.closed}</b></span>
              <span className="line-number"><small>{t.agreement.parts(archivedParts.length)}</small></span>
            </button>
            <Collapse open={closedOpen} animateFirst={false} className="fold month-rows">
              {archivedParts.map(p => (
                <button key={p.id} type="button" className="line is-button is-small" aria-haspopup="dialog" onClick={() => onOpenPart(p.id)}>
                  <span className="line-text"><b className="ld-name">{p.label || c.noName}</b>{p.loan_number && <small>{l.loanNumber} {p.loan_number}</small>}</span>
                  <span className="line-number"><b>{fmtMoney(partBalance(p, payments))}</b></span>
                </button>
              ))}
            </Collapse>
          </div>
        )}
      </section>

      <Values valuations={valuations} loaded={loaded} valuesUnknown={valuesUnknown} onOpenValuation={onOpenValuation} />
      {policySection}
    </>
  )
}

function PartRow({ row, now, today, periods, balance, onExplain, onNewRate, onEditPeriod }: {
  row: PartTimeline
  /** Where today is, in percent. */
  now: number
  today: string
  periods: RatePeriod[]
  balance: number
  onExplain: () => void
  onNewRate: () => void
  onEditPeriod: (id: string) => void
}) {
  const t = useMessages(bk)
  const l = t.loan
  const { lang } = useLang()
  const { part, bars, lanes, open, gaps, upcoming, overlaps } = row
  const name = part.label || t.common.noName
  const date = (iso: string) => fmtRateDate(iso, lang)
  const current = effectiveRatePeriod(part, periods, today)
  const typed = (p: RatePeriod, cap: boolean) => (p.rate_type ? (cap ? t.rateTypeCap : t.rateType)[p.rate_type] : '')
  const terms = (p: RatePeriod, cap: boolean) => (p.end_date ? l.until(typed(p, cap), date(p.end_date)) : l.noEnd(typed(p, cap)))
  const ended = current ? null : lapsedRateEnd(part.id, periods, today)
  // What a green or grey bar can't say. In words, so never by colour alone.
  const warnings = [
    !current && (!periods.some(p => p.loan_part_id === part.id) ? l.noTerms : ended ? l.ended(date(ended)) : l.noTermsToday),
    overlaps && l.overlap,
    ...gaps.map(g => l.gap(date(g.from), date(g.to))),
    part.mortgage_id == null && t.common.notLinked,
  ].filter((w): w is string => !!w)

  return (
    <li className="lt" data-part={part.id}>
      <button type="button" className="lt-who" aria-haspopup="dialog" onClick={onExplain}>
        <b className="lt-rate">{current ? fmtRate(current.rate) : '—'}</b>
        <span className="line-text">
          <b className="ld-name">{name}</b>
          <small>{fmtMoney(balance)}</small>
          {current && <span className="visually-hidden">, {terms(current, false)}</span>}
        </span>
      </button>
      <div className="lt-track" style={{ height: `calc(${lanes} * (var(--lt-bar) + 4px) + 4px)` }}>
        {bars.map(bar => (
          <span key={bar.period.id} aria-hidden="true"
            className={'lt-bar is-' + bar.status + (bar.period.rate_type === 'bunden' ? ' is-fixed' : '')}
            style={{ left: bar.left + '%', width: bar.width + '%', top: `calc(${bar.lane} * (var(--lt-bar) + 4px) + 4px)` }}
            onClick={bar.status === 'current' ? onExplain : () => onEditPeriod(bar.period.id)}>
            <span className="lt-long">{bar.status === 'current' ? terms(bar.period, true) : fmtRate(bar.period.rate) + ' ' + typed(bar.period, false)}</span>
            <span className="lt-short">{fmtRate(bar.period.rate)}</span>
          </span>
        ))}
        {open && (
          <button type="button" className="lt-new" style={{ left: open.left + '%', width: open.width + '%' }}
            aria-label={l.newRateFor(name)} onClick={onNewRate}>
            <span className="lt-long">{l.newRate}</span><span className="lt-short">{l.newRateShort}</span>
          </button>
        )}
        <span className="lt-now" style={{ left: now + '%' }} aria-hidden="true" />
      </div>
      <div className="lt-notes">
        {current && <span className="lt-terms" aria-hidden="true">{terms(current, true)}</span>}
        {warnings.map(w => <span key={w} className="lt-warning"><Icon icon={TriangleAlert} size={14} />{w}</span>)}
        {upcoming.map(p => {
          const days = daysUntil(p.start_date, today)
          return (
            <button key={p.id} type="button" className="link-btn lt-upcoming" data-period={p.id} aria-haspopup="dialog" onClick={() => onEditPeriod(p.id)}>
              {l.upcoming(fmtRate(p.rate), typed(p, false), date(p.start_date))}{days != null && ' · ' + t.inDays(days)}
            </button>
          )
        })}
      </div>
    </li>
  )
}

function Values({ valuations, loaded, valuesUnknown, onOpenValuation }: {
  valuations: Valuation[]
  loaded: boolean
  valuesUnknown: boolean
  onOpenValuation: (id: string | null) => void
}) {
  const t = useMessages(bk)
  const l = t.loan
  const { lang } = useLang()
  const newest = useMemo(() => valuations.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))), [valuations])
  return (
    <section className="values">
      <div className="view-head">
        <h2>{l.valueTitle}</h2>
        {!valuesUnknown && valuations.length > 0 && <button type="button" className="btn-quiet" onClick={() => onOpenValuation(null)}>{l.addValue}</button>}
      </div>
      {valuesUnknown ? (
        loaded && <ReadFailed className="empty" text={t.cloud.valuesFailed} />
      ) : !valuations.length ? (
        <div className="view-empty">
          <p>{t.val.empty}</p>
          <button type="button" className="btn-go" onClick={() => onOpenValuation(null)}>{l.addValue}</button>
        </div>
      ) : (
        <AnimatedRows rows={newest} className="lines">
          {(v, i) => {
            const before = newest[i + 1]
            const change = before ? (Number(v.value) || 0) - (Number(before.value) || 0) : 0
            return (
                <button type="button" className={'line is-button value-row' + (v.is_purchase ? ' is-purchase' : '')} aria-haspopup="dialog" onClick={() => onOpenValuation(v.id)}>
                  <span className="line-text">
                    <b>{fmtMoney(v.value)}</b>
                    <small><span className="col-date">{v.date ? fmtRateDate(v.date, lang) : '—'}</span>{v.note && ' · ' + v.note}</small>
                  </span>
                  <span className="line-number">
                    {v.is_purchase ? <small>{l.purchase}</small>
                      : change !== 0 && <small className={change > 0 ? 'is-up' : ''}>{(change > 0 ? '+' : '') + fmtMoney(change)}</small>}
                  </span>
                </button>
            )
          }}
        </AnimatedRows>
      )}
    </section>
  )
}
