import { useMemo, useState, type ReactNode } from 'react'
import { Check, Pencil } from 'lucide-react'
import DialogShell from '../../../components/DialogShell'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../../components/PanelParts'
import { PersonLabel } from '../../../components/PersonBadge'
import {
  effectiveRatePeriod, partBalance, totalAmortized,
  type LoanPart, type Mortgage, type MortgageSettings, type Owner, type Payment, type RatePeriod, type Valuation,
} from '../../../lib/mortgage'
import { CURRENCY_SUFFIX } from '../../../lib/format'
import { chargeKey, type ChargeDraft } from '../chargeEdit'
import { roundsCleanly } from '../explain'
import { amortisationShare, fmtChargeMonth, fmtRate, fmtRateDate, monthInText } from '../format'
import { interestDeductionIn, type BridgePeriod } from '../growth'
import { m as bk } from '../messages'
import { currencyState, fmtMoney, fmtPct, kindLabel, M, P } from '../shared'
import type { MortgageFigures, PendingEntry } from '../useMortgageFigures'
import { debtByYear } from '../whatIf'
import ChargeEditor from './ChargeEditor'
import Rows from './Rows'

/** What the panel explains: a number on Overview, the next charge of a part, or a loan part. */
export type Explained =
  | { what: 'equity' | 'debt' | 'paid' | 'interest' | 'rate' | 'req' | 'table' | 'debts' }
  | { what: 'charge' | 'part'; partId: string }

const explainedKey = (e: Explained) => e.what + ('partId' in e ? ':' + e.partId : '')

/** Money whose rows add up on screen: with öre when whole kronor would be 1 kr off. */
function moneyIn(rows: number[], total: number): (n: number) => ReactNode {
  if (roundsCleanly(rows, total)) return n => M(n)
  const suffix = ' ' + (CURRENCY_SUFFIX[currencyState.current] || 'kr')
  return n => n.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + suffix
}

/** Beside the page on a computer, so that the page stays usable while it is open. */
export default function ExplainPanel({
  open, explained, onClose, figures, payments, periods, valuations, settings, activeMortgage, bridgePeriod, interest,
  onEnableTracking, onAskSurcharge, onApprove, onDraft, onEditPart, onNewRate, onOpenValuation, toasts,
}: {
  open: boolean
  /** Kept after closing, so that the panel doesn't empty on its way out. */
  explained: Explained | null
  onClose: () => void
  figures: MortgageFigures
  payments: Payment[]
  periods: RatePeriod[]
  valuations: Valuation[]
  settings: MortgageSettings
  activeMortgage: Mortgage | null
  bridgePeriod: BridgePeriod
  interest: number
  onEnableTracking: () => void
  onAskSurcharge: (agreement: Mortgage) => void
  onApprove: (entries: PendingEntry[]) => void
  /** A change to a proposed charge, by chargeKey. Null takes it back. */
  onDraft: (key: string, draft: ChargeDraft | null) => void
  onEditPart: (id: string) => void
  onNewRate: (partId: string) => void
  onOpenValuation: (id: string | null) => void
  toasts: ReactNode
}) {
  const shared = { figures, payments, periods, valuations, settings, activeMortgage, bridgePeriod, interest }
  // The row being changed: a step inside the panel, which closing it goes back from.
  const [editing, setEditing] = useState<{ of: Explained; kind: PendingEntry['kind'] } | null>(null)
  const entry = open && explained?.what === 'charge' && editing?.of === explained
    ? figures.pendingEntries.find(e => e.charge.loan_part_id === explained.partId && e.kind === editing.kind) : undefined
  const back = () => setEditing(null)
  const content = explained && (() => {
    if (entry) {
      const change = (draft: ChargeDraft | null) => { onDraft(chargeKey(entry.charge), draft); back() }
      return <ChargeEditor entry={entry} figures={figures} payments={payments} onSave={change} onReset={() => change(null)} onBack={back} />
    }
    switch (explained.what) {
      case 'equity': return <EquityWhy {...shared} onEnableTracking={onEnableTracking} />
      case 'debt': return <DebtWhy {...shared} />
      case 'paid': return <PaidWhy {...shared} onOpenValuation={onOpenValuation} />
      case 'interest': return <InterestWhy {...shared} />
      case 'rate': return <RateWhy {...shared} />
      case 'req': return <RequirementWhy {...shared} onAskSurcharge={onAskSurcharge} />
      case 'table': return <OwnershipTable {...shared} />
      case 'debts': return <DebtTable {...shared} />
      case 'charge': return <ChargeDetails {...shared} partId={explained.partId} onApprove={onApprove} onEdit={kind => setEditing({ of: explained, kind })} />
      case 'part': return <PartDetails {...shared} partId={explained.partId} onEditPart={onEditPart} onNewRate={onNewRate} />
    }
  })()
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={entry ? back : onClose} className="bk-explain"
      contentKey={explained ? explainedKey(explained) + (entry ? ':' + entry.kind : '') : undefined}>
      {content}
      {toasts}
    </DialogShell>
  )
}

