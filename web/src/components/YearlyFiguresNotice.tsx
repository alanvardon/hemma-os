import { useId } from 'react'
import type { StudentLoanInputs } from '../lib/studentloan'
import { outdatedFigures, swedishFigures, swedishHistory, ukPlan1, ukPlan1History } from '../lib/yearly-figures'
import { useLang, useMessages } from './LanguageProvider'
import { m } from './YearlyFiguresNotice.messages'

// Says when a saved value is still an earlier official one, and when this year's
// amounts are not in the app yet (plan 207). Saved values are never changed
// silently: onUpdate is the only way. A value the user chose matches no earlier
// official one. Renders nothing when there is nothing to say.

type StudentLoanSaved = Pick<StudentLoanInputs, 'interest_rate' | 'se_threshold_gbp' | 'current_year'>

type Props =
  /** `year` is today's income year, whether or not its amounts are known. */
  | { tool: 'contracting'; year: number; dividendAllowance: number; onUpdate: (dividendAllowance: number) => void }
  | { tool: 'housing'; year: number; fastighetsavgiftCap: number; onUpdate: (fastighetsavgiftCap: number) => void }
  | { tool: 'salarySacrifice'; year: number }
  | { tool: 'studentLoan'; today: string; saved: StudentLoanSaved; onUpdate: (patch: Partial<StudentLoanSaved>) => void }

interface Item { key: string; text: string; button: string; update: () => void }

// Spaces between thousands and a decimal comma in both languages, as in the fields.
const amount = (n: number): string => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')
const percent = (n: number): string => n.toString().replace('.', ',')

export default function YearlyFiguresNotice(props: Props) {
  const t = useMessages(m)
  const { lang } = useLang()
  const titleId = useId()
  const items: Item[] = []
  let missing: string | null = null

  if (props.tool === 'studentLoan') {
    const { today, saved, onUpdate } = props
    const day = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    const date = (iso: string) => day.format(new Date(iso))
    const rate = ukPlan1History('ratePct', today)
    const threshold = ukPlan1History('thresholdGbp', today)
    const values = { interest_rate: saved.interest_rate, se_threshold_gbp: saved.se_threshold_gbp }
    for (const key of outdatedFigures(values, {
      interest_rate: { current: rate.current.value, earlier: rate.earlier.map((e) => e.value) },
      se_threshold_gbp: { current: threshold.current.value, earlier: threshold.earlier.map((e) => e.value) },
    })) {
      const isRate = key === 'interest_rate'
      const history = isRate ? rate : threshold
      const old = history.earlier.find((e) => e.value === values[key])!
      const format = isRate ? percent : amount
      const current = format(history.current.value)
      items.push({
        key,
        text: (isRate ? t.rate : t.threshold)(format(old.value), date(old.from), date(old.to), current, date(history.current.from)),
        button: (isRate ? t.updateRate : t.updateThreshold)(current),
        update: () => onUpdate({ [key]: history.current.value }),
      })
    }
    const now = Number(today.slice(0, 4))
    if (saved.current_year < now) {
      items.push({
        key: 'current_year',
        text: t.startYear(saved.current_year, now),
        button: t.updateStartYear(now),
        update: () => onUpdate({ current_year: now }),
      })
    }
    if (ukPlan1(today).missing) missing = t.missingPlan1
  } else {
    const used = swedishFigures(props.year)
    if (used.missing) missing = t.missingYear(props.year, used.year)

    // The one Swedish figure a tool saves, if it saves one.
    const saved = props.tool === 'contracting'
      ? { key: 'grundbelopp' as const, value: props.dividendAllowance, text: t.dividendAllowance, onUpdate: props.onUpdate }
      : props.tool === 'housing'
        ? { key: 'fastighetsavgiftCap' as const, value: props.fastighetsavgiftCap, text: t.propertyFeeCap, onUpdate: props.onUpdate }
        : null
    if (saved) {
      const { current, earlier } = swedishHistory(saved.key, props.year)
      const outdated = outdatedFigures({ [saved.key]: saved.value }, { [saved.key]: { current: current.value, earlier: earlier.map((e) => e.value) } })
      if (outdated.length) {
        const old = earlier.find((e) => e.value === saved.value)!
        items.push({
          key: saved.key,
          text: saved.text(old.year, amount(old.value), current.year, amount(current.value)),
          button: t.updateYear(current.year),
          update: () => saved.onUpdate(current.value),
        })
      }
    }
  }

  if (!items.length && !missing) return null

  return (
    <div className="rules-notice yearly-notice" role="note" aria-labelledby={titleId}>
      <p className="rules-notice-title" id={titleId}>{t.title}</p>
      {missing && <p className="yearly-notice-missing">{missing}</p>}
      {items.length > 0 && (
        <ul>
          {items.map((item) => (
            <li key={item.key}>
              <p>{item.text}</p>
              <button type="button" className="btn btn-ghost" onClick={item.update}>{item.button}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
