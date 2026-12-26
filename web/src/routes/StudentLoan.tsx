import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  computeStudentLoan,
  defaultStudentLoanInputs,
  type StudentLoanInputs,
} from '../lib/studentloan'
import * as studentLoanStore from '../lib/studentloan-store'
import { stockholmTodayISO } from '../lib/date'
import { Money, Num } from '../components/AnimatedNumber'
import ExpandableChartCard from '../components/charts/ExpandableChartCard'
import ChartLegend from '../components/charts/ChartLegend'
import StudentLoanChart from '../components/charts/StudentLoanChart'
import { useTheme } from '../App'
import { useToolPageActive } from '../lib/toolTransition'
import { parseFormatted } from '../lib/format'
import Collapse from '../components/Collapse'
import PageHeader from '../components/PageHeader'
import YearlyFiguresNotice from '../components/YearlyFiguresNotice'
import ThemeToggle from '../components/ThemeToggle'
import { useSaveFlash } from '../components/useSaveFlash'
import { reportPersistenceError } from '../lib/persistence-error'
import { useMessages } from '../components/LanguageProvider'
import { studentLoanMessages } from './StudentLoan.messages'

// NOTE: uses U+00A0 no-break space so amounts don't wrap mid-number; no
// Math.round in the helper — every call site pre-rounds. Comma decimals kept
// for consistency with the app's other numeric inputs in both languages.
function formatWithSpaces(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}
function curStr(n: number): string {
  return formatWithSpaces(Math.round(n))
}
function numStr(n: number): string {
  return (Math.round(n * 100) / 100).toString().replace('.', ',')
}
function yearStr(n: number): string {
  return Math.round(n).toString()
}
function gbp(n: number, rollIn?: boolean) {
  return <Money value={n} currencySuffix="£" rollIn={rollIn} />
}
function sek(n: number, rollIn?: boolean) {
  return <Money value={n} rollIn={rollIn} />
}

type FieldKind = 'gbp' | 'sek' | 'num' | 'year'

// All the plain-number fields — excludes the boolean toggle and the optional
// SLC sanity-check figure, which get their own handlers (mixed value types on
// StudentLoanInputs would otherwise widen a generic-key computed assignment
// past what the interface allows).
type NumericInputKey = Exclude<keyof StudentLoanInputs, 'hold_threshold_flat' | 'slc_monthly_gbp'>

const RATE_STRESS_MIN = 0
const RATE_STRESS_MAX = 5

interface HydratedTextInputProps {
  id: string
  display: string
  disabled: boolean
  placeholder?: string
  onChange: (value: string) => void
}

// The persisted model is numeric, but the editing buffer deliberately remains
// text. This keeps partially typed values such as `3.` visible until blur while
// still letting a completed external hydrate replace every unfocused field.
function HydratedTextInput({ id, display, disabled, placeholder, onChange }: HydratedTextInputProps) {
  const [editing, setEditing] = useState(false)
  const [buffer, setBuffer] = useState('')

  return (
    <input
      type="text"
      id={id}
      inputMode="decimal"
      autoComplete="off"
      disabled={disabled}
      placeholder={placeholder}
      value={editing ? buffer : display}
      onFocus={() => {
        setBuffer(display)
        setEditing(true)
      }}
      onChange={(e) => {
        const next = e.target.value
        setBuffer(next)
        onChange(next)
      }}
      onBlur={() => setEditing(false)}
    />
  )
}

