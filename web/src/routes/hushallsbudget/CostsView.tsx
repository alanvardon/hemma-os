import { useState, type ReactNode } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { Lead } from '../../components/Explain'
import { useMessages } from '../../components/LanguageProvider'
import { PersonLabel } from '../../components/PersonBadge'
import type { BudgetResult, BudgetState, Row } from '../../lib/hushallsbudget'
import type { Place } from '../../lib/hushallsbudget-edit'
import Group, { GroupName } from './Group'
import LineList from './LineList'
import { bm } from './messages'
import MortgageLines from './MortgageLines'
import { colorOf, kr, M } from './shared'
import { groupKey, type Lines } from './useLines'

type Slot = 'a' | 'b'

/** What is paid each month: shared in groups, and each one's own. */
export default function CostsView({ state, result, lines, notices, nameOf, selfSlot, figure, isOpen, onToggle, explain, onLastGroup, onStopMortgage, onGuide }: {
  state: BudgetState
  result: BudgetResult
  lines: Lines
  /** About the mortgage's lines, when there is something to say. */
  notices: ReactNode
  nameOf: (slot: Slot) => string
  selfSlot: Slot | null
  figure: (element: HTMLElement | null) => void
  isOpen: (group: string) => boolean
  onToggle: (group: string) => void
  explain: boolean
  onLastGroup: () => void
  onStopMortgage: () => void
  onGuide: () => void
}) {
  const t = useMessages(bm)
  const c = t.costs
  const [naming, setNaming] = useState<string | null>(null)
  const [dragged, setDragged] = useState<Row | null>(null)
  const amountOf = (id: string) => result.jointCategories.find((one) => one.id === id)?.amount ?? 0
  const longest = Math.max(...result.jointCategories.map((one) => one.amount), result.costsA, result.costsB)
  const mortgage = state.costs.filter((row) => row.source === 'bolanekoll')
  const dropAt = (place: Place) => (dragged && (dragged.owner !== place.owner || dragged.category !== place.category)
    ? () => { lines.move('costs', dragged, place); setDragged(null) } : null)
  const isNamed = (id: string) => naming === id || (lines.fresh === id && naming !== '')

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.costs}</Lead>}
      <section>
        <h2 className="view-soft">{c.total}</h2>
        <p className="big" ref={figure}>{M(result.totalCosts)}</p>
      </section>
      <section>
        <div className="view-head"><div><h2>{c.shared}</h2></div><p className="view-soft">{c.sharedHint(kr(result.costsJoint))}</p></div>
        {notices}
        <div className="bu-groups">
          {mortgage.length > 0 && (
            <Group id="costs-_bolan" name={t.flow.mortgage} amount={amountOf('_bolan')} longest={longest} color={colorOf('_bolan', state.categories)} open={isOpen('costs-_bolan')} onToggle={() => onToggle('costs-_bolan')}>
              <MortgageLines rows={mortgage} onStop={onStopMortgage} />
            </Group>
          )}
          {state.categories.map(({ id, name }) => {
            const place: Place = { owner: 'joint', category: id }
            const key = groupKey('costs', place)
            const shown = lines.categoryName(id)
            return (
              <Group key={id} id={key} name={shown} amount={amountOf(id)} longest={longest} color={colorOf(id, state.categories)} open={isOpen(key)} onToggle={() => onToggle(key)} onDrop={dropAt(place)}
                naming={isNamed(id) ? (
                  <GroupName name={name ? shown : ''} onDone={(next) => { if (next && next !== shown) lines.renameGroup(id, next); setNaming('') }} />
                ) : undefined}
                menu={{ label: c.groupMenu(shown), items: [
                  { id: 'rename', icon: Pencil, label: c.rename, onSelect: () => setNaming(id) },
                  { id: 'remove', danger: true, icon: Trash2, label: c.removeGroup, onSelect: () => { if (!lines.removeGroup(id)) onLastGroup() } },
                ] }}>
                <LineList lines={lines} list="costs" place={place} onDrag={setDragged} rows={state.costs.filter((row) => row.owner === 'joint' && !row.source && row.category === id)} />
              </Group>
            )
          })}
        </div>
        <button type="button" className="link-btn" onClick={() => { setNaming(null); lines.addGroup() }}>{c.addGroup}</button>
      </section>
      <section>
        <div className="view-head"><div><h2>{c.own}</h2></div></div>
        <div className="bu-groups">
          {(['a', 'b'] as const).map((slot) => {
            const key = groupKey('costs', { owner: slot })
            return (
              <Group key={slot} id={key} name={<PersonLabel name={nameOf(slot)} self={selfSlot === slot} other={selfSlot !== null && selfSlot !== slot} />} amount={slot === 'a' ? result.costsA : result.costsB}
                longest={longest} color="var(--ink-soft)" open={isOpen(key)} onToggle={() => onToggle(key)} onDrop={dropAt({ owner: slot })}>
                <LineList lines={lines} list="costs" place={{ owner: slot }} onDrag={setDragged} rows={state.costs.filter((row) => row.owner === slot)} />
              </Group>
            )
          })}
        </div>
      </section>
    </>
  )
}
