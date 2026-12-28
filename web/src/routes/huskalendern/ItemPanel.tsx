import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import Segmented from '../../components/Segmented'
import { SHEET_QUERY } from '../../components/sheetQuery'
import { amountText, readAmount } from '../../lib/hushallsbudget-edit'
import type { HouseItem } from '../../lib/huskalendern'
import { useMedia } from '../../lib/useMedia'
import { m } from './messages'
import { iconOf, kindOf } from './shared'
import type { Kind } from './types'

export type ItemDraft = Omit<HouseItem, 'id' | 'created_at' | 'auto'>

export interface PanelTarget {
  /** New each time it opens, so that the fields start over. */
  key: number
  kind: Kind
  /** Nothing when it is new. */
  item: HouseItem | null
  /** The date to start with, when it isn't the item's. */
  date: string
  /** What was picked before the panel opened. */
  idea?: { title: string; category?: string; years?: number }
  /** A contract gets a new last day. */
  renew?: boolean
}

const EVERY = [1, 2, 3, 4, 5, 10, 15, 20, 30]
const REMIND = [7, 14, 30, 60, 90, 180]
const withOwn = (list: number[], own: number) => (own > 0 && !list.includes(own) ? [...list, own].sort((a, b) => a - b) : list)
/** The categories to choose from. A contract has none. */
const CATEGORIES: Record<Kind, readonly string[]> = { job: ['underhåll', 'besiktning'], done: ['underhåll', 'besiktning', 'övrigt'], contract: [] }

/** Something to do, a contract or something done: new, or to change. */
export default function ItemPanel({ target, today, onSave, onRemove, onClose, toasts }: {
  target: PanelTarget | null
  today: string
  /** Whether it was saved. The panel stays open when it wasn't. */
  onSave: (draft: ItemDraft, item: HouseItem | null) => Promise<boolean>
  onRemove: (item: HouseItem) => void
  onClose: () => void
  toasts: ReactNode
}) {
  // What it showed stays while it slides away.
  const [last, setLast] = useState(target)
  if (target && target !== last) setLast(target)
  const shown = target ?? last
  return (
    <DialogShell variant="panel" open={target !== null} onClose={onClose} contentKey={shown ? String(shown.key) : undefined}>
      {shown && <ItemForm key={shown.key} target={shown} today={today} onSave={onSave} onRemove={onRemove} />}
      {target && toasts}
    </DialogShell>
  )
}

