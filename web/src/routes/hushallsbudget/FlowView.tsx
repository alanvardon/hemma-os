import { useMemo } from 'react'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { PersonLabel } from '../../components/PersonBadge'
import { budgetStreams, shareOf, STREAM, type Stream } from '../../lib/budget-flow'
import type { BudgetResult, BudgetState, PersonResult } from '../../lib/hushallsbudget'
import { defaultLabel } from '../hushallsbudgetDefaults'
import { bm } from './messages'
import River, { type NamedStream } from './River'
import { colorOf, kr, M, Pct } from './shared'

type Slot = 'a' | 'b'

/** What is left, and where the rest goes. */
export default function FlowView({ state, result, nameOf, selfSlot, example, figure, chosen, explain, onOpen, onShow, onAddIncome, onGuide }: {
  state: BudgetState
  result: BudgetResult
  nameOf: (slot: Slot) => string
  selfSlot: Slot | null
  /** Made-up figures, until something is changed. */
  example: boolean
  /** The big figure, for the top bar to follow. */
  figure: (element: HTMLElement | null) => void
  chosen: string | null
  explain: boolean
  onOpen: (stream: string) => void
  onShow: (view: 'income' | 'costs' | 'savings') => void
  onAddIncome: () => void
  onGuide: () => void
}) {
  const t = useMessages(bm)
  const f = t.flow
  const { lang } = useLang()
  const { ins, outs } = useMemo(() => {
    const names: Record<string, string> = {
      [STREAM.a]: nameOf('a'), [STREAM.b]: nameOf('b'), [STREAM.joint]: f.joint, [STREAM.missing]: f.missing,
      [STREAM.own]: f.own, [STREAM.savings]: f.savings, [STREAM.left]: f.leftOver, _bolan: f.mortgage, _other: f.other,
      ...Object.fromEntries(state.categories.map((one) => [one.id, defaultLabel(one.name, lang) || t.costs.noName])),
    }
    const named = (streams: Stream[]) => streams.map((one): NamedStream => ({ ...one, name: names[one.id] ?? '', color: colorOf(one.id, state.categories) }))
    const streams = budgetStreams(result)
    return { ins: named(streams.ins), outs: named(streams.outs) }
  }, [state.categories, result, nameOf, f, t, lang])
  const short = result.surplus < 0
  const { from, to, amount } = result.transfer
  const evens = amount >= 0.5 && from !== 'joint' && to !== 'joint'

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.flow}</Lead>}
      {example && <section><p className="view-note">{t.example}</p></section>}
      <section>
        <h2 className="view-soft">{short ? f.short : f.left}</h2>
        <p className={'big bu-figure' + (short ? ' is-short' : '')} ref={figure}>{M(Math.abs(result.surplus))}<FigureChange value={result.surplus} format={kr} /></p>
        {short && <p className="bu-short">{f.shortText}</p>}
        {explain && (
          <Why text={f.whyText} rows={[
            { label: f.income, value: kr(result.totalIncome) },
            { label: f.shared, value: kr(-result.costsJoint) },
            { label: f.ownCosts, value: kr(-(result.costsA + result.costsB)) },
            { label: f.savings, value: kr(-result.totalSavings) },
            { label: short ? f.missing : f.leftOver, value: kr(Math.abs(result.surplus)), total: true },
          ]} />
        )}
      </section>
      <section>
        {ins.length || outs.length ? (<>
          <River ins={ins} outs={outs} chosen={chosen} format={kr} share={shareOf(result.totalIncome)} label={f.aria} openLabel={f.open} onOpen={onOpen} />
          <p className="view-soft view-small bu-hint">{f.hint}</p>
        </>) : (
          <div className="view-empty"><p>{f.nothing}</p><button type="button" className="btn-go" onClick={onAddIncome}>{f.addIncome}</button></div>
        )}
      </section>
      <section>
        <div className="figs">
          <button type="button" className="fig" onClick={() => onShow('savings')}><small>{f.rate}</small><b>{Pct(result.savingsRate)}</b></button>
          <button type="button" className="fig" onClick={() => onShow('costs')}><small>{f.sharedCosts}</small><b>{M(result.costsJoint)}</b></button>
          <button type="button" className="fig" onClick={() => onShow('income')}><small>{evens ? f.evens(nameOf(from), nameOf(to)) : f.even}</small><b>{M(amount)}</b></button>
        </div>
      </section>
      <section>
        <div className="view-head"><div><h2>{t.each.title}</h2>{explain && <p className="view-soft">{t.each.text}</p>}</div></div>
        <EachOfYou result={result} nameOf={nameOf} selfSlot={selfSlot} />
      </section>
    </>
  )
}

/** How each one's half is used up. */
export function EachOfYou({ result, nameOf, selfSlot }: { result: BudgetResult; nameOf: (slot: Slot) => string; selfSlot: Slot | null }) {
  const t = useMessages(bm).each
  const people = [['a', result.personA], ['b', result.personB]] as const
  const row = (label: string, value: (person: PersonResult) => number, total = false) => (
    <tr className={total ? 'is-total' : undefined}>
      <th scope="row">{label}</th>
      {people.map(([slot, person]) => { const amount = value(person); return <td key={slot} className={total && amount < 0 ? 'is-short' : undefined}>{M(amount)}</td> })}
    </tr>
  )
  return (
    <table className="bu-each">
      <thead><tr><td />{people.map(([slot]) => <th key={slot} scope="col" className={selfSlot === slot ? 'is-self' : undefined}><PersonLabel name={nameOf(slot)} self={selfSlot === slot} other={selfSlot !== null && selfSlot !== slot} /></th>)}</tr></thead>
      <tbody>
        {row(t.half, () => result.equalShare)}
        {row(t.shared, (person) => -person.jointCostShare)}
        {row(t.own, (person) => -person.ownCosts)}
        {row(t.savings, (person) => -(person.jointSavingsShare + person.ownSavings))}
        {row(t.left, (person) => person.leftover, true)}
      </tbody>
    </table>
  )
}
