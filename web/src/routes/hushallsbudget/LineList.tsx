import { useEffect, useId, useRef, useState, type DragEvent } from 'react'
import { ArrowRight, Ellipsis, GripVertical, Trash2 } from 'lucide-react'
import ActionMenu, { type MenuEntry } from '../../components/ActionMenu'
import AnimatedRows from '../../components/AnimatedRows'
import Icon from '../../components/Icon'
import { useLang, useMessages } from '../../components/LanguageProvider'
import type { Row } from '../../lib/hushallsbudget'
import { amountText, readAmount, type BudgetList, type Place } from '../../lib/hushallsbudget-edit'
import { defaultLabel } from '../hushallsbudgetDefaults'
import { bm } from './messages'
import type { Lines } from './useLines'

/** Lines that are changed where they stand, and "Add a line" under them. */
export default function LineList({ lines, list, rows, place, addLabel, onDrag }: {
  lines: Lines
  list: BudgetList
  rows: readonly Row[]
  /** Where these lines are, and a new one is added. */
  place: Place
  addLabel?: string
  /** With a mouse, lines can also be dragged. Null when it is let go. */
  onDrag?: (row: Row | null) => void
}) {
  const t = useMessages(bm).line
  return (
    <div className="bu-lines">
      {!rows.length && <p className="view-soft bu-none">{t.none}</p>}
      <AnimatedRows rows={rows} className="bu-line-list">
        {(row) => <Line lines={lines} list={list} row={row} place={place} onDrag={onDrag} />}
      </AnimatedRows>
      <button type="button" className="link-btn" onClick={() => lines.add(list, place)}>{addLabel ?? t.add}</button>
    </div>
  )
}

function Line({ lines, list, row, place, onDrag }: { lines: Lines; list: BudgetList; row: Row; place: Place; onDrag?: (row: Row | null) => void }) {
  const t = useMessages(bm).line
  const name = lines.rowName(row)
  const line = useRef<HTMLDivElement>(null)
  const others = lines.places(list).filter((one) => one.owner !== place.owner || one.category !== place.category)
  const menu: MenuEntry[] = [
    ...others.map((to, i): MenuEntry => ({ id: 'to' + i, icon: ArrowRight, label: t.move(lines.placeName(to)), onSelect: () => lines.move(list, row, to, line.current?.querySelector('.bu-amount')) })),
    'separator',
    { id: 'remove', danger: true, icon: Trash2, label: t.remove, onSelect: () => lines.remove(list, row) },
  ]
  const startDrag = (event: DragEvent) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', row.id)
    if (line.current) event.dataTransfer.setDragImage(line.current, 12, 24)
    onDrag?.(row)
  }
  return (
    <div className="bu-line" ref={line} data-line={row.id}>
      {onDrag && <span className="bu-grip" draggable aria-hidden="true" onDragStart={startDrag} onDragEnd={() => onDrag(null)}><Icon icon={GripVertical} size={16} /></span>}
      <NameField label={row.label} focus={lines.fresh === row.id} onChange={(label) => lines.change(list, row.id, { label })} />
      <AmountField label={t.amount(name)} amount={row.amount} onChange={(amount) => lines.change(list, row.id, { amount })} />
      <ActionMenu label={t.more(name)} items={menu} className="icon-button"><Icon icon={Ellipsis} size={18} /></ActionMenu>
    </div>
  )
}

/** The example's names are shown in the page's language. They are kept as they are
 *  saved until something else is written. */
function NameField({ label, focus, onChange }: { label: string; focus: boolean; onChange: (label: string) => void }) {
  const t = useMessages(bm).line
  const { lang } = useLang()
  const field = useRef<HTMLInputElement>(null)
  const [written, setWritten] = useState<string | null>(null)
  const before = useRef(label)
  useEffect(() => { if (focus) field.current?.focus() }, [focus])
  return (
    <input ref={field} type="text" className="bu-name-field" autoComplete="off" aria-label={t.name} placeholder={t.placeholder} value={written ?? defaultLabel(label, lang)}
      onFocus={() => { before.current = label; setWritten(defaultLabel(label, lang)) }}
      onChange={(event) => {
        const text = event.target.value
        setWritten(text)
        onChange(text.trim() === defaultLabel(before.current, lang) ? before.current : text.trim())
      }}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
      onBlur={() => setWritten(null)} />
  )
}

/** What can't be read as an amount is marked, and changes nothing. */
export function AmountField({ label, amount, onChange }: { label: string; amount: number; onChange: (amount: number) => void }) {
  const t = useMessages(bm).line
  const [written, setWritten] = useState<string | null>(null)
  const bad = written !== null && readAmount(written) === null
  const id = useId()
  return (
    <span className={'bu-amount' + (bad ? ' is-bad' : '')}>
      <input type="text" inputMode="decimal" autoComplete="off" placeholder="0" aria-label={label} aria-invalid={bad || undefined} aria-describedby={bad ? id : undefined} value={written ?? amountText(amount)}
        onFocus={() => setWritten(amountText(amount))}
        onChange={(event) => { setWritten(event.target.value); const next = readAmount(event.target.value); if (next !== null) onChange(next) }}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
        onBlur={() => setWritten(null)} />
      <span aria-hidden="true">kr</span>
      {bad && <small id={id} role="status">{t.bad}</small>}
    </span>
  )
}