interface Shared {
  figures: MortgageFigures
  payments: Payment[]
  periods: RatePeriod[]
  valuations: Valuation[]
  settings: MortgageSettings
  activeMortgage: Mortgage | null
  bridgePeriod: BridgePeriod
  interest: number
}

/** One person's share of the same total, both always shown. */
function People({ figures, split, basis }: {
  figures: MortgageFigures
  split: { a: number; b: number; a_pct: number; b_pct: number }
  basis: 'market' | 'cost'
}) {
  const { me, isSelf, isOther, ownerName } = figures
  const money = moneyIn([split.a, split.b], split.a + split.b)
  const person = (o: Owner) => (
    <div key={o} className={'sum-row split-card' + (me === o ? ' is-accent' : '')}>
      <dt>
        <PersonLabel className="split-name" name={ownerName(o)} self={isSelf(o)} other={isOther(o)}
          suffix={<span className="split-pct"> · {fmtPct(split[`${o}_pct`])}</span>} />
      </dt>
      <dd className="split-val" {...{ [basis === 'market' ? 'data-owner-market-capital' : 'data-owner-cost-capital']: o }}>{money(split[o])}</dd>
    </div>
  )
  return <dl className="sum">{person('a')}{person('b')}</dl>
}

function EquityWhy({ figures, valuations, settings, onEnableTracking }: Shared & { onEnableTracking: () => void }) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const w = t.why
  const { value, balance, eq, marketSplit } = figures
  const money = moneyIn([value, -balance], eq)
  // The one `propertyValue` uses: the latest date, and the first of several.
  const latest = valuations.reduce<Valuation | null>((best, v) => (v.date && (!best || v.date > best.date) ? v : best), null)
  return (<>
    <PanelHeader title={w.equity} />
    <PanelBody>
      <p className="panel-note">{t.dash.label}</p>
      <Rows rows={[
        { key: 'value', label: w.value, value: money(value) },
        { key: 'debt', label: w.debt, value: money(-balance) },
        { key: 'total', label: w.equity, value: money(eq), total: true },
      ]} />
      {latest && <p className="panel-note">{w.valueNote(fmtRateDate(latest.date, lang))}</p>}
      <h4 className="panel-sub">{settings.track_contributions ? w.between : t.dash.splitLabel}</h4>
      {settings.track_contributions ? (<>
        <People figures={figures} split={marketSplit} basis="market" />
        <p className="panel-note">{w.split}</p>
      </>) : (
        <button type="button" className="link-btn split-cta" onClick={onEnableTracking}>{t.dash.splitCta}</button>
      )}
    </PanelBody>
  </>)
}

function DebtWhy({ figures, payments }: Shared) {
  const t = useMessages(bk)
  const { activeParts, balance, hasValuation, value, ltv, amortized } = figures
  const each = activeParts.map(p => ({ p, bal: partBalance(p, payments) }))
  const money = moneyIn(each.map(e => e.bal), balance)
  return (<>
    <PanelHeader title={t.why.debtTitle} />
    <PanelBody>
      <Rows rows={[
        ...each.map(({ p, bal }) => ({ key: p.id, label: p.label || t.common.noName, value: money(bal) })),
        { key: 'total', label: t.dash.remainingDebt, value: money(balance), total: true },
      ]} />
      <Rows rows={[
        { key: 'value', label: t.dash.propertyValue, value: hasValuation ? M(value) : '—' },
        { key: 'ltv', label: t.dash.ltv, value: hasValuation ? P(ltv) : '—' },
        { key: 'amortised', label: t.dash.totalAmortised, value: M(amortized) },
      ]} />
      <p className="panel-note">{t.why.ltvNote}</p>
    </PanelBody>
  </>)
}