export default function StudentLoan() {
  const { theme } = useTheme()
  const t = useMessages(studentLoanMessages)
  const active = useToolPageActive('/student-loan')
  const [today] = useState(() => stockholmTodayISO())
  const [inputs, setInputs] = useState<StudentLoanInputs>(() => defaultStudentLoanInputs(today))
  const [hydrated, setHydrated] = useState(false)

  // Load persisted inputs once on mount (async — localStorage today, cloud
  // after the swap). Saves are imperative (in the handlers), so there's no
  // save-on-change effect to race with this hydrate.
  useEffect(() => {
    let alive = true
    void studentLoanStore.load().then(
      (saved) => {
        if (!alive) return
        if (saved) setInputs(saved)
        setHydrated(true)
      },
      () => { if (alive) setHydrated(true) },
    )
    return () => { alive = false }
  }, [])

  const { saveVisible, flashSaved } = useSaveFlash()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const reduceMotion = useReducedMotion()

  useLayoutEffect(() => {
    document.documentElement.classList.add('calc-layout')
    return () => document.documentElement.classList.remove('calc-layout')
  }, [])

  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      const paper = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()
      meta.setAttribute('content', paper)
    }
    document.title = t.documentTitle
  }, [theme, t])

  const result = useMemo(() => computeStudentLoan(inputs), [inputs])

  function saveToStorage(next: StudentLoanInputs) {
    void studentLoanStore.save(next).then(flashSaved).catch(reportPersistenceError)
  }

  function handleChange(key: NumericInputKey, value: string) {
    const parsed = parseFormatted(value)
    const next = { ...inputs, [key]: parsed }
    setInputs(next)
    saveToStorage(next)
  }

  function handleSlcChange(value: string) {
    const trimmed = value.trim()
    const next = { ...inputs, slc_monthly_gbp: trimmed === '' ? undefined : parseFormatted(value) }
    setInputs(next)
    saveToStorage(next)
  }

  function handleToggleFlat(checked: boolean) {
    const next = { ...inputs, hold_threshold_flat: checked }
    setInputs(next)
    saveToStorage(next)
  }

  function handleRateStress(value: number) {
    const next = { ...inputs, rate_stress: value }
    setInputs(next)
    saveToStorage(next)
  }

  function handleUpdateFigures(patch: Partial<StudentLoanInputs>) {
    const next = { ...inputs, ...patch }
    setInputs(next)
    saveToStorage(next)
  }

  function handleReset() {
    const d = defaultStudentLoanInputs(today)
    setInputs(d)
    saveToStorage(d)
  }

  function field(
    id: string,
    label: string,
    key: NumericInputKey,
    kind: FieldKind,
    unit: string,
    wide = false,
  ) {
    const v = inputs[key]
    const display = kind === 'gbp' || kind === 'sek' ? curStr(v) : kind === 'year' ? yearStr(v) : numStr(v)
    return (
      <div className={`field${wide ? ' field-wide' : ''}`} key={id}>
        <label htmlFor={id}>{label}</label>
        <div className="input-wrap">
          <HydratedTextInput
            id={id}
            display={hydrated ? display : ''}
            disabled={!hydrated}
            placeholder={hydrated ? undefined : t.loading}
            onChange={(value) => handleChange(key, value)}
          />
          <span className="unit">{unit}</span>
        </div>
      </div>
    )
  }

  const stressFill = (((inputs.rate_stress - RATE_STRESS_MIN) / (RATE_STRESS_MAX - RATE_STRESS_MIN)) * 100).toFixed(1) + '%'
  const effectiveRate = inputs.interest_rate + inputs.rate_stress

  const verdictText = (() => {
    if (result.recommendation === 'never') {
      return (
        <>
          {t.verdictNeverA}<strong>{result.writeoff_year}</strong>{t.verdictNeverB}
          {gbp(result.savings_gbp)}{t.verdictNeverC}{sek(result.savings_sek)}{t.verdictNeverD}
        </>
      )
    }
    if (result.recommendation === 'pay_now') {
      return (
        <>
          {t.verdictNowA}{gbp(result.savings_gbp)}{t.verdictNowC}{sek(result.savings_sek)}{t.verdictNowD}
        </>
      )
    }
    return (
      <>
        {t.verdictAtA}<strong>{result.optimal_year}</strong>{t.verdictAtB}{gbp(result.savings_gbp)}{t.verdictAtC}{sek(result.savings_sek)}{t.verdictAtD}{result.writeoff_year}{t.verdictAtE}
      </>
    )
  })()

  const heroLabel = result.recommendation === 'never' ? t.heroNever : t.heroPay

  const showPvNominalInsight = result.nominal_winner !== result.recommendation
  const nominalWinnerLabel = t.nominalWinner
  const recommendationLabel = t.recommendation

  return (
    <div className={'sl-root' + (active ? ' vt-page' : '')}>
      <PageHeader
        backTo="/student-loan"
        title={t.title}
        tagline={t.tagline}
        saveVisible={saveVisible}
        actions={<>
          <ThemeToggle />
          <button className="btn btn-ghost" onClick={handleReset} disabled={!hydrated}>{t.reset}</button>
        </>}
      />

      <div className="konsult-layout">

        {/* ── INPUTS (left rail) ─────────────────────── */}
        <div className="inputs-col">

          {hydrated && (
            <YearlyFiguresNotice tool="studentLoan" today={today} saved={inputs} onUpdate={handleUpdateFigures} />
          )}

          <div className="section">
            <div className="section-label">
              <span className="section-num">1</span>
              <span className="section-title">{t.s1Title}</span>
            </div>
            <div className="field-grid">
              {field('in-balance', t.balance, 'balance_gbp', 'gbp', '£')}
              {field('in-firstdue', t.firstDue, 'first_due_year', 'year', t.unitYear)}
              {field('in-rate', t.baseRate, 'interest_rate', 'num', '%')}
            </div>
            <div className="mini-readout">
              <div className="mini-stat">
                <span className="mini-stat-label">{t.writtenOff}</span>
                <span className="mini-stat-val">{hydrated ? <Num value={result.writeoff_year} /> : '—'}</span>
              </div>
              <div className="mini-stat">
                <span className="mini-stat-label">{t.effectiveRate}</span>
                <span className="mini-stat-val">{hydrated ? <>{numStr(effectiveRate)}&nbsp;%</> : '—'}</span>
              </div>
            </div>
          </div>

          <div className="section">
            <div className="section-label">
              <span className="section-num">2</span>
              <span className="section-title">{t.s2Title}</span>
            </div>
            <p className="section-note">
              {t.s2Note}
            </p>
            <div className="stress-slider-wrap">
              <div className="stress-slider-header">
                <span className="stress-slider-label">{t.rateStress}</span>
                <span className="stress-slider-rate">+{inputs.rate_stress.toFixed(2)}%</span>
              </div>
              <input
                type="range"
                className="stress-slider-input"
                min={RATE_STRESS_MIN}
                max={RATE_STRESS_MAX}
                step={0.05}
                value={inputs.rate_stress}
                disabled={!hydrated}
                style={{ '--fill': stressFill } as CSSProperties}
                onChange={(e) => handleRateStress(parseFloat(e.target.value))}
                aria-label={t.rateStressAria}
              />
              <div className="stress-slider-bounds">
                <span>{RATE_STRESS_MIN}%</span>
                <span>{RATE_STRESS_MAX}%</span>
              </div>
            </div>
          </div>

          <div className="section">
            <div className="section-label">
              <span className="section-num">3</span>
              <span className="section-title">{t.s3Title}</span>
            </div>
            <p className="section-note">
              {t.s3NoteA}<strong>{t.s3NoteStrong}</strong>{t.s3NoteB}
            </p>
            <div className="field-grid">
              {field('in-income', t.grossIncome, 'income_sek', 'sek', t.unitKrYear)}
              {field('in-fx', t.fx, 'fx_sek_per_gbp', 'num', t.unitKrPerGbp)}
              {field('in-growth', t.salaryGrowth, 'salary_growth_pct', 'num', t.unitPctYear)}
            </div>
            <div className="mini-readout">
              <div className="mini-stat">
                <span className="mini-stat-label">{t.incomeGbp}</span>
                <span className="mini-stat-val">{hydrated ? gbp(result.income_gbp) : '—'}</span>
              </div>
              <div className="mini-stat">
                <span className="mini-stat-label">{t.mandatedMonthly}</span>
                <span className="mini-stat-val">{hydrated ? gbp(result.monthly_repayment_gbp) : '—'}</span>
              </div>
            </div>
          </div>

          <div className="section">
            <div className="section-label">
              <span className="section-num">4</span>
              <span className="section-title">{t.s4Title}</span>
            </div>
            <p className="section-note">
              {t.s4Note}
            </p>
            <div className="field-grid">
              {field('in-threshold', t.threshold, 'se_threshold_gbp', 'gbp', t.unitGbpYear)}
            </div>
            <div className="toggle-row">
              <span className="toggle-row-label">{t.holdFlat} <span className="toggle-row-sub">{t.holdFlatSub}</span></span>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={inputs.hold_threshold_flat}
                  disabled={!hydrated}
                  onChange={(e) => handleToggleFlat(e.target.checked)}
                  aria-label={t.holdFlatAria}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className={'section section-rates' + (advancedOpen ? ' is-open' : '')}>
            <button type="button" className="section-label section-label-summary rates-toggle" aria-expanded={advancedOpen} disabled={!hydrated} onClick={() => setAdvancedOpen(v => !v)}>
              <span className="section-num">5</span>
              <span className="section-title">{t.s5Title}</span>
              <motion.span
                className="summary-caret"
                aria-hidden="true"
                animate={{ rotate: advancedOpen ? 180 : 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.2 }}
              >▾</motion.span>
            </button>
            <Collapse open={advancedOpen}>
              <p className="section-note">
                {t.s5Note}
              </p>
              <div className="field-grid">
                {field('in-opportunity', t.opportunityRate, 'opportunity_rate_pct', 'num', '%')}
                <div className="field" key="in-slc">
                  <label htmlFor="in-slc">{t.slcMonthly}</label>
                  <div className="input-wrap">
                    <HydratedTextInput
                      id="in-slc"
                      display={hydrated && inputs.slc_monthly_gbp != null ? curStr(inputs.slc_monthly_gbp) : ''}
                      disabled={!hydrated}
                      placeholder={hydrated ? '—' : t.loading}
                      onChange={handleSlcChange}
                    />
                    <span className="unit">{t.unitGbpMonth}</span>
                  </div>
                </div>
              </div>
            </Collapse>
          </div>

        </div>

        {/* ── VERDICT + CHART (right) ───────────────── */}
        <div className="ledger-col">
          {!hydrated ? (
            <div className="hero-card" style={{ minHeight: 340 }} role="status">{t.loadingLoan}</div>
          ) : <>
          <div className="hero-card">
            <div className={`verdict ${result.recommendation === 'never' ? 'verdict-good' : 'verdict-warn'}`}>
              <span className="verdict-icon">{result.recommendation === 'never' ? '✓' : '⚠'}</span>
              <span>{verdictText}</span>
            </div>
            <div className="hero-label">{heroLabel}</div>
            <div className="hero-big">{gbp(result.savings_gbp, true)}</div>
            <div className="hero-sub"><span>{sek(result.savings_sek)}</span>{t.pvSuffix}</div>

            <div className="hero-stats">
              <div className="hero-stat">
                <span className="hero-stat-val">{gbp(result.ride_it_out.nominal_gbp)}</span>
                <span className="hero-stat-label">{t.ride}<br />{t.statNominal}</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat-val">{gbp(result.pay_off_now.nominal_gbp)}</span>
                <span className="hero-stat-label">{t.now}<br />{t.statNominal}</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat-val">
                  {result.pay_off_at_optimal.payoff_year ?? '—'}
                </span>
                <span className="hero-stat-label">{t.statOptimalA}<br />{t.statOptimalB}</span>
              </div>
            </div>

            {showPvNominalInsight && (
              <p className="sl-insight">
                {t.insightA}<strong>{nominalWinnerLabel[result.nominal_winner]}</strong>
                {t.insightB}<strong>{recommendationLabel[result.recommendation]}</strong>
                {t.insightC}
              </p>
            )}

            {inputs.slc_monthly_gbp != null && (
              <p className="sl-sanity">
                {t.sanityA}{gbp(result.monthly_repayment_gbp)}{t.sanityB}{gbp(inputs.slc_monthly_gbp)}{t.sanityC}
                {Math.abs(result.monthly_repayment_gbp - inputs.slc_monthly_gbp) > inputs.slc_monthly_gbp * 0.15
                  ? t.sanityGap
                  : '.'}
              </p>
            )}
          </div>

          <ExpandableChartCard
            title={t.chartTitle}
            subtitle={t.chartSubtitle}
            preview={<StudentLoanChart inputs={inputs} result={result} compact />}
          >
            <div className="chart-overlay-chart">
              <StudentLoanChart inputs={inputs} result={result} />
            </div>
            <ChartLegend
              items={[
                { label: t.ride, token: 'accent' },
                { label: t.now, token: 'warn', dashed: true },
                { label: t.optimal, token: 'accentLight', dashed: true },
              ]}
            />
          </ExpandableChartCard>

          <div className="ledger">
            <div className="ledger-head">
              <span className="ledger-head-item">{t.headStrategy}</span>
              <span className="ledger-head-num">{t.headNominal}</span>
              <span className="ledger-head-num">{t.headPv}</span>
            </div>

            <div className="lr">
              <span className="lr-label">{t.ride} <span className="lr-en">{result.outcome === 'written_off' ? t.writtenOffGloss : t.clearsNaturallyGloss}</span></span>
              <span className="lr-num">{gbp(result.ride_it_out.nominal_gbp)}</span>
              <span className="lr-num">{gbp(result.ride_it_out.pv_gbp)}</span>
            </div>
            <div className="lr">
              <span className="lr-label">{t.now}</span>
              <span className="lr-num">{gbp(result.pay_off_now.nominal_gbp)}</span>
              <span className="lr-num">{gbp(result.pay_off_now.pv_gbp)}</span>
            </div>
            <div className={'lr' + (result.recommendation !== 'never' ? ' lr-sub lr-good' : '')}>
              <span className="lr-label">
                {t.optimal}{' '}
                <span className="lr-en">{result.pay_off_at_optimal.payoff_year ?? '—'}</span>
              </span>
              <span className="lr-num">{gbp(result.pay_off_at_optimal.nominal_gbp)}</span>
              <span className="lr-num">{gbp(result.pay_off_at_optimal.pv_gbp)}</span>
            </div>
          </div>

          <p className="ledger-foot">
            {t.foot}
          </p>
          </>}
        </div>
      </div>

      <div className="mobile-bar">
        <div className="mobile-bar-inner">
          <div className="mobile-stat">
            <span className="mobile-stat-label">{hydrated ? heroLabel : t.loadingLoan}</span>
            <span className="mobile-stat-val">{hydrated ? gbp(result.savings_gbp) : '—'}</span>
          </div>
          <div className="mobile-stat">
            <span className="mobile-stat-label">{t.writtenOff}</span>
            <span className="mobile-stat-val">{hydrated ? <Num value={result.writeoff_year} /> : '—'}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
