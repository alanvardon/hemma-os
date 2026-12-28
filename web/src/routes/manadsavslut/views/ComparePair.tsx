import type { ReactNode } from 'react'
import { Check, Equal, Lightbulb } from 'lucide-react'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import { stockholmTodayISO } from '../../../lib/date'
import type { Person } from '../../../lib/manadsavslut'
import { fmtMoney } from '../shared'
import { vm } from './messages'
import type { PurchaseActions } from './PurchaseRows'
import type { PairCard } from './SortView'
import { usePurchaseWords } from './usePurchaseWords'

/**
 * A purchase from the bank beside the saved one that it is like, with what is known
 * about each. The user says whether they are the same: nothing is filled in. Either
 * answer takes the pair away at once.
 */
export default function ComparePair({ card, same, likely, nameOf, actions, onSame, onSecond }: {
  card: PairCard
  /** Just said to be the same: on its way out. */
  same: boolean
  likely: 'second' | 'same' | null
  nameOf: (p: Person) => string
  actions: PurchaseActions
  onSame: () => void
  onSecond: () => void
}) {
  const v = useMessages(vm)
  const s = v.sort
  const words = usePurchaseWords(nameOf)
  const { match } = card.pair
  const label = match.paid ? 'settled' : match.pending ? 'pending' : match.split ? 'split' : 'full'
  const open = match.paid ? match.payment_id && (() => actions.onOpenPayment(match.payment_id!)) : () => actions.onOpen(match.id)
  const added = Number.isNaN(Date.parse(match.created_at)) ? null : stockholmTodayISO(new Date(match.created_at))

  const side = (which: 'bank' | 'saved', title: string, name: string, date: string, payer: Person, amount: number, facts: ReactNode) => (
    <section className="ma-side-card" data-which={which} aria-label={title}>
      <h3>{title}</h3>
      <b>{words.name(name)}</b>
      <span className="ma-side-amount" data-amount={which === 'bank' ? '' : undefined}>{fmtMoney(amount)}</span>
      <small>{words.day(date)} · {s.card(nameOf(payer))}</small>
      <div className="ma-side-facts">{facts}</div>
    </section>
  )

  return (
    <div className="ma-compare" data-row={card.id} data-same={same || undefined}>
      <div className="ma-compare-sides">
        {side('bank', s.fromBank, card.name, card.pair.date_purchased, card.payer, card.amount, <><p>{s.notCounted}</p><p>{s.onlyYou}</p></>)}
        <span className="ma-compare-sign" aria-hidden="true"><Icon key={String(same)} icon={same ? Check : Equal} size={20} /></span>
        {side('saved', s.saved, match.description, match.date_purchased, match.fronted_by, match.enter_amount, <>
          <p><strong>{words.labelOf(label, match.fronted_by, match.enter_amount)}</strong></p>
          {label !== 'pending' && label !== 'settled' && <p>{(match.amount < 0 ? v.purchases.gets : v.purchases.owes)(nameOf(match.owed_by), fmtMoney(Math.abs(match.amount)))}</p>}
          {added && <p>{s.addedOn(words.day(added))}</p>}
          {match.note && <p>“{match.note}”</p>}
          {open && <button type="button" className="link-btn" aria-haspopup="dialog" onClick={open}>{s.openSaved}</button>}
        </>)}
      </div>
      {(same || likely) && <p className="ma-compare-hint" data-hint={same ? 'done' : likely}><Icon icon={same ? Check : Lightbulb} size={16} />{same ? s.countsOnce : likely === 'second' ? s.hintSecond : s.hintSame}</p>}
      <div className="ma-compare-pick" role="group" aria-label={s.howMany(card.name)}>
        <button type="button" className="ma-choice" onClick={onSame}>{s.isSame}<small>{s.isSameText}</small></button>
        <button type="button" className="ma-choice" onClick={onSecond}>{s.isTwo}<small>{s.isTwoText}</small></button>
      </div>
    </div>
  )
}
