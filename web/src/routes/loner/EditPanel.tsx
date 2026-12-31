import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import AnimatedRows from '../../components/AnimatedRows'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import Icon from '../../components/Icon'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import { SHEET_QUERY } from '../../components/sheetQuery'
import { computeBudget, type IncomeItem } from '../../lib/hushallsbudget'
import { amountText, readAmount } from '../../lib/hushallsbudget-edit'
import type { MonthView, Slot } from '../../lib/loner'
import { useMedia } from '../../lib/useMedia'
import { monthLabel, shortDate, wasEdited } from '../loner-labels'
import { m } from '../Loner.messages'
import { kr } from './shared'
import type { SaveHalf } from './useHalfEditor'
import { otherOf, type Who } from './useWho'

export interface HalfTarget {
  /** New each time it opens, so that the fields start over. */
  key: number
  mode: 'new' | 'draft' | 'complete'
  month: string
  slot: Slot
  items: IncomeItem[]
  note: string
  /** The draft's exact updated_at from the server, never reformatted. */
  draftUpdatedAt: string | null
  rowId: string | null
  /** What the other one has in a finished month. */
  otherTotal: number | null
  /** Said at the top. */
  notice: string | null
}

interface Item { id: string; label: string; amount: number; written: string | null }

/** One person's income for one month. */
export default function EditPanel({ target, views, months, who, onSave, onClose, onReload, toasts }: {
  target: HalfTarget | null
  views: readonly MonthView[]
  months: readonly string[]
  who: Who
  onSave: SaveHalf
  onClose: () => void
  onReload: (month: string, slot: Slot) => void
  toasts: ReactNode
}) {
  // What it showed stays while it slides away.
  const [last, setLast] = useState(target)
  if (target && target !== last) setLast(target)
  const shown = target ?? last
  return (
    <DialogShell variant="panel" open={target !== null} onClose={onClose} contentKey={shown ? String(shown.key) : undefined}>
      {shown && <HalfForm key={shown.key} target={shown} views={views} months={months} who={who} onSave={onSave} onReload={onReload} />}
      {target && toasts}
    </DialogShell>
  )
}

