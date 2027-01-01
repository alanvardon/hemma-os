import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import Segmented from '../../components/Segmented'
import { STREAM } from '../../lib/budget-flow'
import type { BudgetResult, BudgetState, Row } from '../../lib/hushallsbudget'
import { readAmount, type BudgetList, type Place } from '../../lib/hushallsbudget-edit'
import { EachOfYou } from './FlowView'
import LineList from './LineList'
import { bm } from './messages'
import MortgageLines from './MortgageLines'
import { kr, M } from './shared'
import type { Lines } from './useLines'

type Slot = 'a' | 'b'

/** What is in a stream, beside the streams: they move as it is changed. */
export function StreamPanel({ stream, state, result, lines, nameOf, selfSlot, onStopMortgage, onClose, toasts }: {
  stream: string | null
  state: BudgetState
  result: BudgetResult
  lines: Lines
  nameOf: (slot: Slot) => string
  selfSlot: Slot | null
  onStopMortgage: () => void
  onClose: () => void
  toasts?: ReactNode
}) {
  const t = useMessages(bm)
  // What it showed stays while it slides away.
  const [last, setLast] = useState(stream)
  if (stream && stream !== last) setLast(stream)
  const shown = stream ?? last
  const content = ((): { title: string; amount: number; body: ReactNode } => {
    const half = (amount: number) => <p className="view-soft bu-half">{t.panel.halfEach(kr(amount / 2))}</p>
    for (const slot of ['a', 'b'] as const) {
      const person = slot === 'a' ? result.personA : result.personB, name = nameOf(slot)
      switch (shown) {
        case STREAM.income(slot): return { title: t.panel.brings(name), amount: person.ownIncome,
          body: <LineList lines={lines} list="incomes" place={{ owner: slot }} addLabel={t.line.addIncome} rows={state.incomes.filter((row) => (row.owner === 'b') === (slot === 'b'))} /> }
        case STREAM.own(slot): return { title: t.flow.of(name, t.flow.own), amount: person.ownCosts,
          body: <LineList lines={lines} list="costs" place={{ owner: slot }} rows={state.costs.filter((row) => row.owner === slot)} /> }
        case STREAM.savings(slot): return { title: t.flow.of(name, t.flow.savings), amount: person.ownSavings,
          body: <LineList lines={lines} list="savings" place={{ owner: slot }} rows={state.savings.filter((row) => row.owner === slot)} /> }
        case STREAM.left(slot): case STREAM.missing(slot): {
          const short = person.leftover < 0
          return { title: t.flow.of(name, short ? t.flow.missing : t.flow.leftOver), amount: Math.abs(person.leftover),
            body: <><p className="panel-note">{short ? t.panel.missing : t.panel.left}</p><EachOfYou result={result} nameOf={nameOf} selfSlot={selfSlot} /></> }
        }
      }
    }
    switch (shown) {
      case STREAM.move: {
        const { from, to, amount } = result.transfer
        return { title: t.flow.evens(nameOf(from as Slot), nameOf(to as Slot)), amount,
          body: <p className="panel-note">{amount >= 0.005 ? t.income.evenOut(kr(result.equalShare), nameOf(from as Slot), kr(amount), nameOf(to as Slot)) : t.income.even(kr(result.equalShare))}</p> }
      }
      case '_bolan': {
        const rows = state.costs.filter((row) => row.source === 'bolanekoll')
        const amount = result.jointCategories.find((one) => one.id === '_bolan')?.amount ?? 0
        return { title: t.flow.mortgage, amount, body: <>{half(amount)}<MortgageLines rows={rows} onStop={onStopMortgage} /></> }
      }
      default: {
        const id = shown ?? ''
        const known = state.categories.some((one) => one.id === id)
        const amount = result.jointCategories.find((one) => one.id === id)?.amount ?? 0
        const rows: Row[] = state.costs.filter((row) => row.owner === 'joint' && !row.source && row.category === id)
        return { title: known ? lines.categoryName(id) : t.flow.other, amount,
          body: known && <>{half(amount)}<LineList lines={lines} list="costs" place={{ owner: 'joint', category: id }} rows={rows} /></> }
      }
    }
  })()
  return (
    <DialogShell variant="panel" modal={false} open={stream !== null} onClose={onClose} contentKey={shown ?? undefined} className="bu-dialog">
      <PanelHeader title={content.title} />
      <PanelBody>
        <p className="big bu-panel-sum">{M(content.amount)}</p>
        {content.body}
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{t.panel.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}

/** A new line, with everything about it asked at once. */
export function AddPanel({ list, lines, onAdd, onClose }: {
  list: BudgetList | null
  lines: Lines
  onAdd: (list: BudgetList, place: Place, label: string, amount: number) => void
  onClose: () => void
}) {
  const t = useMessages(bm).add
  const [last, setLast] = useState<BudgetList>(list ?? 'costs')
  if (list && list !== last) setLast(list)
  const places = lines.places(last)
  const [form, setForm] = useState({ label: '', amount: '', place: 0, tried: false })
  useEffect(() => { if (list) setForm({ label: '', amount: '', place: 0, tried: false }) }, [list])
  const amount = readAmount(form.amount)
  const bad = !amount
  function submit(event: FormEvent) {
    event.preventDefault()
    if (bad) { setForm((now) => ({ ...now, tried: true })); return }
    onAdd(last, places[form.place] ?? places[0], form.label.trim(), amount)
  }
  return (
    <DialogShell variant="panel" open={list !== null} onClose={onClose} className="bu-dialog">
      <form onSubmit={submit} noValidate>
        <PanelHeader title={last === 'costs' ? t.cost : last === 'savings' ? t.saving : t.income} />
        <PanelBody>
          <div className="form-grid">
            <FormField label={t.what}><input type="text" autoComplete="off" value={form.label} onChange={(event) => setForm((now) => ({ ...now, label: event.target.value }))} /></FormField>
            <FormField label={t.amount}><input type="text" inputMode="decimal" autoComplete="off" placeholder="0" aria-invalid={(form.tried && bad) || undefined} aria-describedby="bu-add-bad" value={form.amount} onChange={(event) => setForm((now) => ({ ...now, amount: event.target.value }))} /></FormField>
            <p className="form-hint is-warn" id="bu-add-bad" role="status">{form.tried && bad ? t.bad : ''}</p>
            {last === 'costs' ? (
              <FormField label={t.where}>
                <select className="select" value={form.place} onChange={(event) => setForm((now) => ({ ...now, place: Number(event.target.value) }))}>
                  {places.map((place, i) => <option key={i} value={i}>{lines.placeName(place)}</option>)}
                </select>
              </FormField>
            ) : (
              <div className="form-field"><span>{t.who}</span>
                <Segmented ariaLabel={t.who} value={String(form.place)} onChange={(place) => setForm((now) => ({ ...now, place: Number(place) }))} options={places.map((place, i) => ({ v: String(i), label: lines.personName(place.owner) }))} />
              </div>
            )}
          </div>
        </PanelBody>
        <PanelFooter><button type="submit" className="btn btn-primary">{t.save}</button></PanelFooter>
      </form>
    </DialogShell>
  )
}

/** The two names, for a household that hasn't said who its people are. */
export function PeoplePanel({ open, people, onSave, onClose }: { open: boolean; people: readonly string[]; onSave: (people: [string, string]) => void; onClose: () => void }) {
  const t = useMessages(bm).people
  const [names, setNames] = useState<[string, string]>(['', ''])
  useEffect(() => { if (open) setNames([people[0] ?? '', people[1] ?? '']) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <DialogShell variant="panel" open={open} onClose={onClose} className="bu-dialog">
      <form onSubmit={(event) => { event.preventDefault(); onSave([names[0].trim() || 'Person A', names[1].trim() || 'Person B']) }}>
        <PanelHeader title={t.title} />
        <PanelBody>
          <div className="form-grid">
            {([0, 1] as const).map((i) => (
              <FormField key={i} label={i ? t.b : t.a}>
                <input type="text" maxLength={20} autoComplete="off" value={names[i]} onChange={(event) => setNames((now) => (i ? [now[0], event.target.value] : [event.target.value, now[1]]))} />
              </FormField>
            ))}
          </div>
        </PanelBody>
        <PanelFooter><button type="submit" className="btn btn-primary">{t.save}</button></PanelFooter>
      </form>
    </DialogShell>
  )
}
