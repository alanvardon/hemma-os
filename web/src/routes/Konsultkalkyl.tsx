import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { computeContracting, defaultInputs, type KonsultInputs, type KonsultNumber } from '../lib/konsult'
import * as konsultStore from '../lib/konsult-store'
import { stockholmYear } from '../lib/date'
import { kommunRate, kommunTax, ownRate, tidyKommun } from '../lib/municipal-tax'
import { higherDeductionAge } from '../lib/swedish-tax'
import { swedishFigures } from '../lib/yearly-figures'
import { Money, Percent, Num } from '../components/AnimatedNumber'
import { useTheme } from '../App'
import { useToolPageActive } from '../lib/toolTransition'
import { parseFormatted } from '../lib/format'
import Collapse from '../components/Collapse'
import HydratedTextInput from '../components/HydratedTextInput'
import KommunPicker from '../components/KommunPicker'
import { ChevronDown, RotateCcw } from 'lucide-react'
import Icon from '../components/Icon'
import PageHeader from '../components/PageHeader'
import YearlyFiguresNotice from '../components/YearlyFiguresNotice'
import ThemeToggle from '../components/ThemeToggle'
import { useSaveFlash } from '../components/useSaveFlash'
import { reportPersistenceError } from '../lib/persistence-error'
import { useMessages } from '../components/LanguageProvider'
import { konsultMessages } from './Konsultkalkyl.messages'

// NOTE: uses U+00A0 no-break space (not lib/format's plain space) so amounts
// don't wrap mid-number; no Math.round — every call site pre-rounds.
function formatWithSpaces(n: number): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}
function curStr(n: number): string {
  return formatWithSpaces(Math.round(n))
}
function numStr(n: number): string {
  return (Math.round(n * 100) / 100).toString().replace('.', ',')
}
// Output figures roll their digits via NumberFlow; these helpers return the
// animated element so every {money(x)} / {pct0(x)} call site is unchanged.
function money(n: number, rollIn?: boolean) {
  return <Money value={n} rollIn={rollIn} />
}
function pct0(x: number) {
  return <Percent value={x} decimals={0} space />
}

type FieldKind = 'cur' | 'num'

