import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Lead, Why } from '../../components/Explain'
import Icon from '../../components/Icon'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { PersonLabel } from '../../components/PersonBadge'
import type { BudgetResult, BudgetState } from '../../lib/hushallsbudget'
import { currentMonth, monthLabel, monthStatusText } from '../loner-labels'
import { m } from '../Hushallsbudget.messages'
import LineList from './LineList'
import { bm } from './messages'
import { kr, M } from './shared'
import type { Lines } from './useLines'
import type { useSalaryStatus } from './useSalaryStatus'

type Slot = 'a' | 'b'

/** What each earns, and what evens it out. */
export default function IncomeView({ state, result, lines, salary, nameOf, selfSlot, figure, explain, onGuide }: {
  state: BudgetState
  result: BudgetResult
  lines: Lines
  salary: ReturnType<typeof useSalaryStatus>
  nameOf: (slot: Slot) => string
  selfSlot: Slot | null
  figure: (element: HTMLElement | null) => void
  explain: boolean
  onGuide: () => void
}) {
  const t = useMessages(bm)
  const v = t.income
  const salaryText = useMessages(m).salaryRow
  const { lang } = useLang()
  const { transfer, equalShare, incomeA, incomeB } = result
  const evens = transfer.amount >= 0.5 && transfer.from !== 'joint' && transfer.to !== 'joint'
  const from = transfer.from === 'b' ? 'b' : 'a', to = from === 'a' ? 'b' : 'a'
  const both = incomeA + incomeB
  const partA = both > 0 ? Math.max(0, Math.min(1, incomeA / both)) * 100 : 50

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.income}</Lead>}
      <section>
        <h2 className="view-soft">{v.total}</h2>
        <p className="big" ref={figure}>{M(result.totalIncome)}</p>
        {both > 0 && (
          <div className="bu-halves">
            <div className="view-share" aria-hidden="true">
              <i style={{ width: `${partA}%`, background: 'var(--accent)' }} /><i style={{ width: `${100 - partA}%`, background: 'var(--accent-light)' }} />
            </div>
            {/* What goes from one to the other: from the middle to where their shares meet. */}
            {evens && <span className="bu-moves" data-from={from} aria-hidden="true" style={{ left: `${Math.min(50, partA)}%`, width: `${Math.abs(partA - 50)}%` }} />}
            <span className="bu-middle" aria-hidden="true">{v.half}</span>
          </div>
        )}
        <p className="bu-says">{evens ? v.evenOut(kr(equalShare), nameOf(from), nameOf(to), kr(transfer.amount)) : v.even(kr(equalShare))}</p>
        {explain && (
          <Why text={v.whyText} rows={[
            { label: nameOf('a'), value: kr(incomeA) }, { label: nameOf('b'), value: kr(incomeB) }, { label: v.half, value: kr(equalShare) },
            { label: evens ? v.gives(nameOf(from), nameOf(to)) : t.flow.even, value: kr(transfer.amount), total: true },
          ]} />
        )}
      </section>
      <section>
        <div className="bu-two">
          {(['a', 'b'] as const).map((slot) => (
            <div key={slot}>
              <div className="bu-person">
                <h2><PersonLabel name={nameOf(slot)} self={selfSlot === slot} other={selfSlot !== null && selfSlot !== slot} /></h2>
                <b>{M(slot === 'a' ? incomeA : incomeB)}</b>
              </div>
              <LineList lines={lines} list="incomes" place={{ owner: slot }} addLabel={t.line.addIncome}
                rows={state.incomes.filter((row) => (row.owner === 'b') === (slot === 'b'))} />
            </div>
          ))}
        </div>
      </section>
      {salary && (
        <section>
          <Link className="line is-button salary-link-row" to="/loner">
            <span className="line-text"><b>{salaryText.label}{monthLabel(currentMonth(), lang)}</b>
              <small>{monthStatusText(salary.month, nameOf, salaryText)}{salary.awaitingTransfer ? salaryText.awaitingTransfer : ''}</small></span>
            <span className="view-soft">{salaryText.open}</span>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
          </Link>
        </section>
      )}
    </>
  )
}
