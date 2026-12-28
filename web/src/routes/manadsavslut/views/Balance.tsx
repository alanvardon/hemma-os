import { useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import Collapse from '../../../components/Collapse'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import { otherPerson, type Item, type Person } from '../../../lib/manadsavslut'
import { owedFor } from '../../../lib/month-end-sort'
import { m } from '../messages'
import { fmtMoney, M } from '../shared'
import { vm } from './messages'
import { usePurchaseWords } from './usePurchaseWords'

/** How far a settlement has come on screen: the two sides take each other out, then the rest goes. */
export type Closing = { ids: ReadonlySet<string>; step: 1 | 2 } | null

/** What each owes for what the other has paid, and what it was for: one bar for each kind of purchase. */
export function WhatFor({ items, nameOf, closing, onOpen }: {
  items: readonly Item[]
  nameOf: (p: Person) => string
  closing: Closing
  onOpen: (itemId: string) => void
}) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const s = v.settle
  const words = usePurchaseWords(nameOf)
  const [shown, setShown] = useState<string | null>(null)
  const sides = useMemo(() => (['a', 'b'] as const).map((payer) => ({ payer, ...owedFor(items, payer) })), [items])
  const longest = Math.max(1, ...sides.flatMap((side) => side.groups.map((group) => group.total)))
  const closes = (rows: readonly Item[]) => (closing ? rows.reduce((sum, item) => sum + (closing.ids.has(item.id) ? item.amount : 0), 0) : 0)
  const closed = sides.map((side) => Math.max(0, side.groups.reduce((sum, group) => sum + closes(group.items), 0)))
  const cancels = closing ? (closing.step === 2 ? Infinity : Math.min(...closed)) : 0

  return (
    <div className="ma-for">
      <h3>{s.whatFor}</h3>
      {sides.map(({ payer, total, groups }, i) => {
        // The part of what closes that is gone so far.
        const gone = closed[i] ? Math.min(1, cancels / closed[i]) : 0
        return (
          <div key={payer} className="ma-side" data-side={payer}>
            <p className="ma-side-head"><span>{s.owesFor(nameOf(otherPerson(payer)), nameOf(payer))}</span><b>{M(total - closed[i] * gone)}</b></p>
            {groups.map((group, rank) => {
              const id = payer + group.key
              const open = shown === id
              const left = group.total - closes(group.items) * gone
              const names = [...new Set(group.items.map((item) => words.name(item.description)))]
              return (
                <div key={group.key} className="ma-kind-row">
                  <button type="button" className="ma-kind-line" aria-expanded={open} onClick={() => setShown(open ? null : id)}>
                    <span className="ma-kind-name">
                      <b>{t.insights.categories[group.key as keyof typeof t.insights.categories] ?? group.key}</b>
                      <small>{names.slice(0, 3).join(', ')}{names.length > 3 && ` +${names.length - 3}`}</small>
                    </span>
                    <span className="ma-kind-track" aria-hidden="true"><i style={{ width: `${Math.max(0, left) / longest * 100}%`, animationDelay: `${rank * 70}ms` }} /></span>
                    <span className="ma-kind-sum">{M(left)}</span>
                    <Icon icon={ChevronRight} size={18} className="line-chevron" />
                  </button>
                  <Collapse open={open}>
                    <ul className="ma-kind-items">
                      {group.items.map((item) => (
                        <li key={item.id}>
                          <button type="button" aria-haspopup="dialog" onClick={() => onOpen(item.id)}>
                            <span>{words.name(item.description)} <small>{words.day(item.date_purchased)}</small></span><b>{fmtMoney(item.amount)}</b>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Collapse>
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
