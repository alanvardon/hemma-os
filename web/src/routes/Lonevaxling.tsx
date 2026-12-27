import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { Money, Percent } from '../components/AnimatedNumber'
import { useTheme } from '../App'
import { useToolPageActive } from '../lib/toolTransition'
import Collapse from '../components/Collapse'
import HydratedTextInput from '../components/HydratedTextInput'
import { ChevronDown, RotateCcw } from 'lucide-react'
import Icon from '../components/Icon'
import PageHeader from '../components/PageHeader'
import YearlyFiguresNotice from '../components/YearlyFiguresNotice'
import ThemeToggle from '../components/ThemeToggle'
import { useSaveFlash } from '../components/useSaveFlash'
import { reportPersistenceError } from '../lib/persistence-error'
import {
  type LonevaxlingInputs,
  type LonevaxlingResult,
  computeLonevaxling,
  defaultInputs,
  pensionCeilingYr,
} from '../lib/lonevaxling'
import * as lonevaxlingStore from '../lib/lonevaxling-store'
import { parseFormatted } from '../lib/format'
import { stockholmYear } from '../lib/date'
import { swedishFigures } from '../lib/yearly-figures'
import { useMessages } from '../components/LanguageProvider'
import { lonevaxlingMessages } from './Lonevaxling.messages'

type LvMessages = ReturnType<typeof useMessages<typeof lonevaxlingMessages.sv>>

// NOTE: uses U+202F narrow no-break space (not lib/format's plain space) so
// amounts in prose don't wrap mid-number.
function formatWithSpaces(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}
function curStr(n: number): string { return formatWithSpaces(n) }
function numStr(n: number): string { return (Math.round(n * 100) / 100).toString().replace('.', ',') }
function money(n: number): string { return formatWithSpaces(Math.round(n)) + ' kr' }
function pct0(x: number): string { return Math.round(x) + ' %' }

function buildWarnings(r: LonevaxlingResult, t: LvMessages): Array<{ cls: string; text: string }> {
  const items: Array<{ cls: string; text: string }> = []
  const f = r.flags
  const w = t.warnings
  if (f.notEligible) {
    items.push({ cls: 'warn-amber', text: w.notEligible(money(r.grossSalary / 12), money(r.ceilingMonthly)) })
  } else if (f.overSacrificed) {
    items.push({ cls: 'warn-amber', text: w.overSacrificed(money(r.suggestedSacrifice)) })
  } else {
    items.push({ cls: 'warn-good', text: w.good(money(r.ceilingMonthly)) })
  }
  if (f.belowSgi) {
    items.push({ cls: 'warn-amber', text: w.belowSgi(money(r.sgiCeilingMonthly)) })
  }
  if (f.belowBrytpunkt) {
    items.push({ cls: 'warn-info', text: w.belowBrytpunkt(money(r.brytpunktMonthly)) })
  }
  if (f.withdrawalNotBelowMarginal) {
    items.push({
      cls: 'warn-amber',
      text: w.withdrawalNotBelowMarginal(pct0(r.withdrawalRate * 100), pct0(r.marginalRateNow * 100)),
    })
  }
  return items
}

