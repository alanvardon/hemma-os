import { Lead } from '../../components/Explain'
import { useMessages } from '../../components/LanguageProvider'
import { PersonLabel } from '../../components/PersonBadge'
import type { BudgetResult, BudgetState } from '../../lib/hushallsbudget'
import { withDecimals } from '../../lib/format'
import Group from './Group'
import LineList from './LineList'
import { bm } from './messages'
import { kr, M } from './shared'
import { groupKey, type Lines } from './useLines'

type Slot = 'a' | 'b'

/** What is put aside, and how much of the income that is. */
export default function SavingsView({ state, result, lines, nameOf, selfSlot, figure, isOpen, onToggle, explain, onGuide }: {
  state: BudgetState
  result: BudgetResult
  lines: Lines
  nameOf: (slot: Slot) => string
  selfSlot: Slot | null
  figure: (element: HTMLElement | null) => void
  isOpen: (group: string) => boolean
  onToggle: (group: string) => void
  explain: boolean
  onGuide: () => void
}) {
  const t = useMessages(bm)
  const rate = `${withDecimals(result.savingsRate * 100, 1)} %`
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.savings}</Lead>}
      <section>
        <h2 className="view-soft">{t.savings.total}</h2>
        <p className="big" ref={figure}>{M(result.totalSavings)}</p>
        <div className="bu-meter" role="img" aria-label={`${t.savings.aria}: ${rate}`}><i style={{ width: `${Math.max(0, Math.min(1, result.savingsRate)) * 100}%` }} /></div>
        <p className="bu-says">{t.savings.rate(rate, kr(result.totalSavings * 12))}</p>
      </section>
      <section>
        <div className="bu-groups">
          {(['a', 'b'] as const).map((slot) => {
            const key = groupKey('savings', { owner: slot })
            return (
              <Group key={slot} id={key} name={<PersonLabel name={nameOf(slot)} self={selfSlot === slot} other={selfSlot !== null && selfSlot !== slot} />} amount={slot === 'a' ? result.savingsA : result.savingsB}
                longest={Math.max(result.savingsA, result.savingsB)} color="var(--copper)" open={isOpen(key)} onToggle={() => onToggle(key)}>
                <LineList lines={lines} list="savings" place={{ owner: slot }} rows={state.savings.filter((row) => row.owner === slot)} />
              </Group>
            )
          })}
        </div>
      </section>
    </>
  )
}
