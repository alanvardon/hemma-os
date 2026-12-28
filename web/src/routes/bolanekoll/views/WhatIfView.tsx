import { useEffect, useRef, useState } from 'react'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { CURRENCY_SUFFIX } from '../../../lib/format'
import { parseAmount } from '../../../lib/mortgage'
import { listJoin } from '../format'
import { m as bk } from '../messages'
import { currencyState, fmtMoney, fmtPct, M, monthsToWhen } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'
import { rateFixed, type WhatIfRate } from '../useWhatIfRate'
import DebtChart from './DebtChart'
import WhatIfSlider from '../../../components/WhatIfSlider'

const RATE_MAX = 10
const EXTRA_MAX = 15_000

// With öre, so that every row and column adds up as it is shown.
const cell = (n: number) => n.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const change = (n: number) => n.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })
const amountText = (n: number) => n.toLocaleString('sv-SE', { maximumFractionDigits: 2 })

/** What a different rate or a larger amortisation would mean, beside today. */
export default function WhatIfView({ figures, hasValuation, deduct, rate, extraAmort, setExtraAmort, onShowTable }: {
  figures: MortgageFigures
  hasValuation: boolean
  deduct: boolean
  rate: WhatIfRate
  extraAmort: string
  setExtraAmort: (value: string) => void
  onShowTable: () => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const p = t.proj
  const {
    today, activeParts, balance, blended, hypRate, shownRate, extra, amortization, partsWithoutAmount, whatIf, debtPlan, debtOverTime,
    missingRate, missingCurrentRate, prognos, forecast,
  } = figures
  const { today: now, hyp } = debtPlan

  const extraBefore = useRef(extraAmort)
  const extraAmount = parseAmount(extraAmort)
  const extraInvalid = extraAmort.trim() !== '' && !(extraAmount >= 0)
  const payoff = (months: number | null) => (months == null ? p.never : monthsToWhen(months, lang))
  const shift = (from: number | null, to: number | null) => {
    if (from === to) return p.sameDate
    if (from == null || to == null) return '—'
    const months = Math.abs(to - from)
    return (to < from ? p.earlier : p.later)(Math.floor(months / 12), months % 12)
  }
  const names = (parts: { label: string }[]) => listJoin(parts.map(part => part.label || t.common.partFallback), t.and)

  const more = whatIf ? Math.round(whatIf.diff.gross) : 0
  const difference = more > 0 ? p.more(fmtMoney(more)) : more < 0 ? p.less(fmtMoney(-more)) : p.same
  const result = whatIf ? p.announce(fmtMoney(whatIf.hyp.gross), difference, payoff(hyp.payoff_months)) : `${p.payoff}: ${payoff(hyp.payoff_months)}.`
  // Read out once the value has been still for a moment, not for every step of a drag.
  const [announced, setAnnounced] = useState(result)
  useEffect(() => {
    const timer = setTimeout(() => setAnnounced(result), 900)
    return () => clearTimeout(timer)
  }, [result])

  if (!activeParts.length) return <section className="view-first"><p className="view-empty">{p.noParts}</p></section>

  const currency = CURRENCY_SUFFIX[currencyState.current] || 'kr'
  const money = (key: string, label: string, values: { today: number; hyp: number; diff: number }, yearly?: number, className?: string) => (
    <tr key={key} className={className}>
      <th scope="row">{label}</th>
      <td>{cell(values.today)}</td>
      <td className="is-hyp">{cell(values.hyp)}</td>
      <td>{change(values.diff)}{!!yearly && <small>{p.perYear((yearly > 0 ? '+' : '') + fmtMoney(yearly))}</small>}</td>
    </tr>
  )
  const date = (key: string, label: string, from: number | null, to: number | null, text: (months: number | null) => string) => (
    <tr key={key}>
      <th scope="row">{label}</th><td>{text(from)}</td><td className="is-hyp">{text(to)}</td><td>{from == null && to == null ? text(null) === p.never ? p.sameDate : '—' : shift(from, to)}</td>
    </tr>
  )
  const group = (title: string) => <tr className="whatif-group"><th scope="rowgroup" colSpan={4}>{title}</th></tr>
  const row = (key: 'interest' | 'amortization' | 'gross' | 'net') => ({ today: whatIf!.today[key], hyp: whatIf!.hyp[key], diff: whatIf!.diff[key] })
  const withoutRate = [...missingRate, ...missingCurrentRate]

  return (<>
    <section className="view-first">
      <div className="view-head">
        <div>
          <h2>{p.title}</h2>
          <p className="view-soft view-small">{p.note}</p>
        </div>
        <button type="button" className="link-btn" onClick={() => { setExtraAmort(''); rate.reset() }}>{p.reset}</button>
      </div>

      <div className="whatif">
        <div className="whatif-controls">
          {whatIf && (
            <WhatIfSlider id="whatIfRate" label={p.rate} fieldLabel={p.rateField} unit="%" value={hypRate} max={RATE_MAX} step={0.05} fine={0.01}
              text={shownRate} valueText={fmtPct(hypRate)} invalid={rate.error != null} errorId="whatIfRate-error"
              onGrab={rate.grab} onCancel={rate.cancel} onMove={v => rate.move(rateFixed(v))} onText={rate.move} onRelease={() => rate.commit(blended)}
              onEnter={() => (rate.error === 'failed' ? rate.retry() : rate.commit(blended))}>
              {rate.error && (
                <div className="whatif-error">
                  <p id="whatIfRate-error" role="alert">{rate.error === 'invalid' ? t.page.scenarioRateInvalid : t.page.scenarioRateFailed}</p>
                  {rate.error === 'failed' && <button type="button" className="link-btn" onClick={rate.retry}>{p.saveAgain}</button>}
                </div>
              )}
            </WhatIfSlider>
          )}
          <WhatIfSlider id="extraAmort" label={p.extra} fieldLabel={p.extraField} unit={currency} value={extra} max={EXTRA_MAX} step={250} fine={250}
            text={extraAmort} valueText={fmtMoney(extra)} invalid={extraInvalid} errorId="extraAmort-error"
            onGrab={() => { extraBefore.current = extraAmort }} onCancel={() => setExtraAmort(extraBefore.current)}
            onMove={v => setExtraAmort(amountText(v))} onText={setExtraAmort}
            onRelease={() => { if (extraAmount >= 0) setExtraAmort(amountText(extraAmount)) }}>
            {extraInvalid && <div className="whatif-error"><p id="extraAmort-error" role="alert">{p.extraInvalid}</p></div>}
          </WhatIfSlider>
          <div className="whatif-tries">
            {whatIf && <button type="button" className="btn-quiet" onClick={() => rate.choose(blended + 1, blended)}>{p.tryUp}</button>}
            {whatIf && <button type="button" className="btn-quiet" onClick={() => rate.choose(5, blended)}>{p.tryFive}</button>}
            <button type="button" className="btn-quiet" onClick={() => setExtraAmort(amountText(3_000))}>{p.tryExtra(fmtMoney(3_000))}</button>
          </div>
        </div>
        {whatIf ? (
          <div className="whatif-result">
            <p className="view-soft view-small">{p.monthly}</p>
            <p className="big">{M(whatIf.hyp.gross)}</p>
            <p className="whatif-difference">{difference}</p>
          </div>
        ) : balance > 0 && <p className="view-note">{p.noRate}</p>}
        <p className="visually-hidden" role="status">{announced}</p>
      </div>

      <table className="whatif-table">
        <thead>
          <tr>
            <td />
            <th scope="col">{p.today}{whatIf && <small>{fmtPct(blended)}</small>}</th>
            <th scope="col" className="is-hyp">{p.hyp}{whatIf && <small>{fmtPct(hypRate)}</small>}</th>
            <th scope="col">{p.diff}</th>
          </tr>
        </thead>
        <tbody>
          {group(p.inMonth(p.toBank, currency))}
          {whatIf ? (<>
            {money('interest', t.kinds.interest, row('interest'))}
            {money('amortisation', t.insights.amortisation, row('amortization'))}
            {money('gross', p.sum, row('gross'), whatIf.diffYear, 'is-sum')}
            {deduct && money('deduction', t.insights.deduction, { today: -whatIf.today.deduction, hyp: -whatIf.hyp.deduction, diff: -whatIf.diff.deduction })}
            {deduct && money('net', p.afterDeduction, row('net'), undefined, 'is-sum')}
          </>) : money('amortisation', t.insights.amortisation, { today: now.per_month, hyp: hyp.per_month, diff: hyp.per_month - now.per_month })}
        </tbody>
        {whatIf?.household && (
          <tbody>
            {group(p.inMonth(p.householdShare, currency))}
            {money('household', p.yourShare, whatIf.household, whatIf.household.diffYear)}
          </tbody>
        )}
        <tbody>
          {group(p.plan)}
          {date('payoff', p.payoff, now.payoff_months, hyp.payoff_months, payoff)}
          {hasValuation && date('ltv70', p.ltv70, now.ltv70_months, hyp.ltv70_months, months => monthsToWhen(months, lang))}
          {hasValuation && date('ltv50', p.ltv50, now.ltv50_months, hyp.ltv50_months, months => monthsToWhen(months, lang))}
        </tbody>
      </table>
      <div className="whatif-notes">
        <p>
          {amortization.source === 'set' ? p.amountSet : p.amountPaid}
          {partsWithoutAmount.length > 0 && ' ' + p.amountMissing(names(partsWithoutAmount))}
          {hasValuation && ' ' + p.valueFlat}
        </p>
        {whatIf && withoutRate.length > 0 && <p>{p.partsNoRate(names(withoutRate))}</p>}
        {whatIf?.household && <p>{p.householdNote}</p>}
      </div>
    </section>

    <section>
      <div className="view-head">
        <h2>{p.debtTitle}</h2>
        {debtOverTime && <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onShowTable}>{t.overview.asTable}</button>}
      </div>
      {debtOverTime
        ? <DebtChart debt={debtOverTime} same={now.per_month === hyp.per_month} today={today}
            ariaLabel={p.chartAria(payoff(now.payoff_months), payoff(hyp.payoff_months))} />
        : now.flat && <p className="view-empty">{p.flat}</p>}
      {prognos.rows.length > 0 && (
        <p className="view-note whatif-forecast">
          {p.forecastLead}{p.forward(fmtMoney(forecast.interest))}
          {deduct && p.afterDeductionShort(fmtMoney(forecast.net))}
          {forecast.assumed && p.assumed}
        </p>
      )}
    </section>
  </>)
}
