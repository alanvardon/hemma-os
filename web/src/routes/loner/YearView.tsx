import type { CSSProperties } from 'react'
import { Money } from '../../components/AnimatedNumber'
import { useLang, useMessages } from '../../components/LanguageProvider'
import Segmented from '../../components/Segmented'
import type { SalarySubmission } from '../../lib/hushallsbudget'
import type { Slot } from '../../lib/loner'
import { yearSum, type MonthEntry } from '../../lib/salary-year'
import { currentMonth, monthLabel, monthStatusText, shortMonth } from '../loner-labels'
import { m } from '../Loner.messages'
import { kr, sentence } from './shared'
import { otherOf, SLOTS, type Who } from './useWho'

/** What a year comes to, and its months beside each other. Pressing one goes to it. */
export default function YearView({ subs, years, year, entries, who, waits, figure, onYear, onOpen, onStart }: {
  subs: readonly SalarySubmission[]
  years: readonly string[]
  year: string
  entries: readonly MonthEntry[]
  who: Who
  /** Whether something is left to do in a month. */
  waits: (entry: MonthEntry) => boolean
  figure: (element: HTMLElement | null) => void
  onYear: (year: string) => void
  onOpen: (entry: MonthEntry) => void
  onStart: () => void
}) {
  const t = useMessages(m)
  const v = t.year
  const { lang } = useLang()
  if (!entries.length) {
    return (
      <section>
        <div className="view-empty"><p>{v.empty}</p><button type="button" className="btn-go" onClick={onStart}>{v.start}</button></div>
      </section>
    )
  }
  const sum = yearSum(subs, year)
  const now = currentMonth().startsWith(year + '-')
  const amount = (entry: MonthEntry, slot: Slot) => (entry.row ? (slot === 'a' ? entry.row.income_a : entry.row.income_b) || 0 : entry.view.halves[slot]?.total ?? 0)
  const top = Math.max(1, ...entries.flatMap((entry) => SLOTS.map((slot) => amount(entry, slot))))
  const choice = years.length > 4
    ? <select className="select lo-years" aria-label={v.choose} value={year} onChange={(event) => onYear(event.target.value)}>{years.map((one) => <option key={one}>{one}</option>)}</select>
    : <Segmented ariaLabel={v.choose} value={year} onChange={onYear} options={years.toReversed().map((one) => ({ v: one, label: one }))} />

  return (
    <section className="lo-of-year" aria-label={year}>
      {years.length > 1 ? choice : <h2 className="lo-year-title">{year}</h2>}
      {sum.months > 0 && (<>
        <p className="big" ref={figure}><Money value={sum.a + sum.b} /></p>
        <p className="lo-soft">{now ? v.togetherNow : v.together}</p>
        <p className="lo-key">
          {SLOTS.map((slot) => <span key={slot} data-slot={slot}><i aria-hidden="true" />{who.name(slot)} <b>{kr(sum[slot])}</b></span>)}
        </p>
      </>)}
      <div className="lo-year" role="group" aria-label={v.months} style={{ '--months': Math.max(entries.length, 6) } as CSSProperties}>
        {entries.map((entry) => {
          const { key, view, row, duplicate } = entry
          const waiting = waits(entry)
          const said = [
            monthLabel(view.month, lang) + (duplicate ? ` (${v.duplicate})` : ''),
            ...SLOTS.filter((slot) => row || view.halves[slot]).map((slot) => `${row ? who.nameIn(row, slot) : who.name(slot)} ${kr(amount(entry, slot))}`),
            row ? sentence(row, t.transfer) : monthStatusText(view, who.nameOrYou, t.status),
            ...(waiting && row ? [v.waits] : []),
          ].join(', ')
          return (
            <button key={key} type="button" className="lo-year-month" aria-label={said} onClick={() => onOpen(entry)}>
              <span className="lo-pair">
                {SLOTS.map((slot) => {
                  const there = !!row || !!view.halves[slot]
                  return <i key={slot} data-slot={slot} className={there ? undefined : 'is-missing'} style={{ height: there ? `${Math.max(0, amount(entry, slot)) / top * 100}%` : '18%' }} />
                })}
              </span>
              <span>{shortMonth(view.month, lang)}</span>
              <span className={'lo-dot' + (waiting ? '' : ' is-off')} />
            </button>
          )
        })}
      </div>
      {sum.months > 0 && <p className="lo-soft">{sum.net.amount < 0.5 ? v.evenNet : v.net(who.name(sum.net.from), who.name(otherOf(sum.net.from)), kr(sum.net.amount))}</p>}
    </section>
  )
}
