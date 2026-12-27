import RiksbankChart from '../../../components/charts/RiksbankChart'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { fmtRateDate } from '../format'
import { m as bk } from '../messages'
import { fmtPct } from '../shared'
import type { PolicyRate } from '../usePolicyRate'

// Styrränta (plan 70), last on Loan & rates. News about it is on Overview. Best-effort only — a failed fetch quietly drops the
// whole section rather than showing an error next to the calculator.
export default function PolicyRateSection({ rate, reduceMotion }: {
  rate: PolicyRate
  reduceMotion: boolean | null
}) {
  const t = useMessages(bk)
  const { lang } = useLang()
  const {
    policyRate, rateNow, rateRange, setRateRange,
    nextBesked, nextBeskedDays, lastBesked, lastBeskedOutcome,
  } = rate
  return (
    <section className="rate-section">
      <div className="view-head">
        <h2>{t.rate.title}</h2>
        {policyRate && policyRate.changes.length >= 2 && (
          <Segmented value={rateRange} onChange={setRateRange} ariaLabel={t.overview.periodAria}
            options={[{ v: '5y', label: t.rate.y5 }, { v: 'all', label: t.rate.all }]} />
        )}
      </div>
      {!policyRate || !rateNow ? (
        <p className="rate-loading">{t.rate.loading}</p>
      ) : (
        <>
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