export default function Konsultkalkyl() {
  const { theme } = useTheme()
  const t = useMessages(konsultMessages)
  const active = useToolPageActive('/konsultkalkyl')
  const [thisYear] = useState(() => stockholmYear())
  // `year` is the year whose amounts are used: an earlier one when `thisYear` is not in the file.
  const [{ figures, year }] = useState(() => swedishFigures(thisYear))
  const [inputs, setInputs] = useState<KonsultInputs>(() => defaultInputs(figures))
  const [hydrated, setHydrated] = useState(false)

  // Load persisted inputs once on mount (async now — localStorage today, cloud
  // after the swap). Until then every control is locked: an edit saves the whole
  // set, and would replace the saved values with the example ones.
  useEffect(() => {
    let alive = true
    void konsultStore.load().then(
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
  const [ratesOpen, setRatesOpen] = useState(false)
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

  const result = useMemo(() => computeContracting(inputs, figures), [inputs, figures])

  function change(values: Partial<KonsultInputs>) {
    const next = tidyKommun({ ...inputs, ...values })
    setInputs(next)
    void konsultStore.save(next).then(flashSaved).catch(reportPersistenceError)
  }
  function handleChange(key: KonsultNumber, value: string) {
    const number = parseFormatted(value)
    // A written tax is no longer the kommun's, unless it is the same.
    change(key !== 'municipalTaxPct' ? { [key]: number } : number === inputs.municipalTaxPct ? {} : ownRate(number))
  }

  function handleReset() {
    const d = defaultInputs(figures)
    setInputs(d)
    void konsultStore.save(d).then(flashSaved).catch(reportPersistenceError)
  }

  function field(
    id: string,
    label: string,
    key: KonsultNumber,
    kind: FieldKind,
    unit: string,
    wide = false,
  ) {
    return (
      <div className={`field${wide ? ' field-wide' : ''}`} key={id}>
        <label htmlFor={id}>{label}</label>
        <div className="input-wrap">
          <HydratedTextInput
            id={id}
            display={hydrated ? (kind === 'cur' ? curStr(inputs[key]) : numStr(inputs[key])) : ''}
            disabled={!hydrated}
            placeholder={hydrated ? undefined : t.loading}
            onChange={(value) => handleChange(key, value)}
          />
          <span className="unit">{unit}</span>
        </div>
      </div>
    )
  }

  const net = result.totalNetIncome > 0 ? result.totalNetIncome : 1
  const salShare = Math.max(0, Math.min(100, (result.netSalary / net) * 100))

  return (
    <div className={'kk-root' + (active ? ' vt-page' : '')}>
      <PageHeader
        backTo="/konsultkalkyl"
        title={t.title}
        tagline={t.tagline(year)}
        saveVisible={saveVisible}
        actions={<>
          <ThemeToggle />
          <button className="btn btn-ghost icon-sm" aria-label={t.reset} onClick={handleReset} disabled={!hydrated}>
            <span className="show-sm"><Icon icon={RotateCcw} size={18} /></span>
            <span className="hide-sm">{t.reset}</span>
          </button>
        </>}
      />

      <div className="konsult-layout">

        {/* ── INPUTS (left rail) ─────────────────────── */}
        <div className="inputs-col">

          {hydrated && (
            <YearlyFiguresNotice tool="contracting" year={thisYear} dividendAllowance={inputs.dividendAllowance} onUpdate={(dividendAllowance) => change({ dividendAllowance })} />
          )}

          <div className="section">
            <div className="section-label">
              <span className="section-num">1</span>
              <span className="section-title">{t.s1Title}</span>
            </div>
            <div className="field-grid">
              {field('in-rate', t.rate, 'rate',          'cur', t.unitHourRate)}
              {field('in-hours', t.hoursPerWeek, 'hoursPerWeek', 'num', t.unitHour)}
              {field('in-weeks', t.weeksPerYear, 'weeksPerYear', 'num', t.unitWeek)}
              {field('in-holidays', t.holiday, 'holidayWeeks', 'num', t.unitWeek)}
              {field('in-sick', t.sick, 'sickWeeks', 'num', t.unitWeek)}
            </div>
            <div className="mini-readout">
              <div className="mini-stat">
                <span className="mini-stat-label">{t.billableHours}</span>
                <span className="mini-stat-val">{hydrated ? <Num value={result.billableHours} suffix={' h'} /> : '—'}</span>
              </div>
              <div className="mini-stat">
                <span className="mini-stat-label">{t.revenuePerYear}</span>
                <span className="mini-stat-val">{hydrated ? money(result.revenue) : '—'}</span>
              </div>
            </div>
          </div>

          <div className="section">
            <div className="section-label">
              <span className="section-num">2</span>
              <span className="section-title">{t.s2Title}</span>
            </div>
            <p className="section-note">
              {t.salaryNoteA}<strong>{t.salaryNoteStrong}</strong>{t.salaryNoteB}
            </p>
            <div className="field-grid">
              {field('in-gross', t.grossMonthly, 'grossSalaryMonthly', 'cur', 'kr')}
              {field('in-lonevaxling', t.lonevaxlingMonthly, 'lonevaxlingMonthly', 'cur', 'kr')}
            </div>
          </div>

          <div className="section">
            <div className="section-label">
              <span className="section-num">3</span>
              <span className="section-title">{t.s3Title}</span>
            </div>
            <p className="section-note">
              {t.costsNote}
            </p>
            <div className="field-grid">
              {field('in-other', t.otherMonthly, 'otherCostMonthly', 'cur', 'kr', true)}
            </div>
          </div>

          <div className={'section section-rates' + (ratesOpen ? ' is-open' : '')}>
            <button type="button" className="section-label section-label-summary rates-toggle" aria-expanded={ratesOpen} onClick={() => setRatesOpen(v => !v)}>
              <span className="section-num">4</span>
              <span className="section-title">{t.s4Title(year)}</span>
              <motion.span
                className="summary-caret"
                aria-hidden="true"
                animate={{ rotate: ratesOpen ? 180 : 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.2 }}
              ><Icon icon={ChevronDown} size={16} /></motion.span>
            </button>
            <Collapse open={ratesOpen}>
              <p className="section-note">
                {t.ratesNoteA(year)}<strong>{t.ratesNoteStrong}</strong>{t.ratesNoteB}
              </p>
              {hydrated && <KommunPicker kommun={inputs.kommun} ratePct={inputs.municipalTaxPct} year={thisYear} onPick={(kommun) => change(kommunRate(kommun))} />}
              <div className="field-grid">
                {field('in-employerFee', t.employerFee, 'employerFeePct',       'num', '%')}
                {field('in-sarskild', t.sarskild, 'sarskildLoneskattPct', 'num', '%')}
                {field('in-corpTax', t.corpTax, 'corporateTaxPct',      'num', '%')}
                {field('in-municipalTax', t.municipalTax, 'municipalTaxPct',      'num', '%')}
                {field('in-dividendAllowance', t.dividendAllowance, 'dividendAllowance',    'cur', 'kr')}
                {field('in-dividendTax', t.dividendTax, 'dividendTaxPct',       'num', '%')}
              </div>
            </Collapse>
          </div>

        </div>

        {/* ── LEDGER (right) ────────────────────────── */}
        <div className="ledger-col">
          {!hydrated ? (
            <div className="hero-card" style={{ minHeight: 340 }} role="status">{t.loadingSaved}</div>
          ) : <>
          <div className="hero-card">
            <div className="hero-label">{t.heroLabel}</div>
            <div className="hero-big">{money(result.totalNetIncome / 12, true)}</div>
            <div className="hero-sub">{t.perMonthDot}<span>{money(result.totalNetIncome)}</span>{t.perYear}</div>
            <div className="hero-split" role="img" aria-label={t.splitAria}>
              <span className="hero-seg hero-salary" style={{ width: `${salShare.toFixed(1)}%` }} />
              <span className="hero-seg hero-dividend" style={{ width: `${(100 - salShare).toFixed(1)}%` }} />
            </div>
            <div className="hero-legend">
              <span className="hero-key">
                <span className="hero-dot hero-salary" />
                {t.legendSalary} <em>{money(result.netSalary / 12)}</em>
              </span>
              <span className="hero-key">
                <span className="hero-dot hero-dividend" />
                {t.legendDividend} <em>{money(result.netDividend / 12)}</em>
              </span>
            </div>
            <div className="hero-stats">
              <div className="hero-stat">
                <span className="hero-stat-val">{pct0(result.takeHomeRate * 100)}</span>
                <span className="hero-stat-label">{t.statTakeHomeA}<br />{t.statTakeHomeB}</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat-val">{money(result.retainedProfit / 12)}</span>
                <span className="hero-stat-label">{t.statRetainedA}<br />{t.statRetainedB}</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat-val">{pct0(result.effectiveTaxRate * 100)}</span>
                <span className="hero-stat-label">{t.statTaxA}<br />{t.statTaxB}</span>
              </div>
            </div>
          </div>

          <div className="ledger">
            <div className="ledger-head">
              <span className="ledger-head-item">{t.headItem}</span>
              <span className="ledger-head-num">{t.headMonth}</span>
              <span className="ledger-head-num">{t.headYear}</span>
            </div>

            <div className="ledger-group">{t.gIncome}</div>
            <div className="lr lr-strong">
              <span className="lr-label">{t.revenue}</span>
              <span className="lr-num">{money(result.revenue / 12)}</span>
              <span className="lr-num">{money(result.revenue)}</span>
            </div>

            <div className="ledger-group">{t.gSalary}</div>
            <div className="lr">
              <span className="lr-label">{t.grossSalary}</span>
              <span className="lr-num">{money(result.grossSalary / 12)}</span>
              <span className="lr-num">{money(result.grossSalary)}</span>
            </div>
            <div className="lr lr-minus">
              <span className="lr-label">{t.lonevaxling}</span>
              <span className="lr-num">{money(result.lonevaxling / 12)}</span>
              <span className="lr-num">{money(result.lonevaxling)}</span>
            </div>
            <div className="lr lr-sub">
              <span className="lr-label">{t.cashSalary}</span>
              <span className="lr-num">{money(result.cashSalary / 12)}</span>
              <span className="lr-num">{money(result.cashSalary)}</span>
            </div>

            <div className="ledger-group">{t.gCompany}</div>
            <div className="lr">
              <span className="lr-label">{t.employerFee} <span className="lr-en">{numStr(inputs.employerFeePct)}&nbsp;%</span></span>
              <span className="lr-num">{money(result.employerFee / 12)}</span>
              <span className="lr-num">{money(result.employerFee)}</span>
            </div>
            <div className="lr">
              <span className="lr-label">{t.sarskild} <span className="lr-en">{numStr(inputs.sarskildLoneskattPct)}&nbsp;%</span></span>
              <span className="lr-num">{money(result.sarskildLoneskatt / 12)}</span>
              <span className="lr-num">{money(result.sarskildLoneskatt)}</span>
            </div>
            <div className="lr">
              <span className="lr-label">{t.otherCosts}</span>
              <span className="lr-num">{money(result.otherCost / 12)}</span>
              <span className="lr-num">{money(result.otherCost)}</span>
            </div>
            <div className="lr lr-sub">
              <span className="lr-label">{t.totalSalaryCost}</span>
              <span className="lr-num">{money(result.totalSalaryCost / 12)}</span>
              <span className="lr-num">{money(result.totalSalaryCost)}</span>
            </div>

            <div className="ledger-group">{t.gResult}</div>
            <div className="lr lr-strong">
              <span className="lr-label">{t.profitBeforeTax}</span>
              <span className="lr-num">{money(result.profitBeforeTax / 12)}</span>
              <span className="lr-num">{money(result.profitBeforeTax)}</span>
            </div>
            <div className="lr">
              <span className="lr-label">{t.corpTax} <span className="lr-en">{numStr(inputs.corporateTaxPct)}&nbsp;%</span></span>
              <span className="lr-num">{money(result.corporateTax / 12)}</span>
              <span className="lr-num">{money(result.corporateTax)}</span>
            </div>
            <div className="lr lr-sub">
              <span className="lr-label">{t.profitAfterTax}</span>
              <span className="lr-num">{money(result.profitAfterTax / 12)}</span>
              <span className="lr-num">{money(result.profitAfterTax)}</span>
            </div>

            <div className="ledger-group">{t.gDividend}</div>
            <div className="lr">
              <span className="lr-label">{t.dividendWithin}</span>
              <span className="lr-num">{money(result.dividend / 12)}</span>
              <span className="lr-num">{money(result.dividend)}</span>
            </div>
            <div className="lr">
              <span className="lr-label">{t.taxOnDividend} <span className="lr-en">{numStr(inputs.dividendTaxPct)}&nbsp;%</span></span>
              <span className="lr-num">{money(result.dividendTax / 12)}</span>
              <span className="lr-num">{money(result.dividendTax)}</span>
            </div>
            <div className="lr lr-sub lr-good">
              <span className="lr-label">{t.netDividend}</span>
              <span className="lr-num">{money(result.netDividend / 12)}</span>
              <span className="lr-num">{money(result.netDividend)}</span>
            </div>
            <div className="lr lr-muted">
              <span className="lr-label">{t.retained}</span>
              <span className="lr-num">{money(result.retainedProfit / 12)}</span>
              <span className="lr-num">{money(result.retainedProfit)}</span>
            </div>

            <div className="ledger-group">{t.gToYou}</div>
            <div className="lr">
              <span className="lr-label">{t.municipalTax} <span className="lr-en">{kommunTax(inputs.kommun, thisYear)?.name} {numStr(inputs.municipalTaxPct)}&nbsp;%</span></span>
              <span className="lr-num">{money(result.municipalTax / 12)}</span>
              <span className="lr-num">{money(result.municipalTax)}</span>
            </div>
            <div className="lr">
              <span className="lr-label">{t.stateTax} <span className="lr-en">{t.stateTaxGloss(formatWithSpaces(figures.skiktgrans))}</span></span>
              <span className="lr-num">{money(result.stateTax / 12)}</span>
              <span className="lr-num">{money(result.stateTax)}</span>
            </div>
            <div className="lr lr-plus">
              <span className="lr-label">{t.workTaxCredit}</span>
              <span className="lr-num">{money(result.workTaxCredit / 12)}</span>
              <span className="lr-num">{money(result.workTaxCredit)}</span>
            </div>
            <div className="lr lr-sub lr-good">
              <span className="lr-label">{t.netSalary}</span>
              <span className="lr-num">{money(result.netSalary / 12)}</span>
              <span className="lr-num">{money(result.netSalary)}</span>
            </div>

            <div className="lr lr-total">
              <span className="lr-label">{t.totalNetIncome} <span className="lr-en">{t.totalNetIncomeGloss}</span></span>
              <span className="lr-num">{money(result.totalNetIncome / 12)}</span>
              <span className="lr-num">{money(result.totalNetIncome)}</span>
            </div>
          </div>

          <p className="ledger-foot">
            {t.foot(year, higherDeductionAge(year))}
          </p>
          </>}
        </div>
      </div>

      <div className="mobile-bar">
        <div className="mobile-bar-inner">
          <div className="mobile-stat">
            <span className="mobile-stat-label">{hydrated ? t.mobileNet : t.loadingSaved}</span>
            <span className="mobile-stat-val">{hydrated ? money(result.totalNetIncome / 12) : '—'}</span>
          </div>
          <div className="mobile-stat">
            <span className="mobile-stat-label">{t.mobileShare}</span>
            <span className="mobile-stat-val">{hydrated ? pct0(result.takeHomeRate * 100) : '—'}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
