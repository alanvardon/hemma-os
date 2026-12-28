import { useMemo, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import type { KonsultResult } from '../../lib/konsult'
import { deal, hundred, NO_COINS, PILES, type Counts, type Dealt } from '../../lib/konsult-view'
import { m } from '../Konsultkalkyl.messages'
import CoinPiles from './CoinPiles'

const same = (one: Counts, other: Counts) => PILES.every((pile) => one[pile] === other[pile])

/** Where every 100 kr goes: a coin for each krona, in piles. When something changes, the
 *  coins that end up somewhere else hop over there, and the others stay. */
export default function HundredCoins({ result }: { result: KonsultResult }) {
  const t = useMessages(m).hundred
  const counts = useMemo(() => hundred(result), [result])
  const [now, setNow] = useState<{ counts: Counts; coins: Dealt } | null>(() => counts && { counts, coins: deal(NO_COINS, counts) })
  if (counts ? !now || !same(now.counts, counts) : now) setNow(counts && { counts, coins: deal(now?.coins ?? NO_COINS, counts) })

  if (!now) return <div className="kk-hundred"><h3>{t.title}</h3><p className="kk-coins-none">{t.none}</p></div>
  const piles = PILES.filter((pile) => pile !== (now.counts.missing ? 'kept' : 'missing'))
  return (
    <div className="kk-hundred">
      <h3>{t.title} <small>{t.sub}</small></h3>
      <CoinPiles coins={now.coins} />
      <ul className="kk-piles">
        {piles.map((pile) => <li key={pile} data-pile={pile} className={pile === 'missing' ? 'is-warn' : undefined}><b>{now.counts[pile]}{'\u00a0'}kr</b><small>{t.piles[pile]}</small></li>)}
      </ul>
    </div>
  )
}
