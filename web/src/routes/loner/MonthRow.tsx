import { useLayoutEffect, useRef } from 'react'
import { useLang, useMessages } from '../../components/LanguageProvider'
import type { MonthEntry } from '../../lib/salary-year'
import { monthLabel, monthTitle, shortMonth } from '../loner-labels'
import { m } from '../Loner.messages'

/** The months beside each other, with a dot on another one that has something left to do. */
export default function MonthRow({ entries, current, thisYear, waits, onPick }: {
  entries: readonly MonthEntry[]
  current: MonthEntry
  /** The year that needs no saying. */
  thisYear: string
  waits: (entry: MonthEntry) => boolean
  onPick: (entry: MonthEntry) => void
}) {
  const t = useMessages(m)
  const { lang } = useLang()
  // The one that is shown is in sight, however many there are.
  const row = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const nav = row.current, shown = nav?.querySelector<HTMLElement>('[aria-current]')
    if (nav && shown) nav.scrollLeft = shown.offsetLeft - (nav.clientWidth - shown.offsetWidth) / 2
  }, [current.key, entries.length, lang])
  return (
    <nav className="lo-months" aria-label={t.month.choose} ref={row}>
      {entries.map((entry) => {
        const { month } = entry.view, isCurrent = entry.key === current.key, hot = !isCurrent && waits(entry)
        const year = month.slice(0, 4), long = monthTitle(month, lang)
        const said = monthLabel(month, lang) + (entry.duplicate ? ` (${t.year.duplicate})` : '') + (hot ? `, ${t.year.waits}` : '')
        return (
          <button key={entry.key} type="button" className="lo-month-tab" aria-current={isCurrent ? 'true' : undefined} aria-label={said} onClick={() => onPick(entry)}>
            <span>{isCurrent ? (year === thisYear ? long.replace(' ' + year, '') : long) : shortMonth(month, lang) + (year === thisYear ? '' : ` ’${year.slice(2)}`)}</span>
            {hot && <i aria-hidden="true" />}
          </button>
        )
      })}
    </nav>
  )
}
