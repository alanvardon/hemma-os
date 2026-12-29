import FigureChange from '../../../components/FigureChange'
import { Money } from '../../../components/AnimatedNumber'
import { useMessages } from '../../../components/LanguageProvider'
import { CURRENCY_SUFFIX } from '../../../lib/format'
import type { Transfer } from '../../../lib/manadsavslut'
import type { SumState } from '../../../lib/month-end-page'
import { currencyState, fmtMoney } from '../shared'
import { vm } from './messages'

/** Who owes whom, and in one sentence whether it can still change. It stays in sight
 *  while the steps beside it are gone through. */
export default function SumCard({ figure, balance, title, state, note, hideAmount }: {
  /** The big figure, for the top bar to follow. */
  figure: (element: HTMLElement | null) => void
  balance: Transfer
  title: string
  state: SumState
  note: string
  /** Nothing is known yet. */
  hideAmount: boolean
}) {
  const t = useMessages(vm).month
  return (
    <aside className="ma-sum" aria-label={t.sum} data-state={state} data-sum={hideAmount ? undefined : balance.amount}>
      <h2 className="balance-label">{title}</h2>
      {!hideAmount && (
        <p className="big balance-amount" ref={figure} data-long={balance.amount >= 10_000 || undefined}>
          <Money value={balance.amount} currencySuffix={CURRENCY_SUFFIX[currencyState.current] || 'kr'} maxDecimals={2} />
          <FigureChange value={balance.amount} format={fmtMoney} />
        </p>
      )}
      <p className="ma-sum-note" role="status"><span key={note}>{note}</span></p>
    </aside>
  )
}