function ItemForm({ target, today, onSave, onRemove }: {
  target: PanelTarget
  today: string
  onSave: (draft: ItemDraft, item: HouseItem | null) => Promise<boolean>
  onRemove: (item: HouseItem) => void
}) {
  const messages = useMessages(m)
  const t = messages.form
  const { item, idea } = target
  const sheet = useMedia(SHEET_QUERY)
  const [kind, setKind] = useState(target.kind)
  const [title, setTitle] = useState(item?.title ?? idea?.title ?? '')
  const [category, setCategory] = useState(item?.category ?? idea?.category ?? (target.kind === 'contract' ? 'avtal' : 'underhåll'))
  const [date, setDate] = useState(target.date)
  const [years, setYears] = useState(item?.interval_years ?? idea?.years ?? 0)
  const [remind, setRemind] = useState(item?.remind_days ?? 60)
  const [cost, setCost] = useState(item?.cost === 0 ? '0' : amountText(item?.cost ?? 0))
  const [vendor, setVendor] = useState(item?.vendor ?? '')
  const [notes, setNotes] = useState(item?.notes ?? '')
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const ids = { title: useId(), date: useId(), cost: useId() }

  // Not on a phone: the keyboard would cover the panel that just opened.
  useEffect(() => {
    if (sheet) return
    const timer = setTimeout(() => form.current?.querySelector<HTMLInputElement>(target.renew || idea ? 'input[type="date"]' : 'input[type="text"]')?.focus(), 30)
    return () => clearTimeout(timer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const changeKind = (next: Kind) => {
    setKind(next)
    if (next === 'contract') setCategory(item && kindOf(item) === 'contract' ? item.category : 'avtal')
    else if (!CATEGORIES[next].includes(category)) setCategory('underhåll')
  }
  // Empty is no cost, which is something else than 0.
  const amount = cost.trim() ? readAmount(cost) : null
  const wrong = {
    title: title.trim() ? '' : t.noTitle,
    // What was planned that way before can still be changed.
    date: !date ? t.noDate : kind === 'done' && date > today && date !== item?.date ? t.future : '',
    cost: cost.trim() && (amount === null || amount < 0) ? t.badCost : '',
  }
  const showing = { title: tried ? wrong.title : '', date: tried || date ? wrong.date : '', cost: wrong.cost }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    setTried(true)
    const first = (['title', 'date', 'cost'] as const).find((name) => wrong[name])
    if (first) { form.current?.querySelector<HTMLInputElement>(`[aria-describedby="${ids[first]}"]`)?.focus(); return }
    setSaving(true)
    const saved = await onSave({
      type: kind === 'done' ? 'log' : 'contract', title: title.trim(), category, date, cost: amount, vendor: vendor.trim() || null,
      interval_years: kind !== 'contract' && years > 0 ? years : null, remind_days: remind, notes: notes.trim() || null,
    }, item)
    if (!saved) setSaving(false)
  }

  const optional = (name: string) => <>{name} <small className="hk-optional">{t.optional}</small></>
  // Beside the label, not in it, where it would become part of the field's name.
  const problem = (name: keyof typeof ids) => <p className="form-hint is-warn" id={ids[name]} role="status">{showing[name]}</p>
  const categories = CATEGORIES[kind].length && !CATEGORIES[kind].includes(category) ? [...CATEGORIES[kind], category] : CATEGORIES[kind]
  const ideas = messages.ideas[kind]
  return (
    <form ref={form} onSubmit={save} noValidate>
      <PanelHeader title={target.renew ? t.renew : item ? t.edit : t.titles[kind]} />
      <PanelBody>
        <div className="form-grid">
          {!item && (
            <div className="hk-ideas" role="group" aria-label={t.ideas}>
              {ideas.map((one) => (
                <button key={one.title} type="button" className="btn-quiet" aria-pressed={title === one.title}
                  onClick={() => { setTitle(one.title); if (one.category) setCategory(one.category); setYears(one.years ?? 0) }}>
                  <Icon icon={iconOf({ category: one.category ?? 'avtal' })} size={15} />{one.title}
                </button>
              ))}
            </div>
          )}
          <div>
            <FormField label={t.what}>
              <input type="text" autoComplete="off" value={title} aria-invalid={!!showing.title || undefined} aria-describedby={ids.title} onChange={(event) => setTitle(event.target.value)} />
            </FormField>
            {problem('title')}
          </div>
          <div>
            <FormField label={kind === 'job' ? t.when : kind === 'contract' ? t.lastDay : t.doneOn}>
              <input type="date" value={date} aria-invalid={!!showing.date || undefined} aria-describedby={ids.date} onChange={(event) => setDate(event.target.value)} />
            </FormField>
            {problem('date')}
          </div>
          {kind !== 'contract' && (
            <FormField label={t.again}>
              <select className="select" value={years} onChange={(event) => setYears(Number(event.target.value))}>
                <option value={0}>{t.never}</option>
                {withOwn(EVERY, years).map((one) => <option key={one} value={one}>{messages.details.every(one)}</option>)}
              </select>
            </FormField>
          )}
          {kind !== 'done' && (
            <FormField label={t.remind}>
              <select className="select" value={remind} onChange={(event) => setRemind(Number(event.target.value))}>
                {withOwn(REMIND, remind).map((one) => <option key={one} value={one}>{messages.details.remindDays(one)}</option>)}
              </select>
            </FormField>
          )}
          {categories.length > 0 && (
            <div className="form-field">
              <span>{t.kind}</span>
              <Segmented small value={category} ariaLabel={t.kind} onChange={setCategory} options={categories.map((one) => ({ v: one, label: messages.categories[one] ?? one }))} />
            </div>
          )}
          <div>
            <FormField label={optional(t.cost)}>
              <span className="hk-amount">
                <input type="text" inputMode="decimal" autoComplete="off" value={cost} aria-invalid={!!showing.cost || undefined} aria-describedby={ids.cost} onChange={(event) => setCost(event.target.value)} />
                <span aria-hidden="true">kr</span>
              </span>
            </FormField>
            {problem('cost')}
          </div>
          <FormField label={optional(kind === 'job' ? t.performer : kind === 'contract' ? t.vendor : t.performerDone)}>
            <input type="text" autoComplete="off" placeholder={t.vendorPlaceholder} value={vendor} onChange={(event) => setVendor(event.target.value)} />
          </FormField>
          <FormField label={optional(t.notes)}>
            <input type="text" autoComplete="off" value={notes} onChange={(event) => setNotes(event.target.value)} />
          </FormField>
          {item && !target.renew && (
            <FormField label={t.is}>
              <select className="select" value={kind} onChange={(event) => changeKind(event.target.value as Kind)}>
                {(['job', 'contract', 'done'] as const).map((one) => <option key={one} value={one}>{t.titles[one]}</option>)}
              </select>
            </FormField>
          )}
        </div>
      </PanelBody>
      <PanelFooter start={item && !target.renew && <button type="button" className="btn btn-ghost" onClick={() => onRemove(item)}>{t.remove}</button>}>
        <button type="submit" className="btn btn-primary" disabled={saving} aria-busy={saving}>{t.save}</button>
      </PanelFooter>
    </form>
  )
}
