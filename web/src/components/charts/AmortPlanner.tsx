import { useMemo, useState } from 'react'
import type { Inputs, LumpPayment } from '../../lib/calc'
import { fmt, formatWithSpaces } from '../../lib/format'
import { CurrencyInput, NumberInput, Field } from '../fields'
import { amortSeries, solveTargetLumpSum, type TargetSolution } from './chartData'
import AmortChart from './AmortChart'
import ChartLegend from './ChartLegend'
import { useMessages } from '../LanguageProvider'
import { m } from '../messages'
import type { Messages } from '../../lib/i18n/lang'

// The fullscreen amort view: meta stats, the payoff chart, and the two
// planning tools ported from the legacy charts.js — a lump-sum list (extra
// one-off payments applied to the new mortgage) and a target-payoff solver.
interface Props {
  inputs: Inputs
  lumps: LumpPayment[]
  setLumps: (lumps: LumpPayment[]) => void
}

function solutionText(s: TargetSolution, t: Messages<typeof m.sv>['amortPlanner']): string {
  switch (s.reason) {
    case 'no-target': return t.noTarget
    case 'already': return t.already(s.payoffYear ?? 0)
    case 'unreachable': return t.unreachable
    case 'not-found': return t.notFound
    case 'found': return t.found(s.paymentYear ?? 1, s.targetYear ?? 0)
  }
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="amort-stat">
      <span className="amort-stat-label">{label}</span>
      <span className="amort-stat-val">{value}</span>
    </div>
  )
}

export default function AmortPlanner({ inputs, lumps, setLumps }: Props) {
  const data = useMemo(() => amortSeries(inputs, lumps), [inputs, lumps])
  const tm = useMessages(m)
  const t = tm.amortPlanner
  const newBalance = Math.max(0, inputs.newPrice - inputs.deposit)

  const addLump = () => setLumps([...lumps, { year: 5, amount: 100_000 }])
  const removeLump = (idx: number) => setLumps(lumps.filter((_, n) => n !== idx))
  const updateLump = (idx: number, patch: Partial<LumpPayment>) =>
    setLumps(lumps.map((l, n) => (n === idx ? { ...l, ...patch } : l)))

  // Target-payoff calculator (lump paid in year 1).
  const [targetStr, setTargetStr] = useState('')
  const [solution, setSolution] = useState<TargetSolution | null>(null)
  const calcTarget = () => setSolution(solveTargetLumpSum(inputs, parseInt(targetStr, 10) || 0))

  return (
    <>
      <div className="amort-meta">
        <div className="amort-meta-row">
          <Stat label={t.currentBalance} value={fmt(inputs.currentMortgage)} />
          <Stat label={t.amortRate} value={`${inputs.currentAmortRate}%`} />
          <Stat label={t.payoff} value={data.currentPayoff != null ? t.years(data.currentPayoff) : '—'} />
        </div>
        <div className="amort-meta-row">
          <Stat label={t.newBalance} value={fmt(newBalance)} />
          <Stat label={t.amortRate} value={`${inputs.amortRate}%`} />
          <Stat label={t.payoff} value={data.nextPayoff != null ? t.years(data.nextPayoff) : '—'} />
        </div>
      </div>

      <div className="chart-overlay-chart amort">
        <AmortChart inputs={inputs} lumps={lumps} />
      </div>
      <ChartLegend
        items={[
          { label: tm.charts.newMortgage, token: 'accent' },
          { label: tm.charts.currentMortgage, token: 'warnLight', dashed: true },
        ]}
      />

      <div className="amort-lump-section">
        <div className="amort-two-col">
          <div className="amort-lump-col">
            <div className="amort-lump-title">{t.lumpTitle}</div>
            <div className="amort-lump-hint">{t.lumpHint}</div>
            {lumps.map((ls, idx) => (
              <div className="lump-row" key={idx}>
                <Field label={t.year}>
                  <NumberInput
                    value={ls.year}
                    onChange={(v) => updateLump(idx, { year: Math.max(1, Math.round(v)) })}
                    min={1}
                    max={100}
                    step={1}
                    ariaLabel={t.lumpYearAria(idx + 1)}
                  />
                </Field>
                <Field label={t.amount}>
                  <CurrencyInput value={ls.amount} onChange={(v) => updateLump(idx, { amount: v })} ariaLabel={t.lumpAmountAria(idx + 1)} />
                </Field>
                <button className="lump-remove" title={tm.common.remove} aria-label={t.removeLump(idx + 1)} onClick={() => removeLump(idx)}>
                  ×
                </button>
              </div>
            ))}
            <button className="btn btn-ghost amort-add-btn" onClick={addLump}>
              {t.addPayment}
            </button>
          </div>

          <div className="amort-lump-divider" />

          <div className="amort-lump-col">
            <div className="amort-lump-title">{t.targetTitle}</div>
            <div className="amort-lump-hint">{t.targetHint}</div>
            <div className="amort-target-fields single">
              <div className="field">
                <label>{t.targetYear}</label>
                <div className="input-wrap has-suffix">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    placeholder={t.targetPlaceholder}
                    value={targetStr}
                    onChange={(e) => setTargetStr(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') calcTarget()
                    }}
                    aria-label={t.targetYear}
                  />
                  <span className="suffix">{t.yearsSuffix}</span>
                </div>
              </div>
            </div>
            <div className="field amort-field">
              <label>{t.lumpRequired}</label>
              <div className="input-wrap has-suffix">
                <input
                  type="text"
                  readOnly
                  className="lump-result-input"
                  placeholder="—"
                  value={solution?.amount != null ? formatWithSpaces(solution.amount) : ''}
                  aria-label={t.lumpRequired}
                />
                <span className="suffix">kr</span>
              </div>
            </div>
            {solution && (
              <div className={solution.kind === 'no-solution' ? 'amort-target-result no-solution' : 'amort-target-result has-result'}>
                {solution.kind === 'has-result' && solution.amount != null && (
                  <span className="result-amount">{fmt(solution.amount)}</span>
                )}
                {solutionText(solution, t)}
              </div>
            )}
            <button className="btn btn-ghost amort-add-btn" onClick={calcTarget}>
              {t.calculate}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
