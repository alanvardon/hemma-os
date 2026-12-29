import { useEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import AnimatedRows from '../../../components/AnimatedRows'
import Collapse from '../../../components/Collapse'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import type { Person, Treatment } from '../../../lib/manadsavslut'
import { fmtMoney } from '../shared'
import type { Purchase } from '../useSorting'
import { vm } from './messages'
import type { PurchaseActions } from './PurchaseRows'
import TreatmentPick from './TreatmentPick'
import { usePurchaseWords } from './usePurchaseWords'

const FEW = 8

export interface RowData {
  id: string
  name: string
  text: string
  amount: number
  /** What was chosen, when the text doesn't say it. */
  tag?: string
  /** Null: it can only be looked at. */
  purchase: Purchase | null
}

/** Sorted purchases. One is pressed to show its choices, in one row with a pencil for
 *  everything else about it. With `asking` the choices are there from the start. */
export default function RowList({ rows, asking = false, nameOf, self, actions, reveal }: {
  rows: readonly RowData[]
  asking?: boolean
  nameOf: (p: Person) => string
  self: Person | null
  actions: PurchaseActions
  /** One that was just added: shown, wherever in the list it is. */
  reveal?: string | null
}) {
  const v = useMessages(vm)
  const s = v.month.shared
  const words = usePurchaseWords(nameOf, self)
  const [opened, setOpened] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const at = rows.findIndex((row) => row.id === reveal)
  const everything = all || at >= FEW

  useEffect(() => {
    if (at >= 0) list.current?.querySelector(`[data-row="${CSS.escape(rows[at].id)}"]`)?.scrollIntoView?.({ block: 'center' })
  // Only when it comes, not when the list changes later.
  }, [at >= 0 && reveal]) // eslint-disable-line react-hooks/exhaustive-deps

  // One that leaves takes the focus with it: it goes to the next one.
  const pressed = useRef<{ id: string; at: number } | null>(null)
  useEffect(() => {
    const was = pressed.current
    if (!was || rows.some((row) => row.id === was.id)) return
    pressed.current = null
    const active = document.activeElement
    if (active && active !== document.body && !active.closest('[inert]')) return
    const next = rows[Math.min(was.at, rows.length - 1)]
    const button = next && list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(next.id)}"] button`)
    ;(button || list.current?.closest('.ma-step')?.querySelector<HTMLElement>('.ma-step-title'))?.focus({ preventScroll: true })
  }, [rows])

  function pick(row: RowData, purchase: Purchase, how: Treatment, label: string) {
    pressed.current = { id: row.id, at: rows.indexOf(row) }
    setOpened(null)
    if (!asking) list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.id)}"] .ma-row-line`)?.focus({ preventScroll: true })
    if (how !== purchase.label) actions.onRelabel(purchase, how, v.sort.sortedOne(row.name, label))
  }

  return (
    <div ref={list}>
      <AnimatedRows key={String(everything)} rows={everything ? rows : rows.slice(0, FEW)} className="ma-rows">
        {(row) => {
          const { id, name, purchase } = row
          const open = asking || opened === id
          const line = (<>
            <span className="line-text"><b>{name}</b><small>{row.text}</small></span>
            <span className="ma-row-amount">{fmtMoney(row.amount)}</span>
            {row.tag !== undefined && <span className="ma-row-tag">{row.tag}</span>}
          </>)
          if (!purchase) return <div className="ma-row" data-row={id}><div className="ma-row-line">{line}</div></div>
          const { item, label, payer, amount } = purchase
          // Without a bank row of one's own there is nothing to keep: it is deleted.
          const options = words.choicesFor(payer, amount).filter(({ how }) => !asking || how !== 'pending')
            .map((option) => (option.how === 'exclude' && !purchase.row ? { ...option, label: v.purchases.remove } : option))
          const value = label === 'choose' || label === 'settled' ? null : label
          return (
            <div className="ma-row" data-row={id}>
              {asking ? <div className="ma-row-line">{line}</div>
                : <button type="button" className="ma-row-line" aria-expanded={open} onClick={() => setOpened(open ? null : id)}>{line}</button>}
              <Collapse open={open} animateFirst={false} className="ma-row-fold">
                <TreatmentPick label={words.ask(name, amount)} value={value} main={asking ? null : value} options={options} onPick={(how) => pick(row, purchase, how, options.find((option) => option.how === how)!.label)}>
                  {item && <button type="button" className="ma-choice is-edit" aria-haspopup="dialog" aria-label={s.edit(name)} title={s.editHint} onClick={() => actions.onOpen(item.id)}><Icon icon={Pencil} size={17} /></button>}
                </TreatmentPick>
              </Collapse>
            </div>
          )
        }}
      </AnimatedRows>
      {rows.length > FEW && at < FEW && <button type="button" className="btn-quiet ma-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? v.settle.showFewer : v.settle.showAll(rows.length)}</button>}
    </div>
  )
}
