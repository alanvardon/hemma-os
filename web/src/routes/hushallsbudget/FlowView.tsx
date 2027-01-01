import { useMemo, useState, type CSSProperties } from 'react'
import { Lead, Why } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { PersonLabel } from '../../components/PersonBadge'
import Segmented from '../../components/Segmented'
import { SHEET_QUERY } from '../../components/sheetQuery'
import { budgetStreams, shareOf, STREAM, type Stream, type StreamGroup, type Who } from '../../lib/budget-flow'
import type { BudgetResult, BudgetState, PersonResult } from '../../lib/hushallsbudget'
import { useMedia } from '../../lib/useMedia'
import { defaultLabel } from '../hushallsbudgetDefaults'
import { bm } from './messages'
import River, { type NamedGroup, type NamedStream } from './River'
import { kr, M, Pct, personColor, SHARED_COLOR } from './shared'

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
  // On a phone the streams start with one's own money: there is little room for everybody's.
  const phone = useMedia(SHEET_QUERY)
  const [picked, setPicked] = useState<Who | null>(null)
  const who = picked ?? (phone && selfSlot ? selfSlot : 'all')
  const { ins, groups } = useMemo(() => {
    const { from, to } = result.transfer
    const other = nameOf((who === from ? to : from) as Slot)
    const cost = (id: string) => (id === '_bolan' ? f.mortgage : id === '_other' ? f.other : defaultLabel(state.categories.find((one) => one.id === id)?.name ?? '', lang) || t.costs.noName)
    const streams = budgetStreams(result, who)
    const warn = { color: 'var(--warn)', look: 'missing' as const }
    const nameIn = ({ id, amount }: Stream): NamedStream => {
      for (const slot of ['a', 'b'] as const) {
        const name = nameOf(slot), color = personColor(slot, selfSlot)
        if (id === STREAM.income(slot)) return { id, amount, color, name: who === 'all' ? name : t.menu.income, fullName: who === 'all' ? name : f.of(name, t.menu.income) }
        if (id === STREAM.missing(slot)) return { id, amount, ...warn, name: who === 'all' ? f.of(name, f.missing) : f.missing, shortName: f.missing, fullName: f.of(name, f.missing) }
      }
      if (id === STREAM.move) return { id, amount, color: personColor(from as Slot, selfSlot), name: f.from(other) }
      return { id, amount, color: SHARED_COLOR, name: f.joint }
    }
    const nameGroup = ({ of, streams }: StreamGroup): NamedGroup => {
      if (of === 'move') return { id: of, color: SHARED_COLOR, streams: streams.map((one) => ({ ...one, color: personColor(to as Slot, selfSlot), name: f.to(other), noShare: true })) }
      if (of === 'joint') {
        return { id: of, color: SHARED_COLOR, name: who === 'all' ? f.sharedGroup : f.sharedHalf, shortName: who === 'all' ? undefined : f.sharedHalfShort, amount: streams.reduce((sum, one) => sum + one.amount, 0),
          streams: streams.map((one) => ({ ...one, color: SHARED_COLOR, name: one.id === STREAM.savings('joint') ? f.savings : cost(one.id) })) }
      }
      const person = nameOf(of), color = personColor(of, selfSlot)
      return { id: of, color, name: person, streams: streams.map((one) => {
        const name = one.id === STREAM.left(of) ? f.leftOver : one.id === STREAM.savings(of) ? f.savings : f.own
        return { ...one, color, name, fullName: f.of(person, name), look: one.id === STREAM.left(of) ? 'strong' : undefined }
      }) }
    }
    return { ins: streams.ins.map(nameIn), groups: streams.groups.map(nameGroup) }
  }, [state.categories, result, who, selfSlot, nameOf, f, t, lang])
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
        {ins.length || groups.length ? (<>
          <div className="view-head bu-river-head">
            <div><p className="view-soft">{who === 'all' ? f.goes : who === selfSlot ? f.goesYours : f.goesOf(nameOf(who))}</p></div>
            <Segmented<Who> value={who} onChange={setPicked} ariaLabel={f.whose} options={[{ v: 'all', label: f.both }, { v: 'a', label: nameOf('a') }, { v: 'b', label: nameOf('b') }]} />
          </div>
          <River ins={ins} groups={groups} chosen={chosen} format={kr} share={shareOf(who === 'all' ? result.totalIncome : result.equalShare)} label={f.aria} openLabel={f.open} onOpen={onOpen} />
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
  const colour = (slot: Slot) => ({ '--c': personColor(slot, selfSlot) }) as CSSProperties
  const people = [['a', result.personA], ['b', result.personB]] as const
  const row = (label: string, value: (person: PersonResult) => number, total = false) => (
    <tr className={total ? 'is-total' : undefined}>
      <th scope="row">{label}</th>
      {people.map(([slot, person]) => { const amount = value(person); return <td key={slot} style={colour(slot)} className={total && amount < 0 ? 'is-short' : undefined}>{M(amount)}</td> })}
    </tr>
  )
  return (
    <table className="bu-each">
      <thead><tr><td />{people.map(([slot, person]) => <th key={slot} scope="col" style={colour(slot)} className={selfSlot === slot ? 'is-self' : undefined}><PersonLabel name={nameOf(slot)} self={selfSlot === slot} other={selfSlot !== null && selfSlot !== slot} suffix={person.leftover <= -0.005 && <span className="bu-runs-short">{t.short}</span>} /></th>)}</tr></thead>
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
