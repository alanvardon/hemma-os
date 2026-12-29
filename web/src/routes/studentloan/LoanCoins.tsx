import { useMemo, useState } from 'react'
import CoinPiles, { type CoinPile } from '../../components/CoinPiles'
import { usePointedPile } from '../../components/usePointedPile'
import { useMessages } from '../../components/LanguageProvider'
import { dealCoins, noCoins } from '../../lib/coins'
import { coinWorth, LOAN_PILES, loanCoins, type LoanPile, type PayYear } from '../../lib/studentloan-view'
import { m } from '../StudentLoan.messages'
import { COLOR, gbp, P } from './shared'

const PLACES: CoinPile<LoanPile>[] = LOAN_PILES.map((key, column) => ({ key, column, color: COLOR[key], hollow: key === 'writtenOff' }))

/** How the loan is paid when it is paid in `one`: a little each month, the rest at once,
 *  and what is never paid. With another year the coins hop from pile to pile. */
export default function LoanCoins({ years, one, owed }: { years: readonly PayYear[]; one: PayYear; owed: number }) {
  const t = useMessages(m).when
  const worth = useMemo(() => coinWorth(years), [years])
  const [now, setNow] = useState(() => ({ one, worth, coins: dealCoins(LOAN_PILES, noCoins(LOAN_PILES), loanCoins(one, worth)) }))
  if (now.one !== one || now.worth !== worth) setNow({ one, worth, coins: dealCoins(LOAN_PILES, now.coins, loanCoins(one, worth)) })
  const { lit, coins, names } = usePointedPile<LoanPile>()
  const more = one.nominal - owed
  return (
    <div className="sl-coins">
      <h3>{one.run ? t.coinsRun : one === years[0] ? t.coinsNow : t.coins(one.year)} <small>{t.worth(gbp(worth))}</small></h3>
      <CoinPiles coins={now.coins} piles={PLACES} className="sl-piles-drawn" wide={6} rows={9} {...coins} />
      <ul className={'sl-piles' + (lit ? ' is-lit' : '')} {...names}>
        {LOAN_PILES.map((pile) => <li key={pile} data-pile={pile} className={pile === lit ? 'is-on' : undefined}><b>{P(one[pile])}</b><small>{t.piles[pile]}</small></li>)}
      </ul>
      <p className="sl-says" data-testid="total">{t.total(gbp(one.nominal))} {more >= 0.5 ? t.over(gbp(more)) : more <= -0.5 ? t.under(gbp(-more)) : t.even}</p>
    </div>
  )
}
