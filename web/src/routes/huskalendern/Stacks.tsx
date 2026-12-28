import { useEffect, useRef } from 'react'
import Icon from '../../components/Icon'
import type { DoneYear } from '../../lib/huskalendern-view'
import { iconOf, toneOf } from './shared'

const TALLEST = 200, LARGEST = 34, SMALLEST = 7

/** A block for everything that was done, on a pile for its year. The list below has the
 *  same, for the keyboard and those who can't see it. */
export default function Stacks({ years, onChoose }: { years: readonly DoneYear[]; onChoose: (id: string) => void }) {
  const byYear = new Map(years.map((one) => [one.year, one]))
  const first = years.at(-1)!.year, last = years[0].year
  const all = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  const size = Math.max(SMALLEST, Math.min(LARGEST, Math.floor(TALLEST / Math.max(...years.map((one) => one.items.length))) - 3))
  const box = useRef<HTMLDivElement>(null)
  // The latest years are to the right.
  useEffect(() => { if (box.current) box.current.scrollLeft = box.current.scrollWidth }, [all.length])
  return (
    <div className="hk-stacks" ref={box} aria-hidden="true">
      {all.map((year, column) => (
        <div key={year} className="hk-stack">
          <div>
            {byYear.get(year)?.items.toReversed().map((item, i) => (
              <i key={item.id} className={'is-' + toneOf(item.category)} title={item.title} style={{ height: size, animationDelay: `${0.1 + column * 0.05 + i * 0.07}s` }} onClick={() => onChoose(item.id)}>
                {size >= 22 && <Icon icon={iconOf(item)} size={16} />}
              </i>
            ))}
          </div>
          <span>{all.length > 14 ? '’' + String(year).slice(2) : year}</span>
        </div>
      ))}
    </div>
  )
}
