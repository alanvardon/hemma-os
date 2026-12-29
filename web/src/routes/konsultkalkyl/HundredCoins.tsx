import { useMemo, useState } from 'react'
import CoinPiles, { type CoinPile } from '../../components/CoinPiles'
import { usePointedPile } from '../../components/usePointedPile'
import { useMessages } from '../../components/LanguageProvider'
import type { KonsultResult } from '../../lib/konsult'
import { deal, hundred, monthly, NO_COINS, PILES, type Counts, type Dealt, type Pile } from '../../lib/konsult-view'
import { m } from '../Konsultkalkyl.messages'
import { COLOR, kr } from './shared'

/** What is kept and what is missing are never there at once, and share a place. */
const PLACES: CoinPile<Pile>[] = [
  { key: 'pocket', column: 0, color: COLOR.pocket }, { key: 'pension', column: 1, color: COLOR.pension }, { key: 'tax', column: 2, color: COLOR.tax },
  { key: 'costs', column: 3, color: COLOR.costs }, { key: 'kept', column: 4, color: COLOR.kept }, { key: 'missing', column: 4, color: COLOR.missing, hollow: true },
]
const same = (one: Counts, other: Counts) => PILES.every((pile) => one[pile] === other[pile])

/** Where every 100 kr goes: a coin for each krona, in piles. When something changes, the
 *  coins that end up somewhere else hop over there, and the others stay. A pile, or its
 *  name under it, can be pointed at: the others step back. Under each name is what the
 *  pile is in a month, for everyone, so that pointing only shows it, it tells nothing new. */
export default function HundredCoins({ result }: { result: KonsultResult }) {
  const t = useMessages(m).hundred
  const counts = useMemo(() => hundred(result), [result])
  const month = useMemo(() => monthly(result), [result])
  const { lit, coins, names } = usePointedPile<Pile>()
  const [now, setNow] = useState<{ counts: Counts; coins: Dealt } | null>(() => counts && { counts, coins: deal(NO_COINS, counts) })
  if (counts ? !now || !same(now.counts, counts) : now) setNow(counts && { counts, coins: deal(now?.coins ?? NO_COINS, counts) })

  if (!now) return <div className="kk-hundred"><h3>{t.title}</h3><p className="kk-coins-none">{t.none}</p></div>
  const piles = PILES.filter((pile) => pile !== (now.counts.missing ? 'kept' : 'missing'))
  return (
    <div className="kk-hundred">
      <h3>{t.title} <small>{t.sub}</small></h3>
      <CoinPiles coins={now.coins} piles={PLACES} className="kk-coins" {...coins} />
      <ul className={'kk-piles' + (lit ? ' is-lit' : '')} {...names}>
        {piles.map((pile) => (
          <li key={pile} data-pile={pile} className={[pile === 'missing' && 'is-warn', pile === lit && 'is-on'].filter(Boolean).join(' ') || undefined}>
            <b>{now.counts[pile]}{'\u00a0'}kr</b><small>{t.piles[pile]}</small><span className="kk-month">{kr(month[pile])}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