function PaidWhy({ figures, settings, onOpenValuation }: Shared & { onOpenValuation: (id: string | null) => void }) {
  const t = useMessages(bk)
  const { hasPurchase, price, deposit, costBasisEq, ownedPct, cbSplit } = figures
  const since = Math.round((costBasisEq - deposit) * 100) / 100
  const money = moneyIn([deposit, since], costBasisEq)
  return (<>
    <PanelHeader title={t.overview.paid} />
    <PanelBody>
      {!hasPurchase ? (<>
        <p className="cb-sub"><span className="cb-label">{t.dash.costBasis}</span>{t.dash.cbNoPurchase}</p>
        <button type="button" className="btn-quiet" onClick={() => onOpenValuation(null)}>{t.loan.addValue}</button>
      </>) : (<>
        <p className="panel-note cb-label">{t.dash.costBasis}</p>
        <Rows rows={[
          { key: 'deposit', label: t.kinds.down_payment, value: money(deposit) },
          { key: 'since', label: t.why.paidOff, value: money(since) },
          { key: 'total', label: t.agreement.insatt, value: money(costBasisEq), total: true },
        ]} />
        <p className="cb-sub">{P(ownedPct)}{t.dash.cbOf}{M(price)}{t.dash.cbPaidIn}{M(deposit)}{t.dash.cbPlus}{t.why.paidNote}</p>
        {settings.track_contributions && (<>
          <h4 className="panel-sub">{t.why.between}</h4>
          <People figures={figures} split={cbSplit} basis="cost" />
        </>)}
      </>)}
    </PanelBody>
  </>)
}

function InterestWhy({ figures, payments, settings, bridgePeriod, interest }: Shared) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const { lastCost } = figures
  const deduction = settings.ranteavdrag ? interestDeductionIn(bridgePeriod, payments, figures.today) : 0
  const after = Math.round((interest - deduction) * 100) / 100
  const money = moneyIn([interest, -deduction], after)
  const month = lastCost && moneyIn([lastCost.interest, lastCost.amortization, -lastCost.deduction], lastCost.net)
  return (<>
    <PanelHeader title={t.overview.interest[bridgePeriod]} />
    <PanelBody>
      <Rows rows={[
        { key: 'paid', label: t.insights.interestPaid, value: money(interest) },
        settings.ranteavdrag && { key: 'deduction', label: t.insights.deduction, value: money(-deduction) },
        settings.ranteavdrag && { key: 'after', label: t.why.after, value: money(after), total: true },
      ]} />
      {settings.ranteavdrag && bridgePeriod !== 'ytd' && <p className="panel-note">{t.why.deductionNote}</p>}
      {lastCost && month && (<>
        <h4 className="panel-sub">{t.why.latest(monthInText(lastCost.month, lang, t))}</h4>
        <Rows rows={[
          { key: 'interest', label: t.kinds.interest, value: month(lastCost.interest) },
          lastCost.amortization > 0 && { key: 'amortisation', label: t.insights.amortisation, value: month(lastCost.amortization) },
          settings.ranteavdrag && { key: 'deduction', label: t.insights.deduction, value: month(-lastCost.deduction) },
          { key: 'net', label: settings.ranteavdrag ? t.insights.latestNet : t.insights.latest, value: month(lastCost.net), total: true },
        ]} />
      </>)}
    </PanelBody>
  </>)
}

function RateWhy({ figures, periods, payments }: Shared) {
  const t = useMessages(bk)
  const { activeParts, blended, today } = figures
  const each = activeParts.map(p => ({ p, bal: partBalance(p, payments), now: effectiveRatePeriod(p, periods, today) }))
  const without = each.filter(e => !e.now)
  return (<>
    <PanelHeader title={t.why.average} />
    <PanelBody>
      <Rows rows={[
        ...each.flatMap(({ p, bal, now }) => (now ? [{
          key: p.id,
          label: <>{(p.label || t.common.noName) + (now.rate_type ? ' · ' + t.rateType[now.rate_type] : '')}<small>{t.loan.left(fmtMoney(bal))}</small></>,
          value: now.rate == null ? '—' : P(now.rate),
        }] : [])),
        { key: 'total', label: t.why.average, value: P(blended), total: true },
      ]} />
      <p className="panel-note">{t.why.averageNote}</p>
      {without.length > 0 && <p className="panel-note">{t.why.noRate(without.map(e => e.p.label || t.common.partFallback).join(', '))}</p>}
    </PanelBody>
  </>)
}