export default function Lonevaxling() {
  const { theme } = useTheme()
  const t = useMessages(lonevaxlingMessages)
  const active = useToolPageActive('/lonevaxling')
  const [thisYear] = useState(() => stockholmYear())
  // `year` is the year whose amounts are used: an earlier one when `thisYear` is not in the file.
  const [{ figures, year }] = useState(() => swedishFigures(thisYear))
  const [inputs, setInputs] = useState<LonevaxlingInputs>(defaultInputs)
  const [hydrated, setHydrated] = useState(false)
  const { saveVisible, flashSaved } = useSaveFlash()
  const [ratesOpen, setRatesOpen] = useState(false)
  const reduceMotion = useReducedMotion()

  // Load persisted inputs once on mount (async now — localStorage today, cloud
  // after the swap). Until then every control is locked: an edit saves the whole
  // set, and would replace the saved values with the example ones.
  useEffect(() => {
    let alive = true
    void lonevaxlingStore.load().then(
      (saved) => {
        if (!alive) return
        if (saved) setInputs(saved)
        setHydrated(true)
      },
      () => { if (alive) setHydrated(true) },
    )
    return () => { alive = false }
  }, [])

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

  const result = useMemo(() => computeLonevaxling(inputs, figures), [inputs, figures])

  function saveToStorage(inp: LonevaxlingInputs) {
    void lonevaxlingStore.save(inp).then(flashSaved).catch(reportPersistenceError)
  }

  function handleChange(key: keyof LonevaxlingInputs, raw: string) {
    const next = { ...inputs, [key]: parseFormatted(raw) }
    setInputs(next)
    saveToStorage(next)
  }

  function handleSuggest() {
    const suggested = Math.round(result.suggestedSacrifice)
    const next = { ...inputs, sacrificeMonthly: suggested }
    setInputs(next)
    saveToStorage(next)
  }

  function handleReset() {
    const next = defaultInputs()
    setInputs(next)
    saveToStorage(next)
  }

  function field(
    id: string,
    label: string,
    key: keyof LonevaxlingInputs,
    kind: 'cur' | 'num',
    unit: string,
    wide?: boolean,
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

  const warnings = buildWarnings(result, t)
  const spread = (result.marginalRateNow - result.withdrawalRate) * 100
  const spreadStr = (Math.round(Math.abs(spread) * 10) / 10).toString().replace('.', ',')
  const spreadFormatted = (spread >= 0 ? '+' : '−') + spreadStr + ' pp'

  return (
    <div className={'lv-root' + (active ? ' vt-page' : '')}>
      <PageHeader
        backTo="/lonevaxling"
        title={t.title}
        tagline={t.tagline(year)}
        saveVisible={saveVisible}
        actions={<>
          <ThemeToggle />
          <button className="btn btn-ghost icon-sm" aria-label={t.reset} title={t.resetTitle} onClick={handleReset} disabled={!hydrated}>
            <span className="show-sm"><Icon icon={RotateCcw} size={18} /></span>
            <span className="hide-sm">{t.reset}</span>
          </button>
        </>}
      />

      <div className="konsult-layout">
        {/* ── INPUTS (left rail) ───────────────────────────────── */}
        <div className="inputs-col">

          <YearlyFiguresNotice tool="salarySacrifice" year={thisYear} />

          <div className="section">
            <div className="section-label">
              <span className="section-num">1</span>
              <span className="section-title">{t.s1Title}</span>
            </div>
            <p className="section-note">
              {t.s1NoteA}<strong>{t.s1NoteStrong}</strong>{t.s1NoteB}
            </p>
            <div className="field-grid">
              {field('in-gross', t.grossMonthly, 'grossSalaryMonthly', 'cur', 'kr')}
              {field('in-sacrifice', t.sacrificeMonthly, 'sacrificeMonthly', 'cur', 'kr')}
            </div>
            <button className="btn btn-suggest" type="button" onClick={handleSuggest} disabled={!hydrated}>
              {t.suggest}
            </button>
            <div className="mini-readout">
              <div className="mini-stat">
                <span className="mini-stat-label">{t.ceilingMonthly}</span>
                <span className="mini-stat-val">{hydrated ? <Money value={result.ceilingMonthly} /> : '—'}</span>
              </div>
              <div className="mini-stat">
                <span className="mini-stat-label">{t.maxSafe}</span>
                <span className="mini-stat-val">{hydrated ? <Money value={result.maxSafeSacrifice} suffix={t.perMonthSuffix} /> : '—'}</span>
              </div>
            </div>
          </div>

          <div className="section">
            <div className="section-label">
              <span className="section-num">2</span>
              <span className="section-title">{t.s2Title}</span>
            </div>
            <p className="section-note">
              {t.s2NoteA}<strong>{t.s2NoteStrong}</strong>{t.s2NoteB}
            </p>
            <div className="field-grid">
              {field('in-uplift', t.uplift, 'upliftPct', 'num', '%')}
              {field('in-withdrawalTax', t.withdrawalTax, 'withdrawalTaxPct', 'num', '%')}
            </div>
          </div>

          <div className={'section section-rates' + (ratesOpen ? ' is-open' : '')}>
            <button type="button" className="section-label section-label-summary rates-toggle" aria-expanded={ratesOpen} onClick={() => setRatesOpen(v => !v)}>
              <span className="section-num">3</span>
              <span className="section-title">{t.s3Title(year)}</span>
              <motion.span
                className="summary-caret"
                aria-hidden="true"
                animate={{ rotate: ratesOpen ? 180 : 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.2 }}
              ><Icon icon={ChevronDown} size={16} /></motion.span>
            </button>
            <Collapse open={ratesOpen}>
            <p className="section-note">
              {t.s3NoteA}<strong>{t.s3NoteStrong}</strong>{t.s3NoteB(formatWithSpaces(figures.skiktgrans), year)}
            </p>
            <div className="field-grid">
              {field('in-municipalTax', t.municipalTax, 'municipalTaxPct', 'num', '%')}
            </div>
            </Collapse>
          </div>

        </div>

        {/* ── LEDGER (right) ───────────────────────────────────── */}
        <div className="ledger-col">
          {!hydrated ? (
            <div className="hero-card" style={{ minHeight: 340 }} role="status">{t.loadingSaved}</div>
          ) : <>
          <div className="hero-card">
            <div className={`verdict ${result.eligible ? 'verdict-good' : 'verdict-warn'}`}>
              <span className="verdict-icon">{result.eligible ? '✓' : '⚠'}</span>
              <span>
                {result.eligible
                  ? t.verdictOk(money(result.maxSafeSacrifice))
                  : t.verdictNo(money(result.ceilingMonthly))}
              </span>
            </div>
            <div className="hero-label">{t.heroLabel}</div>
            <div className="hero-big">{result.leverage > 0 ? <Percent value={result.leveragePct} decimals={0} space signed rollIn /> : '—'}</div>
            <div className="hero-sub">
              {result.netGivenUp > 0
                ? t.heroSub(money(result.netGivenUp / 12), money(result.netPensionValue / 12), money(result.netBenefit))
                : t.heroSubEmpty}
            </div>
            <div className="hero-flow">
              <div className="flow-stat flow-give">
                <span className="flow-label">{t.flowGive}</span>
                <span className="flow-val"><Money value={result.netGivenUp / 12} /></span>
              </div>
              <span className="flow-arrow" aria-hidden="true">→</span>
              <div className="flow-stat flow-get">
                <span className="flow-label">{t.flowGet}</span>
                <span className="flow-val"><Money value={result.netPensionValue / 12} /></span>
              </div>
            </div>
          </div>

          <div className="ledger">
            <div className="ledger-head">
              <span className="ledger-head-item">{t.headItem}</span>
              <span className="ledger-head-num">{t.headMonth}</span>
              <span className="ledger-head-num">{t.headYear}</span>
            </div>

            <div className="ledger-group">{t.gNow}</div>
            <div className="lr lr-strong">
              <span className="lr-label">{t.sacrificed}</span>
              <span className="lr-num"><Money value={result.sacrifice / 12} /></span>
              <span className="lr-num"><Money value={result.sacrifice} /></span>
            </div>
            <div className="lr lr-minus">
              <span className="lr-label">{t.netGivenUp}</span>
              <span className="lr-num"><Money value={result.netGivenUp / 12} /></span>
              <span className="lr-num"><Money value={result.netGivenUp} /></span>
            </div>
            <div className="lr lr-plus">
              <span className="lr-label">{t.taxSavedNow}</span>
              <span className="lr-num"><Money value={result.taxSavedNow / 12} /></span>
              <span className="lr-num"><Money value={result.taxSavedNow} /></span>
            </div>
            <div className="lr lr-rate">
              <span className="lr-label">{t.marginalNow}</span>
              <span className="lr-num lr-num-wide"><Percent value={result.marginalRateNow * 100} decimals={0} space /></span>
            </div>

            <div className="ledger-group">{t.gPension}</div>
            <div className="lr">
              <span className="lr-label">{t.premium} <span className="lr-en">{t.premiumGloss}</span></span>
              <span className="lr-num"><Money value={result.premiumToPension / 12} /></span>
              <span className="lr-num"><Money value={result.premiumToPension} /></span>
            </div>
            <div className="lr lr-muted">
              <span className="lr-label">{t.ofWhichUplift}</span>
              <span className="lr-num"><Money value={result.upliftAmount / 12} /></span>
              <span className="lr-num"><Money value={result.upliftAmount} /></span>
            </div>

            <div className="ledger-group">{t.gPayout}</div>
            <div className="lr lr-rate">
              <span className="lr-label">{t.withdrawalRate}</span>
              <span className="lr-num lr-num-wide"><Percent value={result.withdrawalRate * 100} decimals={0} space /></span>
            </div>
            <div className="lr lr-rate">
              <span className="lr-label">{t.taxDifference} <span className="lr-en">{t.taxDifferenceGloss}</span></span>
              <span className="lr-num lr-num-wide">{spreadFormatted}</span>
            </div>
            <div className="lr lr-sub lr-good">
              <span className="lr-label">{t.netPension}</span>
              <span className="lr-num"><Money value={result.netPensionValue / 12} /></span>
              <span className="lr-num"><Money value={result.netPensionValue} /></span>
            </div>
            <div className="lr lr-total">
              <span className="lr-label">{t.netGain} <span className="lr-en">{t.netGainGloss}</span></span>
              <span className="lr-num"><Money value={result.netBenefit / 12} /></span>
              <span className="lr-num"><Money value={result.netBenefit} /></span>
            </div>
          </div>

          <div className="warn-card">
            <div className="warn-card-label">{t.warnLabel}</div>
            <ul className="warn-list">
              {warnings.map((w, i) => (
                <li key={i} className={`warn-item ${w.cls}`}>
                  <span className="warn-dot" />
                  <span className="warn-text">{w.text}</span>
                </li>
              ))}
            </ul>
          </div>

          <p className="ledger-foot">
            {t.foot(year, formatWithSpaces(pensionCeilingYr(figures) / 12))}
          </p>
          </>}
        </div>
      </div>

      <div className="mobile-bar">
        <div className="mobile-bar-inner">
          <div className="mobile-stat">
            <span className="mobile-stat-label">{hydrated ? t.mobileGive : t.loadingSaved}</span>
            <span className="mobile-stat-val">{hydrated ? <Money value={result.netGivenUp / 12} /> : '—'}</span>
          </div>
          <div className="mobile-stat">
            <span className="mobile-stat-label">{t.mobileLeverage}</span>
            <span className="mobile-stat-val">
              {hydrated && result.leverage > 0 ? <Percent value={result.leveragePct} decimals={0} space signed /> : '—'}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
