import { useMemo, type CSSProperties } from 'react'
import { Sun, Thermometer } from 'lucide-react'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import type { KonsultInputs } from '../../lib/konsult'
import { yearWeeks, type WeekKind } from '../../lib/konsult-view'
import { m } from '../Konsultkalkyl.messages'
import { num } from './shared'

const ICONS: Partial<Record<WeekKind, typeof Sun>> = { holiday: Sun, sick: Thermometer }

/** Every week of a year, a quarter to a row. A week that becomes something else turns over. */
export default function YearOfWeeks({ weeksPerYear, holidayWeeks, sickWeeks, billableWeeks }: Pick<KonsultInputs, 'weeksPerYear' | 'holidayWeeks' | 'sickWeeks'> & { billableWeeks: number }) {
  const t = useMessages(m).calc
  const weeks = useMemo(() => yearWeeks({ weeksPerYear, holidayWeeks, sickWeeks }), [weeksPerYear, holidayWeeks, sickWeeks])
  const amounts: [WeekKind, number][] = [['work', billableWeeks], ['holiday', holidayWeeks], ['sick', sickWeeks]]
  if (weeksPerYear < 52) amounts.push(['off', 52 - weeksPerYear])
  return (
    <div className="kk-year">
      <h3>{t.year}</h3>
      <div className="kk-weeks" role="img" aria-label={t.yearAria(num(billableWeeks), num(holidayWeeks), num(sickWeeks))}>
        {Object.values(t.quarters).map((quarter, row) => (
          <div key={quarter} className="kk-quarter">
            <small>{quarter}</small>
            {weeks.slice(row * 13, row * 13 + 13).map(({ kind, part }, n) => {
              const icon = ICONS[kind]
              // Another kind is another element, so that it turns over.
              return <i key={n + kind} className={'is-' + kind} style={{ '--n': row * 13 + n, '--part': `${part * 100}%` } as CSSProperties}>{icon && part >= 0.5 && <Icon icon={icon} size={13} />}</i>
            })}
          </div>
        ))}
      </div>
      <ul className="kk-key">
        {amounts.map(([kind, count]) => (
          <li key={kind}><i className={'is-' + kind} aria-hidden="true" />{t.kinds[kind]} <b>{num(count)}{'\u00a0'}{t.week}</b></li>
        ))}
      </ul>
    </div>
  )
}
