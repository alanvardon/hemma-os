import { X } from 'lucide-react'
import RiksbankChart from '../../../components/charts/RiksbankChart'
import Icon from '../../../components/Icon'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { fmtRateDate } from '../format'
import { m as bk } from '../messages'
import { fmtPct } from '../shared'
import type { PolicyRate } from '../usePolicyRate'

// Styrränta (plan 70) — a small card, not a new hero: plan 64 owns
// hero hierarchy. Best-effort only — a failed fetch quietly drops the
// whole card rather than showing an error next to the calculator.
export default function PolicyRateSection({ rate, reduceMotion }: {
  rate: PolicyRate
  reduceMotion: boolean | null
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const {
    policyRate, rateNow, rateRange, setRateRange,
    hideRateChangeForNow, dismissRateChange, showRateChangeBanner,
    nextBesked, nextBeskedDays, lastBesked, lastBeskedOutcome,
  } = rate
  return (
    <section className="card rate-card">
      <div className="card-head">
        <h2>{t.rate.title}</h2>
        {policyRate && policyRate.changes.length >= 2 && (
          <div className="card-actions">
            <Segmented value={rateRange} onChange={setRateRange}
              options={[{ v: '5y', label: t.rate.y5 }, { v: 'all', label: t.rate.all }]} />
          </div>
        )}
      </div>
      {!policyRate || !rateNow ? (
        <p className="rate-loading">{t.rate.loading}</p>
      ) : (
        <>
          {showRateChangeBanner && (() => {
            const prev = policyRate.changes[policyRate.changes.length - 2]
            const verb = !prev ? t.rate.changed.changed : rateNow.value < prev.value ? t.rate.changed.cut : t.rate.changed.raised
            return (
              <div className="rate-change-banner">
                <span>
                  {t.rate.banner(verb, prev ? fmtPct(prev.value) + ' → ' + fmtPct(rateNow.value) : null, fmtRateDate(rateNow.date, lang))}
                </span>
                <span className="rate-banner-actions">
                  <button type="button" className="link-btn rate-banner-never" onClick={dismissRateChange}>{t.rate.neverAgain}</button>
                  <button type="button" className="icon-btn rate-banner-dismiss" title={t.rate.hideNow} aria-label={t.rate.hideNow} onClick={hideRateChangeForNow}>
                    <Icon icon={X} size={14} />
                  </button>
                </span>
              </div>
            )
          })()}
          <div className="rate-strip">
            <div className="rate-strip-cell">
              <span className="rate-strip-label">{t.rate.current}</span>
              <span className="rate-strip-value">{fmtPct(rateNow.value)}</span>
              <span className="rate-strip-sub">{t.rate.since(fmtRateDate(rateNow.date, lang))}</span>
            </div>
            {lastBesked && lastBeskedOutcome && (
              <div className="rate-strip-cell">
                <span className="rate-strip-label">{t.rate.latest}</span>
                <span className="rate-strip-value">{fmtRateDate(lastBesked, lang)}</span>
                <span className="rate-strip-sub">{lastBeskedOutcome}</span>
              </div>
            )}
            <div className="rate-strip-cell">
              <span className="rate-strip-label">{t.rate.next}</span>
              {nextBesked ? (
                <>
                  <span className="rate-strip-value">{fmtRateDate(nextBesked, lang)}</span>
                  {nextBeskedDays != null && nextBeskedDays >= 0 && (
                    <span className="rate-strip-sub">{t.inDays(nextBeskedDays)}</span>
                  )}
                </>
              ) : (
                <span className="rate-strip-sub">{t.rate.seeRiksbank}</span>
              )}
            </div>
          </div>
          {policyRate.changes.length >= 2 && (
            <div className="chart-wrap rate-chart-wrap">
              <RiksbankChart changes={policyRate.changes} range={rateRange} reduceMotion={!!reduceMotion} />
            </div>
          )}
        </>
      )}
    </section>
  )
}
