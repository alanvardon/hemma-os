import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { daysUntil } from '../../lib/date'
import {
  fetchPolicyRate, nextDecision, lastDecision, decisionOutcome,
  detectChange, currentPoint, readAcknowledged, acknowledge, readSessionHidden, hideForSession,
  type PolicyRateData, type Acknowledged,
} from '../../lib/riksbank'
import { m as bk } from './messages'
import { fmtPct } from './shared'

// The change banner is a nudge about NEWS — after this many days the new rate
// is just "the rate" and the banner stays quiet even if never dismissed
// (a first visit shouldn't announce a nine-month-old cut).
const RATE_CHANGE_NEWS_DAYS = 60

export function usePolicyRate(today: string) {
  const t = useMessages(bk)
  // ── Riksbank policy-rate watcher (plan 70) ──────────────────────────────
  // Best-effort only: the fetch never blocks the calculator, and a failure
  // just quietly drops the strip/banner/chart rather than surfacing an error.
  const [policyRate, setPolicyRate] = useState<PolicyRateData | null>(null)
  const [rateFailed, setRateFailed] = useState(false)
  const [rateAck, setRateAck] = useState<Acknowledged | null>(() => readAcknowledged())
  const [rateHidden, setRateHidden] = useState<Acknowledged | null>(() => readSessionHidden())
  const [rateRange, setRateRange] = useState<'5y' | 'all'>('5y')
  useEffect(() => {
    let cancelled = false
    fetchPolicyRate().then((d) => { if (!cancelled) setPolicyRate(d) }).catch(() => { if (!cancelled) setRateFailed(true) })
    return () => { cancelled = true }
  }, [])
  const rateNow = useMemo(() => policyRate ? currentPoint(policyRate) : null, [policyRate])
  // Two dismissal depths (deliberately asymmetric): the easy-to-fat-finger ×
  // only hides for this session; the read-and-aim "visa inte igen" link is the
  // permanent ack. An accidental × costs one visit, never the news window.
  const hideRateChangeForNow = useCallback(() => {
    if (!rateNow) return
    hideForSession(rateNow)
    setRateHidden({ date: rateNow.date, value: rateNow.value })
  }, [rateNow])
  const dismissRateChange = useCallback(() => {
    if (!rateNow) return
    acknowledge(rateNow)
    setRateAck({ date: rateNow.date, value: rateNow.value })
  }, [rateNow])

  const nextBesked = useMemo(() => nextDecision(today), [today])
  const nextBeskedDays = useMemo(() => nextBesked ? daysUntil(nextBesked, today) : null, [nextBesked, today])
  const rateChangeAge = rateNow ? daysUntil(today, rateNow.date) : null
  const showRateChangeBanner =
    detectChange(rateNow, rateAck) && detectChange(rateNow, rateHidden) &&
    rateChangeAge != null && rateChangeAge <= RATE_CHANGE_NEWS_DAYS

  // Senaste besked — the most recent announcement and what it did. Most
  // beskeds are holds, so this is the cell that says "they met in June and
  // did nothing", which the change-based "sedan {date}" can't express.
  const lastBesked = useMemo(() => lastDecision(today), [today])
  const lastBeskedOutcome = useMemo(() => {
    if (!lastBesked || !policyRate) return null
    const point = decisionOutcome(lastBesked, policyRate.changes)
    if (!point) return t.rate.unchanged
    const idx = policyRate.changes.findIndex((ch) => ch.date === point.date)
    const prev = policyRate.changes[idx - 1]
    const verb = !prev ? t.rate.changedTo : point.value < prev.value ? t.rate.cutTo : t.rate.raisedTo
    return verb(fmtPct(point.value))
  }, [lastBesked, policyRate, t])

  return {
    policyRate, rateFailed, rateNow, rateRange, setRateRange,
    hideRateChangeForNow, dismissRateChange, showRateChangeBanner,
    nextBesked, nextBeskedDays, lastBesked, lastBeskedOutcome,
  }
}

export type PolicyRate = ReturnType<typeof usePolicyRate>