function RequirementWhy({ figures, activeMortgage, onAskSurcharge }: Shared & { onAskSurcharge: (agreement: Mortgage) => void }) {
  const t = useMessages(bk)
  const { krav } = figures
  const extra = krav.surcharge === 'applies' || krav.surcharge === 'unanswered' ? 1 : 0
  return (<>
    <PanelHeader title={t.insights.amortReq} />
    <PanelBody>
      <Rows rows={[
        { key: 'base', label: t.why.requirementBase(fmtPct(krav.ltv)), value: krav.required_pct - extra + ' %' },
        extra > 0 && { key: 'extra', label: t.why.requirementExtra, value: extra + ' %' },
        {
          key: 'total', className: 'krav-total', total: true, label: t.why.total,
          value: krav.exempt ? t.insights.amortExempt : krav.required_pct + ' % · ' + fmtMoney(krav.required_annual) + t.insights.perYear,
        },
      ]} />
      {krav.surcharge === 'unanswered' && activeMortgage && (
        <button type="button" className="btn-quiet krav-ask" onClick={() => onAskSurcharge(activeMortgage)}>{t.surcharge.ask}</button>
      )}
      <Rows rows={[{ key: 'actual', label: t.why.requirementActual, value: fmtMoney(krav.actual_annual) }]} />
      <p className="panel-note">{t.why.requirementNote}</p>
    </PanelBody>
  </>)
}

function OwnershipTable({ figures }: Shared) {
  const t = useMessages(bk)
  const { chartData, me, other, isSelf, ownerName } = figures
  const cell = (n: number) => Math.round(n).toLocaleString('sv-SE')
  const rows = useMemo(() => chartData.slice().reverse(), [chartData])
  return (<>
    <PanelHeader title={t.chart.title} />
    <PanelBody>
      <table className="own-table">
        <thead>
          <tr>
            <th scope="col">{t.why.monthColumn}</th>
            <th scope="col">{isSelf(me) ? t.common.self(ownerName(me)) : ownerName(me)}</th>
            <th scope="col">{ownerName(other)}</th>
            <th scope="col">{t.chart.bank}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => <tr key={i}><th scope="row">{r.label}</th><td>{cell(r.mine)}</td><td>{cell(r.partner)}</td><td>{cell(r.bank)}</td></tr>)}
        </tbody>
      </table>
      <p className="panel-note">{t.why.tableNote}</p>
    </PanelBody>
  </>)
}

