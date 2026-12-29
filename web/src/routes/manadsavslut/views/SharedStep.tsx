import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import { otherPerson, type Item, type Person } from '../../../lib/manadsavslut'
import type { Progress } from '../../../lib/month-end-page'
import { inboxIdOf, newestFirst, sharedBy } from '../../../lib/month-end-sort'
import { fmtMoney } from '../shared'
import type { Purchase } from '../useSorting'
import { vm } from './messages'
import type { PurchaseActions } from './PurchaseRows'
import RowList, { type RowData } from './RowList'
import { usePurchaseWords } from './usePurchaseWords'

/** The same before and after it has been saved. */
const keyOf = (item: Item) => inboxIdOf(item.source) ?? item.id

/** What is in the sum: what the other one has paid, which is what is new to the user, on
 *  a panel of its own, and then what the user has paid. What is not decided comes first. */
export default function SharedStep({ items, talk, settled, partner, partnerName, self, viewer, purchases, nameOf, actions, adding, onAdd }: {
  /** What counts; in a settled month what was settled. */
  items: readonly Item[]
  /** Saved as "ask later". */
  talk: readonly Item[]
  settled: boolean
  partner: Progress
  partnerName: string
  /** Which of the two is signed in, when that is known. */
  self: Person | null
  /** The same, or whose card is connected here: only for what is shown where. */
  viewer: Person | null
  purchases: readonly Purchase[]
  nameOf: (p: Person) => string
  actions: PurchaseActions
  /** The panel for a purchase is open. */
  adding: boolean
  onAdd: () => void
}) {
  const v = useMessages(vm)
  const s = v.month.shared
  const words = usePurchaseWords(nameOf, self)
  /** Null: "you". */
  const nameFor = (p: Person) => (p === self ? null : nameOf(p))

  const rowOf = (item: Item, amount: number, text: string): RowData => ({
    id: keyOf(item), name: words.name(item.description), amount,
    text: [words.day(item.date_purchased), text, item.note].filter(Boolean).join(' · '),
    // What is being saved right now can't be changed yet.
    purchase: settled && item.paid ? null : purchases.find((one) => one.item?.id === item.id) ?? null,
  })
  const how = (item: Item) => {
    const refund = item.enter_amount < 0, money = fmtMoney(Math.abs(item.enter_amount))
    const text = !item.split ? words.labelOf('full', item.fronted_by, item.enter_amount) : item.personal_a || item.personal_b ? s.part(money) : s.half(money)
    return refund && item.split ? `${s.refund}, ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text
  }

  // One that was added with the button is shown where it came.
  const ids = items.map(keyOf).join()
  const before = useRef<string[] | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  useEffect(() => {
    if (!before.current) return
    const fresh = ids.split(',').find((id) => id && !before.current!.includes(id))
    if (fresh) { before.current = null; setAdded(fresh) }
  }, [ids])
  useEffect(() => { if (!adding) before.current = null }, [adding])
  const add = () => { before.current = ids.split(','); onAdd() }

  const more = partner.kind === 'left' ? s.more(partnerName, partner.n) : partner.kind === 'stale' ? s.later(partnerName) : null
  const theirs = viewer && otherPerson(viewer)
  const addButton = !settled && <button type="button" className="btn-quiet ma-add" aria-haspopup="dialog" onClick={add}><Icon icon={Plus} size={17} />{self ? s.add : s.addAny}</button>
  const part = (payer: Person) => {
    const { total, rows } = sharedBy(items, payer), isTheirs = payer === theirs
    const owes = settled ? (total < 0 ? s.got : s.owed) : total < 0 ? s.gets : s.owes
    const note = !settled && (isTheirs || (!theirs && payer === 'b')) ? more : null
    if (!rows.length && !note && (settled || payer !== viewer)) return null
    return (
      <section key={payer} className={'ma-part' + (isTheirs ? ' is-theirs' : '')} data-payer={payer}>
        <header>
          <span className="ma-initial" aria-hidden="true">{[...nameOf(payer).trim()][0]?.toUpperCase()}</span>
          <h3>{s.paid(nameFor(payer))}</h3>
          <p>{owes(nameFor(otherPerson(payer)))} <b>{fmtMoney(Math.abs(total))}</b></p>
        </header>
        <RowList rows={rows.map(({ item, owed }) => rowOf(item, owed, how(item)))} nameOf={nameOf} self={self} actions={actions} reveal={added} />
        {note && <p className="ma-more">{note}</p>}
        {payer === viewer && addButton}
      </section>
    )
  }
  return (<>
    {talk.length > 0 && (
      <section className="ma-part ma-talk">
        <header><h3>{s.decide}</h3></header>
        <RowList asking rows={newestFirst(talk).map((item) => rowOf(item, item.enter_amount, words.cardOf(item.fronted_by)))} nameOf={nameOf} self={self} actions={actions} />
      </section>
    )}
    {(viewer ? [otherPerson(viewer), viewer] : ['a', 'b'] as const).map(part)}
    {!viewer && addButton}
  </>)
}
