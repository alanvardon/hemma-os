import type { RefObject } from 'react'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import type { LoanPart, MortgageSettings, Valuation } from '../../../lib/mortgage'
import { m as bk } from '../messages'
import { fmtMoney, fmtPct, M, monthsToWhen } from '../shared'
import type { MortgageFigures } from '../useMortgageFigures'

// Projection and the rate what-if.
export default function ProjectionSection({
  figures, parts, valuations, settings, extraAmort, setExtraAmort, setWhatIfRate, whatIfRateRef,
  scenarioRateError, setScenarioRateError, commitScenarioRate, adjustScenarioRate,
}: {
  figures: MortgageFigures
  parts: LoanPart[]
  valuations: Valuation[]
  settings: MortgageSettings
  extraAmort: string
  setExtraAmort: (value: string) => void
  setWhatIfRate: (draft: string) => void
  whatIfRateRef: RefObject<HTMLInputElement | null>
  scenarioRateError: string
  setScenarioRateError: (message: string) => void
  commitScenarioRate: (draft: string) => Promise<void>
  adjustScenarioRate: (delta: number) => void
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const c = t.common
  const { extra, base, ms, shownScenarioRate, hypRate, whatIf, blended, prognos, forecast } = figures
  return (
    <section className="card">
      <div className="card-head">
        <h2>{t.proj.title}</h2>
        <div className="card-actions">
          <label className="proj-field" htmlFor="extraAmort">{t.proj.extra}</label>
          <input type="text" id="extraAmort" className="proj-input" inputMode="decimal" autoComplete="off" placeholder="0" value={extraAmort} onChange={e => setExtraAmort(e.target.value)} />
          {whatIf && (
            <>
              <label className="proj-field" htmlFor="whatIfRate">{t.proj.scenarioRate}</label>
              <div className="rate-stepper">
                <button type="button" className="rate-step" aria-label={t.proj.stepDown}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => adjustScenarioRate(-0.01)}>−</button>
                <input type="text" id="whatIfRate" className="proj-input rate-input" inputMode="decimal" autoComplete="off"
                  ref={whatIfRateRef} value={shownScenarioRate}
                  aria-invalid={scenarioRateError ? true : undefined}
                  aria-describedby={scenarioRateError ? 'whatIfRate-error' : undefined}
                  onChange={e => { setWhatIfRate(e.target.value); setScenarioRateError('') }}
                  onBlur={e => { void commitScenarioRate(e.target.value) }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void commitScenarioRate(e.currentTarget.value) } }} />
                <button type="button" className="rate-step" aria-label={t.proj.stepUp}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => adjustScenarioRate(0.01)}>+</button>
              </div>
              {scenarioRateError && <p id="whatIfRate-error" className="proj-note" role="alert">{scenarioRateError}</p>}
            </>
          )}
        </div>
      </div>
      {!parts.length ? (
        <p className="proj-note">{t.proj.noParts}</p>
      ) : (
        <>
          <p className="proj-note">
            {ms.flat && extra <= 0
              ? t.proj.flat
              : t.proj.at(fmtMoney(ms.per_month), fmtMoney(base), fmtMoney(extra))}
          </p>
          {prognos.rows.length > 0 && (
            <>
              <p className="proj-note prognos-forward">
                {t.proj.forward(fmtMoney(forecast.interest))}
                {settings.ranteavdrag && t.proj.afterDeduction(fmtMoney(forecast.net))}
                {forecast.assumed && <span className="prognos-assumed">{t.proj.assumed}</span>}
              </p>
              <hr className="whatif-divider" />
            </>
          )}
          <p className="whatif-group-label">{t.proj.plan}</p>
          <div className="metric-row">
            <div className={'metric-chip' + (ms.payoff_months != null ? ' is-accent' : '')}><span className="metric-label">{t.proj.payoff}</span><span className="metric-val">{ms.payoff_months == null ? t.proj.never : monthsToWhen(ms.payoff_months, lang)}</span></div>
            {valuations.length > 0 && <div className="metric-chip"><span className="metric-label">{t.proj.ltv70}</span><span className="metric-val">{monthsToWhen(ms.ltv70_months, lang)}</span></div>}
            {valuations.length > 0 && <div className="metric-chip"><span className="metric-label">{t.proj.ltv50}</span><span className="metric-val">{monthsToWhen(ms.ltv50_months, lang)}</span></div>}
          </div>
          {whatIf && (
            <>
              <hr className="whatif-divider" />
              <p className="whatif-group-label">{t.proj.toBank}</p>
              <div className="metric-row whatif-row">
                <div className="metric-chip"><span className="metric-label">{t.proj.now(fmtPct(blended))}</span>
                  <span className="metric-val">{M(whatIf.now.gross)}</span>
                  {settings.ranteavdrag && <span className="metric-sub">{t.proj.net(fmtMoney(whatIf.now.net))}</span>}</div>
                <div className="metric-chip is-accent"><span className="metric-label">{t.proj.at2(fmtPct(hypRate))}</span>
                  <span className="metric-val">{M(whatIf.hyp.gross)}</span>
                  {settings.ranteavdrag && <span className="metric-sub">{t.proj.net(fmtMoney(whatIf.hyp.net))}</span>}</div>
                <div className={'metric-chip' + (whatIf.delta_month > 0 ? ' is-warn' : whatIf.delta_month < 0 ? ' is-good' : '')}>
                  <span className="metric-label">{t.proj.diff}</span>
                  <span className="metric-val">{M(whatIf.delta_month, true)}{c.perMonth}</span>
                  <span className="metric-sub">{fmtMoney(whatIf.delta_year)}{c.perYear}</span></div>
              </div>
            </>
          )}
          {whatIf?.household && (
            <>
              <hr className="whatif-divider" />
              <p className="whatif-group-label">{t.proj.householdShare}</p>
              <div className="metric-row whatif-row">
                <div className="metric-chip"><span className="metric-label">{t.proj.householdNow(fmtPct(blended))}</span>
                  <span className="metric-val">{M(whatIf.household.now / 2)}</span>
                  <span className="metric-sub">{t.proj.yourShare}</span></div>
                <div className="metric-chip is-accent"><span className="metric-label">{t.proj.householdAt(fmtPct(hypRate))}</span>
                  <span className="metric-val">{M(whatIf.household.hyp / 2)}</span>
                  <span className="metric-sub">{t.proj.yourShare}</span></div>
                <div className={'metric-chip' + (whatIf.delta_month > 0 ? ' is-warn' : whatIf.delta_month < 0 ? ' is-good' : '')}>
                  <span className="metric-label">{t.proj.diff}</span>
                  <span className="metric-val">{M(whatIf.delta_month / 2, true)}{c.perMonth}</span>
                  <span className="metric-sub">{fmtMoney(whatIf.delta_year / 2)}{c.perYear}</span></div>
              </div>
              <p className="proj-note whatif-note">{t.proj.householdNote}</p>
            </>
          )}
        </>
      )}
    </section>
  )
}
