import { useRef, useState } from 'react'
import { ChevronDown, Lock } from 'lucide-react'
import AnimatedRows from '../../../components/AnimatedRows'
import Collapse from '../../../components/Collapse'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import type { Person, Treatment } from '../../../lib/manadsavslut'
import { fmtMoney } from '../shared'
import type { Purchase } from '../useSorting'
import { vm } from './messages'
import TreatmentPick from './TreatmentPick'
import { usePurchaseWords } from './usePurchaseWords'

export interface PurchaseActions {
  onRelabel: (purchase: Purchase, how: Treatment, message: string) => void
  onOpen: (itemId: string) => void
  onOpenPayment: (paymentId: string) => void
  /** To where an undecided one is decided. */
  onSort: (purchase: Purchase) => void
}

/** Purchases, each with a label that says what it is. The label is pressed to change it. */
export default function PurchaseRows({ rows, nameOf, actions }: { rows: readonly Purchase[]; nameOf: (p: Person) => string; actions: PurchaseActions }) {
  const v = useMessages(vm)
  const words = usePurchaseWords(nameOf)
  const [changing, setChanging] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  function pick(purchase: Purchase, how: Treatment, to: string) {
    setChanging(null)
    // The choices fold away: the focus goes back to the label.
    list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(purchase.id)}"] button.ma-label`)?.focus({ preventScroll: true })
    if (how !== purchase.label) actions.onRelabel(purchase, how, v.sort.sortedOne(words.name(purchase.description), to))
  }

  return (
    <div ref={list}><AnimatedRows rows={rows} className="lines ma-labelled">
      {(purchase) => {
        const { id, item, label, payer, amount } = purchase
        const name = words.name(purchase.description)
        const text = words.labelOf(label, payer, amount)
        const open = changing === id
        const owed = item && !item.pending && !item.paid ? (item.amount < 0 ? v.purchases.gets : v.purchases.owes)(nameOf(item.owed_by), fmtMoney(Math.abs(item.amount))) : null
        const main = (<>
          <span className="line-text">
            <b>{name}</b>
            <small>{v.purchases.line(words.day(purchase.date_purchased), nameOf(payer))}{item?.personal_items?.length ? ` · ${v.purchases.personal}` : ''}{item?.note && ` · ${item.note}`}</small>
          </span>
          <span className="line-number"><b>{fmtMoney(amount)}</b>{owed && <small>{owed}</small>}</span>
        </>)
        const press = item && (item.paid ? item.payment_id && (() => actions.onOpenPayment(item.payment_id!)) : () => actions.onOpen(item.id))
        // Without a bank row of one's own there is nothing to keep: it is deleted.
        const options = words.optionsFor(payer, amount).map((option) => (option.how === 'exclude' && !purchase.row ? { ...option, label: v.purchases.remove } : option))
        return (
          <div className="ma-labelled-row" data-row={id} data-label={label}>
            <div className="ma-labelled-line">
              {press
                ? <button type="button" className="line is-button" aria-haspopup="dialog" title={item?.paid ? v.purchases.settledHint : undefined} onClick={press}>{main}</button>
                : <div className="line">{main}</div>}
              {label === 'settled'
                ? <span className="ma-label" data-label="settled"><Icon icon={Lock} size={14} />{text}</span>
                : label === 'choose'
                  ? <button type="button" className="ma-label" data-label="choose" aria-label={v.purchases.chooseFor(name)} onClick={() => actions.onSort(purchase)}>{text}</button>
                  : <button type="button" className="ma-label" data-label={label} aria-expanded={open} aria-label={v.purchases.change(name, text)} onClick={() => setChanging(open ? null : id)}>
                      <span key={label}>{text}</span><Icon icon={ChevronDown} size={15} />
                    </button>}
            </div>
            <Collapse open={open && label !== 'settled' && label !== 'choose'}>
              <div className="ma-labelled-pick">
                <TreatmentPick label={words.ask(name, amount)} value={label === 'settled' || label === 'choose' ? null : label} options={options}
                  onPick={(how) => pick(purchase, how, options.find((option) => option.how === how)!.label)} />
              </div>
            </Collapse>
          </div>
        )
      }}
    </AnimatedRows></div>
  )
}
