import { Check, Hourglass } from 'lucide-react'
import AnimatedRows from '../../../components/AnimatedRows'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import type { Item, Person, Treatment } from '../../../lib/manadsavslut'
import type { Progress } from '../../../lib/month-end-page'
import { fmtMoney } from '../shared'
import { WhatFor } from './Balance'
import { vm } from './messages'
import TreatmentPick from './TreatmentPick'
import { usePurchaseWords } from './usePurchaseWords'

/** What the sum is made of, what is still to be talked about, and whether the other
 *  one has sorted everything. */
export default function CheckStep({ open, talk, left, partner, partnerName, nameOf, onOpen, onDecide, onNext }: {
  open: readonly Item[]
  /** Saved as "ask later". */
  talk: readonly Item[]
  /** The user's own that are not sorted. */
  left: number
  partner: Progress
  partnerName: string
  nameOf: (p: Person) => string
  onOpen: (itemId: string) => void
  onDecide: (item: Item, how: Treatment, message: string) => void
  onNext: () => void
}) {
  const v = useMessages(vm)
  const s = v.sort, t = v.month
  const words = usePurchaseWords(nameOf)
  const all = !left && partner.kind === 'done'
  const mine = left ? t.check.youLeft(left) + ' ' : ''
  const [lead, text] = left && partner.kind === 'done' ? [t.check.youLeft(left), t.check.canChange]
    : partner.kind === 'left' ? [t.check.theyLeft(partnerName, partner.n), t.check.canChange + ' ' + t.check.onlyCount]
      : partner.kind === 'stale' ? [partner.since ? t.check.stale(partnerName, words.dayOf(partner.since)) : t.check.never(partnerName), t.check.staleText(partnerName)]
        : partner.kind === 'done' ? [t.check.all, talk.length ? t.check.butTalk : '']
          : [partner.kind === 'byHand' ? t.check.byHand(partnerName) : t.check.unknown(partnerName), t.check.ask]
  return (
    <div className="ma-box">
      {open.length > 0 ? <WhatFor items={open} nameOf={nameOf} onOpen={onOpen} /> : <p className="view-soft">{t.check.nothing}</p>}
      {talk.length > 0 && (
        <div className="ma-talk">
          <h3>{s.talk} <em key={talk.length}>{talk.length}</em></h3>
          <p className="view-soft">{s.talkText}</p>
          <AnimatedRows rows={talk} className="lines">{(item) => {
            const name = words.name(item.description), options = words.optionsFor(item.fronted_by, item.enter_amount)
            return (
              <div className="ma-sort-row" data-row={item.id}>
                <span className="line-text"><b>{name}</b><small>{words.day(item.date_purchased)} · {s.card(nameOf(item.fronted_by))}</small></span>
                <span className="ma-sort-amount">{fmtMoney(item.enter_amount)}</span>
                <TreatmentPick label={words.ask(name, item.enter_amount)} value="pending" options={options}
                  onPick={(how) => { if (how !== 'pending') onDecide(item, how, s.sortedOne(name, options.find((option) => option.how === how)!.label)) }} />
              </div>
            )
          }}</AnimatedRows>
        </div>
      )}
      <p className="ma-note" data-tone={all ? 'good' : undefined}><Icon icon={all ? Check : Hourglass} size={18} /><span><b>{partner.kind === 'done' ? '' : mine}{lead}</b> {text}</span></p>
      <div className="ma-box-go"><button type="button" className={all ? 'btn-go is-tall' : 'btn-quiet'} onClick={onNext}>{all ? t.check.right : partner.kind === 'left' || left ? t.check.goOn : t.check.right}</button></div>
    </div>
  )
}
