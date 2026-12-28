import { type CSSProperties } from 'react'
import { Money } from '../../components/AnimatedNumber'
import { Lead } from '../../components/Explain'
import { useLang, useMessages } from '../../components/LanguageProvider'
import Segmented from '../../components/Segmented'
import SlidingMark from '../../components/SlidingMark'
import type { SalarySubmission } from '../../lib/hushallsbudget'
import type { Slot } from '../../lib/loner'
import { yearSum, type MonthEntry } from '../../lib/salary-year'
import { currentMonth, monthLabel, monthStatusText, shortMonth } from '../loner-labels'
import { m } from '../Loner.messages'
import MonthDetail, { type MonthTools } from './MonthDetail'
import { kr, sentence } from './shared'
import { otherOf, SLOTS } from './useWho'

/** Every month of a year beside each other, and the one that is pressed under them. */
export default function YearView({ subs, years, year, entries, picked, tools, waits, explain, figure, onGuide, onYear, onPick, onStart }: {
  subs: readonly SalarySubmission[]
  years: readonly string[]
  year: string
  entries: readonly MonthEntry[]
  picked: MonthEntry | undefined
  tools: MonthTools
  /** Whether something is left to do in a month. */
  waits: (entry: MonthEntry) => boolean
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onGuide: () => void
  onYear: (year: string) => void
  onPick: (key: string) => void
  onStart: () => void
}) {
  const t = useMessages(m)
  const v = t.year
  const { lang } = useLang()
  const { who } = tools
  if (!picked) {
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
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.year}</Lead>}
      {sum.months > 0 && (
        <section>
          <div className="view-head">
            <h2 className="view-soft">{now ? v.togetherNow(year) : v.together(year)}</h2>
            {years.length > 1 && choice}
          </div>
          <p className="big" ref={figure}><Money value={sum.a + sum.b} /></p>
          <p className="lo-key">
            {SLOTS.map((slot) => <span key={slot} data-slot={slot}><i aria-hidden="true" />{who.name(slot)} <b>{kr(sum[slot])}</b></span>)}
            <span className="view-soft">{v.monthCount(sum.months)}</span>
          </p>
          <p className="lo-below">{sum.net.amount < 0.5 ? v.evenNet : v.net(who.name(sum.net.from), who.name(otherOf(sum.net.from)), kr(sum.net.amount))}</p>
        </section>
      )}
      <section>
        {!sum.months && years.length > 1 && <div className="view-head"><h2 className="view-soft">{year}</h2>{choice}</div>}
        <div className="lo-year" role="group" aria-label={v.months} style={{ '--months': Math.max(entries.length, 6) } as CSSProperties}>
          <SlidingMark className="lo-year-mark" at={picked.key} />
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
              <button key={key} type="button" className="lo-year-month" aria-pressed={key === picked.key} aria-label={said} onClick={() => onPick(key)}>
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
      </section>
      <MonthDetail {...tools} entry={picked} inYear />
    </>
  )
}
