import { useLang, useMessages } from '../../../components/LanguageProvider'
import { monthKey, otherPerson, type Person, type Treatment } from '../../../lib/manadsavslut'
import type { PurchaseLabel } from '../../../lib/month-end-sort'
import { m, NO_DESCRIPTION } from '../messages'
import { vm } from './messages'

/** "november", or "all months". All of them is one month when `rows` are only from one. */
export function useMonthName() {
  const v = useMessages(vm).settle
  const { lang } = useLang()
  return (month: string, rows: readonly { date_purchased: string }[]): string => {
    const found = new Set(rows.map((row) => monthKey(row.date_purchased)))
    const key = month === 'all' && found.size === 1 ? [...found][0] : month
    if (key === 'all') return v.allMonths
    if (key === '') return v.noMonth
    return new Date(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1).toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { month: 'long' })
  }
}

/** The words for a purchase: its name, its day, and who pays for it. With `self`, the
 *  one who is signed in is "you". */
export function usePurchaseWords(nameOf: (p: Person) => string, self: Person | null = null) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const { lang } = useLang()
  const fullOf = (other: Person, refund: boolean) => (other === self ? (refund ? v.month.shared.fullYouRefund : v.month.shared.fullYou) : (refund ? v.sort.fullRefund : v.sort.full)(nameOf(other)))
  const labelOf = (label: PurchaseLabel, payer: Person, amount: number) => ({
    choose: v.sort.choose, split: v.sort.split, full: fullOf(otherPerson(payer), amount < 0),
    exclude: v.sort.own, pending: v.sort.later, settled: v.purchases.settled,
  })[label]
  const dayOf = (date: string) => new Date(date + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'short' }).replace('.', '')
  return {
    labelOf,
    optionsFor: (payer: Person, amount: number) => (['split', 'full', 'exclude', 'pending'] as Treatment[]).map((how) => ({ how, label: labelOf(how, payer, amount) })),
    /** The same as buttons of their own, with room for more words. */
    choicesFor: (payer: Person, amount: number) => (['split', 'full', 'exclude', 'pending'] as Treatment[]).map((how) => ({ how, label: how === 'split' ? v.sort.splitLong : labelOf(how, payer, amount) })),
    ask: (name: string, amount: number) => (amount < 0 ? v.sort.whoRefund : v.sort.who)(name),
    name: (description: string) => (!description.trim() || description === NO_DESCRIPTION ? t.noDescription : description.trim()),
    day: (date: string) => (date ? dayOf(date) : t.noDate),
    dayOf,
    cardOf: (payer: Person) => (payer === self ? v.sort.yourCard : v.sort.card(nameOf(payer))),
  }
}
