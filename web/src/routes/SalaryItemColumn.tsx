// The itemised income of the page that the salary reminder email opens
// (SalarySubmitPage). Kept apart from Löner's own panel: this page must never
// reach a store (SalarySubmitPage.import-boundary.test.ts).
import { useEffect, useState, type RefObject } from 'react'
import { X } from 'lucide-react'
import Icon from '../components/Icon'
import { formatWithSpaces, parseFormatted, money as fmt } from '../lib/hushallsbudget'

export interface SalaryItem { uid: number; label: string; amount: number }

export interface SalaryColumnCopy {
  labelPlaceholder: string
  labelAria: string
  amountAria: string
  removeAria: string
  add: string
}

function AmountInput({ value, onChange, ariaLabel, inputRef }: { value: number; onChange: (n: number) => void; ariaLabel: string; inputRef?: RefObject<HTMLInputElement | null> }) {
  const [buf, setBuf] = useState(() => formatWithSpaces(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => { if (!focused) setBuf(formatWithSpaces(value)) }, [value, focused])
  return (
    <input
      ref={inputRef} type="text" inputMode="numeric" className="sal-row-amount" aria-label={ariaLabel} value={buf}
      onFocus={() => setFocused(true)}
      onChange={(e) => { setBuf(e.target.value); onChange(parseFormatted(e.target.value)) }}
      onBlur={() => { setFocused(false); setBuf(formatWithSpaces(parseFormatted(buf))) }}
    />
  )
}

export function SalaryItemColumn({ total, items, firstAmountRef, onItemChange, onRemoveItem, onAddItem, copy }: {
  total: number
  items: SalaryItem[]
  firstAmountRef?: RefObject<HTMLInputElement | null>
  onItemChange: (uid: number, patch: Partial<SalaryItem>) => void
  onRemoveItem: (uid: number) => void
  onAddItem: () => void
  copy: SalaryColumnCopy
}) {
  return (
    <div className="income-col">
      <ul className="sal-list">
        {items.map((it, i) => (
          <li className="sal-row" key={it.uid}>
            <input
              type="text" className="sal-row-label" value={it.label} placeholder={copy.labelPlaceholder} aria-label={copy.labelAria}
              onChange={(e) => onItemChange(it.uid, { label: e.target.value })}
            />
            <AmountInput inputRef={i === 0 ? firstAmountRef : undefined} value={it.amount} onChange={(n) => onItemChange(it.uid, { amount: n })} ariaLabel={copy.amountAria} />
            <button type="button" className="icon-button" aria-label={copy.removeAria} onClick={() => onRemoveItem(it.uid)}><Icon icon={X} size={18} /></button>
          </li>
        ))}
      </ul>
      <div className="sal-foot">
        <button type="button" className="link-btn" onClick={onAddItem}>{copy.add}</button>
        <b>{fmt(total).replace(/ /g, '\u00a0')}</b>
      </div>
    </div>
  )
}
