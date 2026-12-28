import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import AmountCell from '../../components/AmountCell'
import AnimatedRows from '../../components/AnimatedRows'
import DialogShell from '../../components/DialogShell'
import Icon from '../../components/Icon'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import Segmented from '../../components/Segmented'
import { driftLabelFor } from '../../lib/i18n/driftLabels'
import type { LineItem } from '../../lib/storage'
import { useStore } from '../../store/useStore'
import { m } from '../Bostadskalkyl.messages'
import { M } from './shared'

// Shown the first time (all 0, so that opening never replaces a running cost that
// is set). These exact labels are saved, so never change them: the language shown
// comes from driftLabelFor.
const DEFAULT_DRIFT: LineItem[] = [
  { id: 'drift_0', label: 'Electricity', amount: 0 },
  { id: 'drift_1', label: 'Vatten / avlopp', amount: 0 },
  { id: 'drift_2', label: 'Renhållning', amount: 0 },
  { id: 'drift_3', label: 'Home insurance', amount: 0 },
  { id: 'drift_4', label: 'Internet', amount: 0 },
]

const sum = (items: readonly LineItem[]) => items.reduce((total, item) => total + (item.amount || 0), 0)
interface Texts { placeholder: string; itemName: (n: number) => string; itemAmount: (n: number) => string; remove: (label: string) => string; fallback: string; add: string; total: string }

function Items({ items, labelOf = (item) => item.label, unit = 'kr', factor = 1, t, onLabel, onAmount, onRemove, onAdd }: {
  items: readonly LineItem[]
  labelOf?: (item: LineItem) => string
  unit?: string
  /** What the amounts are shown as: 12 for a year. */
  factor?: number
  t: Texts
  onLabel: (id: string, label: string) => void
  onAmount: (id: string, amount: number) => void
  onRemove: (id: string) => void
  onAdd: () => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const count = useRef(items.length)
  useEffect(() => {
    // The new row is written in at once.
    if (items.length > count.current) [...(list.current?.querySelectorAll<HTMLInputElement>('.bo-item-name') ?? [])].at(-1)?.focus()
    count.current = items.length
  }, [items.length])
  return (
    <div ref={list}>
      <AnimatedRows rows={items} className="bo-items">
        {(item, n) => (
          <div className="bo-item">
            <input type="text" className="bo-item-name" autoComplete="off" value={labelOf(item)} placeholder={t.placeholder} aria-label={t.itemName(n + 1)} onChange={(event) => onLabel(item.id, event.target.value)} />
            <AmountCell key={factor} label={t.itemAmount(n + 1)} unit={unit} value={Math.round(item.amount * factor * 100) / 100} onChange={(amount) => onAmount(item.id, amount / factor)} />
            <button type="button" className="icon-button" aria-label={t.remove(labelOf(item) || t.fallback)} onClick={() => onRemove(item.id)}><Icon icon={X} size={18} /></button>
          </div>
        )}
      </AnimatedRows>
      <div className="bo-items-foot">
        <button type="button" className="link-btn" onClick={onAdd}><Icon icon={Plus} size={16} />{t.add}</button>
        <p>{t.total} <b>{M(sum(items))}</b></p>
      </div>
    </div>
  )
}

/** What the running costs are made of. The sum becomes the home's. */
export function RunningPanel({ open, onClose, toasts }: { open: boolean; onClose: () => void; toasts?: ReactNode }) {
  const messages = useMessages(m)
  const t = messages.drift
  const { lang } = useLang()
  const stored = useStore((s) => s.driftItems)
  const yearly = useStore((s) => s.driftYearly)
  const setDriftItems = useStore((s) => s.setDriftItems)
  const applyDriftItems = useStore((s) => s.applyDriftItems)
  const setDriftYearly = useStore((s) => s.setDriftYearly)
  // A name somebody writes is shown as it is, also when it is the same as one of ours.
  const [typed, setTyped] = useState<ReadonlySet<string>>(() => new Set())
  const items = stored.length ? stored : DEFAULT_DRIFT
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose}>
      <PanelHeader title={t.title} />
      <PanelBody>
        <p className="panel-note">{t.note}</p>
        <Segmented small ariaLabel={t.show} value={yearly ? 'year' : 'month'} onChange={(value) => setDriftYearly(value === 'year')} options={[{ v: 'month', label: t.monthly }, { v: 'year', label: t.yearly }]} />
        {/* Names and new rows are only saved. Amounts, and rows taken away, also change the home. */}
        <Items items={items} t={t} factor={yearly ? 12 : 1} unit={yearly ? messages.figures.perYear : messages.figures.perMonth}
          labelOf={(item) => (typed.has(item.id) ? item.label : driftLabelFor(item.label, lang))}
          onLabel={(id, label) => { if (!typed.has(id)) setTyped(new Set(typed).add(id)); setDriftItems(items.map((item) => (item.id === id ? { ...item, label } : item))) }}
          onAmount={(id, amount) => applyDriftItems(items.map((item) => (item.id === id ? { ...item, amount } : item)))}
          onRemove={(id) => applyDriftItems(items.filter((item) => item.id !== id))}
          onAdd={() => setDriftItems([...items, { id: `drift_${Date.now()}`, label: '', amount: 0 }])} />
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{messages.figures.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}

/** Money the household can add when it buys. The same for every home. */
export function SavingsPanel({ open, onClose, toasts }: { open: boolean; onClose: () => void; toasts?: ReactNode }) {
  const messages = useMessages(m)
  const t = messages.savings
  const items = useStore((s) => s.savingsItems)
  const setItems = useStore((s) => s.setSavingsItems)
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose}>
      <PanelHeader title={t.title} />
      <PanelBody>
        <p className="panel-note">{t.note}</p>
        <Items items={items} t={t}
          onLabel={(id, label) => setItems(items.map((item) => (item.id === id ? { ...item, label } : item)))}
          onAmount={(id, amount) => setItems(items.map((item) => (item.id === id ? { ...item, amount } : item)))}
          onRemove={(id) => setItems(items.filter((item) => item.id !== id))}
          onAdd={() => setItems([...items, { id: `savings_${Date.now()}`, label: '', amount: 0 }])} />
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{messages.figures.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}