function HalfForm({ target, views, months, who, onSave, onReload }: {
  target: HalfTarget
  views: readonly MonthView[]
  months: readonly string[]
  who: Who
  onSave: SaveHalf
  onReload: (month: string, slot: Slot) => void
}) {
  const messages = useMessages(m)
  const t = messages.editor
  const { lang } = useLang()
  const sheet = useMedia(SHEET_QUERY)
  const { mode, slot } = target
  const other = otherOf(slot)
  const next = useRef(0)
  const item = (label: string, amount: number): Item => ({ id: 'item' + next.current++, label, amount, written: null })
  const [items, setItems] = useState<Item[]>(() => (target.items.length ? target.items : [{ label: t.defaultIncomeLabel, amount: 0 }]).map((one) => item(one.label, one.amount)))
  const [note, setNote] = useState(target.note)
  const [noteOpen, setNoteOpen] = useState(!!target.note)
  const [month, setMonth] = useState(target.month)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<'conflict' | 'forbidden' | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const badId = useId()
  const noteField = useRef<HTMLInputElement>(null)

  // Not on a phone: the keyboard would cover the panel that just opened.
  useEffect(() => {
    if (sheet) return
    const timer = setTimeout(() => {
      const first = form.current?.querySelector<HTMLInputElement>('.lo-amount input')
      first?.focus()
      first?.select()
    }, 30)
    return () => clearTimeout(timer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const change = (id: string, patch: Partial<Item>) => setItems((now) => now.map((one) => (one.id === id ? { ...one, ...patch } : one)))
  const isBad = (one: Item) => one.written !== null && readAmount(one.written) === null
  const bad = items.some(isBad)
  const total = items.reduce((sum, one) => sum + one.amount, 0)
  const halfOf = (of: string, whose: Slot) => views.find((view) => view.month === of)?.halves[whose]
  // Where it came from, or how far the finished month has come.
  const view = views.find((one) => one.month === month), row = view?.duplicates.find((one) => one.id === target.rowId)
  const history = mode === 'draft' && view?.halves[slot]
    ? [view.halves[slot].source === 'email' ? messages.source.email : messages.source.app, shortDate(view.halves[slot].draftUpdatedAt, lang)]
    : mode === 'complete' && row ? [messages.month.doneAt(shortDate(row.created_at, lang) || '–'), wasEdited(row) && messages.month.edited(shortDate(row.updated_at, lang))] : []
  const otherTotal = target.otherTotal ?? halfOf(month, other)?.total ?? null

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (bad) { form.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus(); return }
    setSaving(true)
    setProblem(null)
    const clean = items.map(({ label, amount }) => ({ label: label.trim(), amount })).filter((one) => one.label || one.amount)
    // On success the panel closes, or opens again on what the month has become.
    const result = await onSave(target, month, clean, note.trim())
    setSaving(false)
    if (result) setProblem(result)
  }

  const sums = otherTotal !== null && ((): { amount: number; from: Slot; to: Slot; share: number } => {
    const { transfer, equalShare } = computeBudget({ incomes: [
      { id: 'a', label: '', amount: slot === 'a' ? total : otherTotal, owner: 'a' },
      { id: 'b', label: '', amount: slot === 'b' ? total : otherTotal, owner: 'b' },
    ] })
    const from = transfer.from === 'b' ? 'b' : 'a'
    return { amount: transfer.amount, from, to: otherOf(from), share: equalShare }
  })()

  return (
    <form ref={form} onSubmit={save} noValidate>
      <PanelHeader title={mode === 'new' ? who.submitLabel(slot) : who.editLabel(slot)} />
      <PanelBody>
        {target.notice && <p className="view-note lo-notice" role="status">{target.notice}</p>}
        <div className="form-grid">
          {mode === 'new' ? (
            <FormField label={t.month}>
              <select className="select" value={month} onChange={(event) => setMonth(event.target.value)}>
                {(months.includes(target.month) ? months : [target.month, ...months]).map((one) => {
                  const taken = !!halfOf(one, slot)
                  return <option key={one} value={one} disabled={taken && one !== month}>{taken ? t.taken(monthLabel(one, lang)) : monthLabel(one, lang)}</option>
                })}
              </select>
            </FormField>
          ) : (
            <div>
              <p className="lo-panel-month">{monthLabel(month, lang)}</p>
              {history.length > 0 && <p className="panel-note">{history.filter(Boolean).join(' · ')}</p>}
            </div>
          )}
          <div className="lo-items">
            {mode === 'new' && <p className="panel-note">{who.mine === slot ? t.incomeHint : t.incomeHintFor(who.name(slot))}</p>}
            <AnimatedRows rows={items} className="lo-item-list">
              {(one) => (
                <div className="lo-item">
                  <input type="text" className="lo-item-name" autoComplete="off" value={one.label} placeholder={t.labelPlaceholder} aria-label={t.labelAria} onChange={(event) => change(one.id, { label: event.target.value })} />
                  <span className={'lo-amount' + (isBad(one) ? ' is-bad' : '')}>
                    <input type="text" inputMode="decimal" autoComplete="off" placeholder="0" value={one.written ?? amountText(one.amount)} aria-label={t.amountAria} aria-invalid={isBad(one) || undefined} aria-describedby={isBad(one) ? badId : undefined}
                      onChange={(event) => { const amount = readAmount(event.target.value); change(one.id, { written: event.target.value, ...(amount !== null && { amount }) }) }}
                      onBlur={() => { if (!isBad(one)) change(one.id, { written: null }) }} />
                    <span aria-hidden="true">kr</span>
                  </span>
                  <button type="button" className="icon-button" aria-label={t.removeAria(one.label)} title={t.removeAria(one.label)} onClick={() => setItems((now) => now.filter((x) => x.id !== one.id))}><Icon icon={X} size={18} /></button>
                </div>
              )}
            </AnimatedRows>
            <p className="form-hint is-warn" id={badId} role="status">{bad ? t.bad : ''}</p>
            <div className="lo-items-foot">
              <button type="button" className="btn-quiet" onClick={() => {
                setItems((now) => [...now, item('', 0)])
                setTimeout(() => [...form.current?.querySelectorAll<HTMLInputElement>('.lo-item-name') ?? []].at(-1)?.focus(), 30)
              }}><Icon icon={Plus} size={16} />{t.add}</button>
              {!noteOpen && (
                <button type="button" className="btn-quiet" onClick={() => { setNoteOpen(true); setTimeout(() => noteField.current?.focus(), 30) }}><Icon icon={Plus} size={16} />{t.addNote}</button>
              )}
              {items.length > 1 && <p>{t.total} <b className="lo-total">{kr(total)}</b></p>}
            </div>
          </div>
          {noteOpen && <FormField label={t.note}><input ref={noteField} type="text" autoComplete="off" value={note} placeholder={t.notePlaceholder} onChange={(event) => setNote(event.target.value)} /></FormField>}
        </div>
        <p className="lo-preview">
          {!sums ? t.previewWaits(who.name(other)) : sums.amount < 0.5 ? t.previewEven(kr(sums.share)) : t.preview(messages.transfer.pays(who.name(sums.from), who.name(sums.to), kr(sums.amount)), kr(sums.share))}
        </p>
        {problem && (
          <div className="lo-problem" role="alert">
            <p>{messages.msg[problem]}</p>
            {problem === 'conflict' && mode !== 'complete' && <button type="button" className="btn-quiet" onClick={() => onReload(month, slot)}>{t.reload}</button>}
          </div>
        )}
      </PanelBody>
      <PanelFooter><button type="submit" className="btn btn-primary" disabled={saving} aria-busy={saving}>{mode === 'new' ? t.send : t.save}</button></PanelFooter>
    </form>
  )
}
