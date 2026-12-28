import { useCallback, useEffect, useState } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { usePersonIdentity } from '../../components/usePersonIdentity'
import { useReadFailed } from '../../components/useReadFailed'
import { bankAccessEnds, bankItems, type BankAccessEnd } from '../../lib/bank-deadlines'
import { currentUserId, listBankAccounts, type BankAccount } from '../../lib/bank-feed-store'
import { rateEnds, rateItems, type RateEnd, type RateEndData } from '../../lib/deadlines'
import type { HouseItem } from '../../lib/huskalendern'
import * as Store from '../../lib/huskalendern-store'
import * as mortgageStore from '../../lib/mortgage-store'
import { m } from './messages'

const NO_MORTGAGE: RateEndData = { mortgages: [], parts: [], periods: [], payments: [] }

async function readMortgage(): Promise<RateEndData> {
  const [mortgages, parts, periods, payments] = await Promise.all([
    mortgageStore.listMortgages(),
    mortgageStore.listLoanParts(),
    mortgageStore.listRatePeriods(),
    mortgageStore.listPayments(),
  ])
  return { mortgages, parts, periods, payments }
}

/** What is saved, and the rows worked out from other tools (plan 210), which never are. */
export function useHouse(today: string) {
  const t = useMessages(m).auto
  const [items, setItems] = useState<HouseItem[]>([])
  const [mortgage, setMortgage] = useState<RateEndData>(NO_MORTGAGE)
  const [mortgageBroken, setMortgageBroken] = useState(false)
  const [bank, setBank] = useState<{ accounts: BankAccount[]; userId: string | null } | null>(null)
  const [bankFailed, setBankFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // With nothing saved here either, we don't know that the calendar is empty.
  const unread = useReadFailed('house_items') && !items.length
  // Any of the three decides which rate dates there are.
  const mortgagesFailed = useReadFailed('mortgages')
  const partsFailed = useReadFailed('mortgage_loan_parts')
  const periodsFailed = useReadFailed('mortgage_rate_periods')

  const { myPerson, people } = usePersonIdentity()
  const partnerName = (myPerson && people.find((p) => p.id !== myPerson.id)?.display_name) || t.partner

  // Only the saved rows: a save or delete changes nothing in the other tools.
  const refresh = useCallback(async () => { setItems(await Store.listItems()) }, [])
  useEffect(() => {
    // A failed read gives the saved copy. Should it break altogether, the
    // calendar is still shown, and says what is missing.
    const rateDates = readMortgage().then(setMortgage, () => setMortgageBroken(true))
    void Promise.all([refresh(), rateDates]).then(() => setLoaded(true))
    // Not waited for: it has no saved copy and must not hold up the calendar.
    Promise.all([listBankAccounts(), currentUserId()]).then(
      ([accounts, userId]) => setBank({ accounts, userId }),
      () => setBankFailed(true),
    )
  }, [refresh])

  const rates = rateEnds(mortgage, today)
  const access = bank ? bankAccessEnds(bank.accounts, Date.now()) : []
  // Titles are made here and not when read, so they follow the language.
  const rateTitle = (rate: RateEnd) => t.rateTitle(rate.partLabels.map((label) => label.trim() || t.loanPart).join(', '))
  const bankTitle = (end: BankAccessEnd) => (end.expired ? t.bankExpired : t.bankExpires)(
    end.bank.trim() || t.unknownBank, end.userId === bank?.userId ? t.you : partnerName)

  return {
    items,
    /** Saved and automatic rows together. */
    rows: loaded ? [...items, ...rateItems(rates, rateTitle), ...bankItems(access, bankTitle)] : [],
    loaded, unread, refresh, bankFailed,
    // Saved rate rows are shown as they are; the offline banner says they may be old.
    ratesFailed: loaded && (mortgageBroken || mortgagesFailed || partsFailed || periodsFailed) && !rates.length,
  }
}
