import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import { SHEET_QUERY } from '../../components/sheetQuery'
import { amountText, readAmount } from '../../lib/hushallsbudget-edit'
import type { Scenario } from '../../lib/storage'
import { useMedia } from '../../lib/useMedia'
import { m } from '../Bostadskalkyl.messages'

export type HomeTarget =
  | { key: number; mode: 'new' }
  | { key: number; mode: 'save' }
  | { key: number; mode: 'rename'; scenario: Scenario }

/** A home's name, and for a new one its price and where the rest comes from. */
export default function HomePanel({ target, scenarios, from, onAdd, onSave, onRename, onClose, toasts }: {
  target: HomeTarget | null
  scenarios: readonly Scenario[]
  /** The home whose figures are suggested. */
  from: string
  onAdd: (name: string, price: number, from: string) => void
  onSave: (name: string) => void
  onRename: (id: string, name: string) => void
  onClose: () => void
  toasts?: ReactNode
}) {
  // What it showed stays while it slides away.
  const [last, setLast] = useState(target)
  if (target && target !== last) setLast(target)
  const shown = target ?? last
  return (
    <DialogShell variant="panel" open={target !== null} onClose={onClose} contentKey={shown ? String(shown.key) : undefined}>
      {shown && <Form key={shown.key} target={shown} scenarios={scenarios} from={from} onAdd={onAdd} onSave={onSave} onRename={onRename} />}
      {toasts}
    </DialogShell>
  )
}

function Form({ target, scenarios, from, onAdd, onSave, onRename }: Pick<Parameters<typeof HomePanel>[0], 'scenarios' | 'from' | 'onAdd' | 'onSave' | 'onRename'> & { target: HomeTarget }) {
  const messages = useMessages(m)
  const t = messages.homePanel
  const sheet = useMedia(SHEET_QUERY)
  const [name, setName] = useState(target.mode === 'rename' ? target.scenario.name : '')
  const [price, setPrice] = useState('')
  const [base, setBase] = useState(from)
  const [bad, setBad] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const priceId = useId()
  // Not on a phone: the keyboard would cover the panel that just opened.
  useEffect(() => {
    if (sheet) return
    const timer = setTimeout(() => {
      const field = form.current?.querySelector('input'), at = document.activeElement
      // Somebody quick is already writing, here or in the price: selecting the name now
      // would let the next letter replace the first ones.
      if (field && field.value === name && (at === field || !at?.matches('input, select'))) field.select()
    }, 30)
    return () => clearTimeout(timer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const isNew = target.mode === 'new'
  const priceOf = () => { const amount = readAmount(price); return amount !== null && Number.isFinite(amount) && amount > 0 ? amount : null }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (target.mode === 'rename') return onRename(target.scenario.id, name.trim())
    if (target.mode === 'save') return onSave(name.trim())
    const amount = priceOf()
    if (amount !== null) return onAdd(name.trim(), amount, base)
    setBad(true)
    form.current?.querySelector<HTMLInputElement>('.bo-amount input')?.focus()
  }
  return (
    <form ref={form} onSubmit={submit} noValidate>
      <PanelHeader title={{ new: t.newTitle, save: t.saveTitle, rename: t.renameTitle }[target.mode]} />
      <PanelBody>
        <div className="form-grid">
          <FormField label={t.name}><input type="text" autoComplete="off" value={name} placeholder={t.placeholder} onChange={(event) => setName(event.target.value)} /></FormField>
          {isNew && (<>
            <div className="form-field bo-field">
              <label htmlFor={priceId}>{t.price}</label>
              <div className="bo-amount">
                <input id={priceId} type="text" inputMode="decimal" autoComplete="off" value={price} aria-invalid={bad || undefined} aria-describedby={bad ? priceId + '-bad' : undefined}
                  onChange={(event) => { setPrice(event.target.value); setBad(false) }} onBlur={() => { const amount = priceOf(); if (amount !== null) setPrice(amountText(amount)) }} />
                <span aria-hidden="true">kr</span>
              </div>
              {bad && <small id={priceId + '-bad'} className="is-warn" role="alert">{t.badPrice}</small>}
            </div>
            {scenarios.length > 0 && (
              <FormField label={t.from}>
                <select className="select" value={base} onChange={(event) => setBase(event.target.value)}>
                  {scenarios.map((scenario) => <option key={scenario.id} value={scenario.id}>{t.fromHome(scenario.name.trim() || messages.untitled)}</option>)}
                  <option value="">{t.fromStandard}</option>
                </select>
              </FormField>
            )}
            <p className="form-hint">{t.fromHint}</p>
          </>)}
        </div>
      </PanelBody>
      <PanelFooter><button type="submit" className="btn btn-primary">{isNew ? t.add : t.save}</button></PanelFooter>
    </form>
  )
}