function DebtTable({ figures }: Shared) {
  const t = useMessages(bk)
  const { debtOverTime, today } = figures
  const cell = (n: number) => Math.round(n).toLocaleString('sv-SE')
  return (<>
    <PanelHeader title={t.proj.tableTitle} />
    <PanelBody>
      <table className="own-table">
        <thead>
          <tr><th scope="col">{t.proj.yearColumn}</th><th scope="col">{t.proj.today}</th><th scope="col">{t.proj.hyp}</th></tr>
        </thead>
        <tbody>
          {debtOverTime && debtByYear(debtOverTime, today).map(r => (
            <tr key={r.year}><th scope="row">{r.year}</th><td>{cell(r.today)}</td><td>{cell(r.hyp)}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="panel-note">{t.why.tableNote}</p>
    </PanelBody>
  </>)
}

function ChargeDetails({ figures, partId, onApprove, onEdit }: Shared & {
  partId: string
  onApprove: (entries: PendingEntry[]) => void
  onEdit: (kind: PendingEntry['kind']) => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const { partNameById, pendingCharges, pendingEntries } = figures
  const charge = pendingCharges.find(c => c.loan_part_id === partId)
  const entries = pendingEntries.filter(e => e.charge.loan_part_id === partId)
  return (<>
    <PanelHeader title={partNameById(partId)} />
    <PanelBody>
      {charge && (<>
        <p className="panel-note">{t.overview.charge('~' + fmtMoney(charge.gross))} · {monthInText(charge.next_date.slice(0, 7), lang, t)}</p>
        <ul className="charge-rows">
          {entries.map(e => {
            const r = e.charge
            const isInterest = e.kind === 'interest'
            const pct = isInterest ? r.rate : amortisationShare(r)
            return (
              <li key={e.kind} className="prognos-row">
                <span className="line-text">
                  <b className={'kind-' + e.kind}>{kindLabel(e.kind, t)}</b>
                  <small>
                    <span className="col-date">{fmtChargeMonth(r.next_date, lang)}</span>
                    {pct != null && <> · <span className="col-rate">{fmtPct(pct)}</span></>}
                  </small>
                </span>
                <span className="line-number">
                  <b>{!e.edited && '~'}{fmtMoney(e.amount)}</b>
                  {e.edited ? <small className="conf-badge">{t.next.edited}</small> : isInterest ? (
                    // Plan 126 — the rate is always the entered one; the badge now
                    // reports how well the bank's day-count conventions are known.
                    <small className={'conf-badge' + (r.confidence === 'exact' ? ' is-exact' : '')}>{r.confidence === 'exact' ? t.next.exact : t.next.est}</small>
                  ) : r.amortization_source === 'declared' && <small className="conf-badge is-exact">{t.next.declared}</small>}
                </span>
                <span className="charge-actions">
                  <button type="button" className="icon-button" aria-label={t.next.editRow(kindLabel(e.kind, t))} title={t.next.editRow(kindLabel(e.kind, t))}
                    onClick={() => onEdit(e.kind)}><Icon icon={Pencil} size={18} /></button>
                  <button type="button" className="icon-button is-approve" aria-label={t.next.approveRow(kindLabel(e.kind, t))} title={t.next.approveRow(kindLabel(e.kind, t))}
                    onClick={() => onApprove([e])}><Icon icon={Check} size={20} /></button>
                </span>
              </li>
            )
          })}
        </ul>
        <p className="panel-note">{charge.confidence === 'exact' ? t.next.exactTitle : t.next.estTitle}.</p>
        {charge.amortization_source === 'declared' && <p className="panel-note">{t.next.declaredTitle}.</p>}
      </>)}
    </PanelBody>
    {entries.length > 1 && (
      <PanelFooter>
        <button type="button" className="btn btn-primary" onClick={() => onApprove(entries)}>{t.ledger.approvePart(partNameById(partId))}</button>
      </PanelFooter>
    )}
  </>)
}

function PartDetails({ figures, partId, payments, periods, onEditPart, onNewRate }: Shared & {
  partId: string
  onEditPart: (id: string) => void
  onNewRate: (partId: string) => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const l = t.loan
  const { activeParts, today, upcoming, pendingCharges, insattShareActive, costBasisEq, balance, shareOf } = figures
  const part: LoanPart | undefined = activeParts.find(p => p.id === partId)
  if (!part) return <PanelHeader title={t.common.loanPart} />
  const bal = partBalance(part, payments)
  const now = effectiveRatePeriod(part, periods, today)
  const next = upcoming.groups.flatMap(g => g.items).filter(it => it.partId === part.id)
  const charge = pendingCharges.find(c => c.loan_part_id === part.id)
  const others = activeParts.length - 1
  return (<>
    <PanelHeader title={part.label || t.common.noName} />
    <PanelBody>
      {part.mortgage_id == null && <p className="payment-estimate-warning"><b>{t.common.notLinked}</b> · {t.agreement.notLinkedTitle}</p>}
      <Rows rows={[
        { key: 'left', label: l.leftLabel, value: fmtMoney(bal) },
        { key: 'paid', label: l.paidOff, value: fmtMoney(totalAmortized([part], payments)) },
        { key: 'rate', label: l.rate, value: now ? fmtRate(now.rate) + (now.rate_type ? ', ' + t.rateType[now.rate_type] : '') : l.noTermsToday },
        now && { key: 'end', label: l.rateEnd, value: now.end_date ? fmtRateDate(now.end_date, lang) : t.agreement.noReprice },
        ...next.map(it => ({
          key: it.period.id, label: l.then,
          value: fmtRate(it.period.rate) + (it.period.rate_type ? ', ' + t.rateType[it.period.rate_type] : '') + ' · ' + fmtRateDate(it.period.start_date, lang),
        })),
        charge && { key: 'interest', label: l.nextInterest, value: '~' + fmtMoney(charge.interest) },
        part.loan_number ? { key: 'number', label: l.loanNumber, value: part.loan_number } : null,
      ]} />
      <h4 className="panel-sub">{insattShareActive ? l.shareOfPrice : l.shareOfLoan}</h4>
      <Rows rows={[
        { key: 'part', className: 'ld-share', label: part.label || t.common.noName, value: shareOf(bal) },
        others > 0 && { key: 'others', label: l.otherParts(others), value: shareOf(balance - bal) },
        // Closes the column to 100 %: the parts cover loan/price, this is what is already paid in.
        insattShareActive && { key: 'insatt', className: 'ld-insatt', label: t.agreement.insatt, value: shareOf(costBasisEq) },
      ]} />
    </PanelBody>
    <PanelFooter>
      <button type="button" className="btn btn-ghost" onClick={() => onEditPart(part.id)}>{t.common.edit}</button>
      <button type="button" className="btn btn-primary" onClick={() => onNewRate(part.id)}>{t.page.newRate}</button>
    </PanelFooter>
  </>)
}
