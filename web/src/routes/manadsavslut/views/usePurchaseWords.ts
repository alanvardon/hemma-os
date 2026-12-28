import { useLang, useMessages } from '../../../components/LanguageProvider'
import { otherPerson, type Person, type Treatment } from '../../../lib/manadsavslut'
import type { PurchaseLabel } from '../../../lib/month-end-sort'
import { m, NO_DESCRIPTION } from '../messages'
import { vm } from './messages'

/** The words for a purchase: its name, its day, and who pays for it. */
export function usePurchaseWords(nameOf: (p: Person) => string) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const { lang } = useLang()
  const labelOf = (label: PurchaseLabel, payer: Person, amount: number) => ({
    choose: v.sort.choose, split: v.sort.split, full: (amount < 0 ? v.sort.fullRefund : v.sort.full)(nameOf(otherPerson(payer))),
    exclude: v.sort.own, pending: v.sort.later, settled: v.purchases.settled,
  })[label]
  return {
    labelOf,
    optionsFor: (payer: Person, amount: number) => (['split', 'full', 'exclude', 'pending'] as Treatment[]).map((how) => ({ how, label: labelOf(how, payer, amount) })),
    ask: (name: string, amount: number) => (amount < 0 ? v.sort.whoRefund : v.sort.who)(name),
    name: (description: string) => (!description.trim() || description === NO_DESCRIPTION ? t.noDescription : description.trim()),
    day: (date: string) => (date ? new Date(date + 'T12:00:00').toLocaleDateString(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'short' }).replace('.', '') : t.noDate),
  }
}
