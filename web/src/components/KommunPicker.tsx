import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Check, MapPin } from 'lucide-react'
import { withDecimals } from '../lib/format'
import { allKommuner, findKommuner, kommunTax, type KommunTax } from '../lib/municipal-tax'
import Collapse from './Collapse'
import Icon from './Icon'
import { m } from './KommunPicker.messages'
import { useMessages } from './LanguageProvider'

/** A kommun by name, and where its tax lies among all of them. The list unfolds in
 *  the page below the field, so that a panel can't cut it off. */
export default function KommunPicker({ kommun, ratePct, year, disabled, onPick }: {
  kommun: string | null | undefined
  /** The rate in use, also one that was written. */
  ratePct: number
  year: number
  disabled?: boolean
  onPick: (kommun: KommunTax) => void
}) {
  const t = useMessages(m)
  const id = useId()
  const kommuner = useMemo(() => allKommuner(year), [year])
  const chosen = kommunTax(kommun, year)
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(false)
  // Null until something is written: then all are shown, from the chosen one.
  const [written, setWritten] = useState<string | null>(null)
  const found = useMemo(() => findKommuner(kommuner, written ?? ''), [kommuner, written])
  const [marked, setMarked] = useState(-1)
  const optionId = (one: KommunTax) => `${id}-${one.code}`

  const show = () => {
    if (open || disabled) return
    setOpen(true)
    setWritten(null)
    setMarked(kommuner.findIndex((one) => one.code === kommun))
  }
  const hide = () => { setOpen(false); setWritten(null) }
  const pick = (one: KommunTax) => { hide(); if (one.code !== kommun) onPick(one) }

  // The marked one is in sight, and the list itself when it has unfolded.
  useEffect(() => {
    if (open) list.current?.children[marked]?.scrollIntoView?.({ block: 'nearest' })
  }, [open, marked, found])
  useEffect(() => {
    if (!open) return
    field.current?.select()
    const wait = setTimeout(() => list.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }), 340)
    return () => clearTimeout(wait)
  }, [open])

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) return show()
      if (found.length) setMarked((at) => (at < 0 ? (event.key === 'ArrowDown' ? 0 : found.length - 1) : (at + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length))
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      if (found[marked]) pick(found[marked])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault() // only the list, and not the panel around it
      hide()
    }
  }

  const [low, high] = useMemo(() => {
    const byRate = [...kommuner].sort((a, b) => a.ratePct - b.ratePct)
    return [byRate[0], byRate.at(-1)!]
  }, [kommuner])
  const at = (ratePct - low.ratePct) / (high.ratePct - low.ratePct)
  const rate = (value: number) => withDecimals(value, 2) + '\u00a0%'
  return (
    <div className="kommun-picker">
      <label htmlFor={id}>{t.label}</label>
      <div className="kommun-field">
        <Icon icon={MapPin} size={18} />
        <input ref={field} id={id} type="text" role="combobox" aria-expanded={open} aria-controls={id + '-list'} aria-autocomplete="list" aria-describedby={id + '-about'}
          aria-activedescendant={open && found[marked] ? optionId(found[marked]) : undefined}
          autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" disabled={disabled} placeholder={t.placeholder}
          value={written ?? chosen?.name ?? ''} onClick={show} onKeyDown={onKeyDown} onBlur={hide}
          onChange={(event) => { setOpen(true); setWritten(event.target.value); setMarked(event.target.value.trim() ? 0 : -1) }} />
      </div>
      <Collapse open={open}>
        {/* A press on the list must not take the focus from the field, which would close it. */}
        <ul ref={list} id={id + '-list'} role="listbox" aria-label={t.label} className="kommun-list" onMouseDown={(event) => event.preventDefault()}>
          {found.map((one, n) => (
            <li key={one.code} id={optionId(one)} role="option" aria-selected={one.code === kommun} className={n === marked ? 'is-marked' : undefined}
              style={{ '--n': Math.min(n, 8) } as CSSProperties} onClick={() => pick(one)}>
              <span>{one.name}</span>
              {one.code === kommun && <Icon icon={Check} size={16} />}
              <b>{rate(one.ratePct)}</b>
            </li>
          ))}
        </ul>
        {!found.length && <p className="kommun-none">{t.none}</p>}
      </Collapse>
      <p className="visually-hidden" role="status">{open && written ? (found.length ? t.found(found.length) : t.none) : ''}</p>
      <div className="kommun-scale" aria-hidden="true">
        <i>{at >= 0 && at <= 1 && <b style={{ left: `${at * 100}%` }} />}</i>
        <span>{t.lowest}: {low.name} {rate(low.ratePct)}</span>
        <span>{t.highest}: {high.name} {rate(high.ratePct)}</span>
      </div>
      <p id={id + '-about'} className="kommun-about">
        {!chosen ? t.intro : chosen.missing ? t.missing(year, chosen.year, rate(chosen.ratePct)) : t.follows(rate(chosen.ratePct), chosen.year)}
        {chosen?.other && !chosen.missing && chosen.other.ratePct !== chosen.ratePct
          && ' ' + (chosen.other.year > chosen.year ? t.next : t.before)(rate(chosen.other.ratePct), chosen.other.year)}
      </p>
    </div>
  )
}
