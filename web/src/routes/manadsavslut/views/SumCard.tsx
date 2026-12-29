import FigureChange from '../../../components/FigureChange'
import { Money } from '../../../components/AnimatedNumber'
import { useMessages } from '../../../components/LanguageProvider'
import { CURRENCY_SUFFIX } from '../../../lib/format'
import type { Transfer } from '../../../lib/manadsavslut'
import type { Progress, SumState } from '../../../lib/month-end-page'
import { currencyState, fmtMoney } from '../shared'
import { vm } from './messages'
import { usePurchaseWords } from './usePurchaseWords'

/** How far somebody has come: a ring that fills from empty when it is first seen, with the
 *  share in the middle while some is left, and the same in words. */
function PersonLine({ name, progress, part }: { name: string; progress: Progress; part: number }) {
  const t = useMessages(vm).month.progress
  const { dayOf } = usePurchaseWords(() => '')
  const text = progress.kind === 'left' ? t.left(progress.n) : progress.kind === 'stale' ? (progress.since ? t.stale(dayOf(progress.since)) : t.never) : t[progress.kind]
  return (
    <li data-progress={progress.kind}>
      <svg className="ma-ring" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="16" />
        {progress.kind !== 'unknown' && progress.kind !== 'byHand' && <circle className="is-part" cx="20" cy="20" r="16" pathLength="1" style={{ strokeDashoffset: 1 - part }} />}
        {progress.kind === 'done' && <path d="M13 20.5l5 5 9.5-10.5" pathLength="1" />}
        {/* How much is sorted, while some is left. */}
        {progress.kind === 'left' && part > 0 && part < 1 && <text x="20" y="20" className="ma-ring-share">{Math.min(99, Math.round(part * 100))}<tspan>%</tspan></text>}
      </svg>
      <span><b>{name}</b><small>{text}</small></span>
    </li>
  )
}

/** The sum of the month, whether it can still change, and how far both have come. It
 *  stays in sight while the steps beside it are gone through. */
export default function SumCard({ figure, balance, title, state, people, mine, partner, parts, hideAmount }: {
  /** The big figure, for the top bar to follow. */
  figure: (element: HTMLElement | null) => void
  balance: Transfer
  /** Who owes whom for what. */
  title: string
  state: SumState
  people: { me: string; other: string }
  mine: Progress
  partner: Progress
  /** How much of each one's purchases are sorted, 0–1. */
  parts: { me: number; other: number }
  /** Nothing is known yet. */
  hideAmount: boolean
}) {
  const t = useMessages(vm).month
  return (
    <aside className="ma-sum" aria-label={t.sum} data-state={state} data-sum={hideAmount ? undefined : balance.amount}>
      <h2 className="view-soft balance-label">{title}</h2>
      {!hideAmount && (
        <p className="big balance-amount" ref={figure}>
          <Money value={balance.amount} currencySuffix={CURRENCY_SUFFIX[currencyState.current] || 'kr'} maxDecimals={2} />
          <FigureChange value={balance.amount} format={fmtMoney} />
        </p>
      )}
      {state !== 'none' && <span key={state} className="ma-sum-state">{t.states[state]}</span>}
      {state !== 'settled' && (
        <ul className="ma-people">
          <PersonLine name={people.me} progress={mine} part={parts.me} />
          <PersonLine name={people.other} progress={partner} part={parts.other} />
        </ul>
      )}
    </aside>
  )
}
