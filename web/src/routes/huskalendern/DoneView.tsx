import { ChevronRight } from 'lucide-react'
import { Money } from '../../components/AnimatedNumber'
import AnimatedRows from '../../components/AnimatedRows'
import Collapse from '../../components/Collapse'
import { Lead } from '../../components/Explain'
import FigureChange from '../../components/FigureChange'
import Icon from '../../components/Icon'
import { useLang } from '../../components/LanguageProvider'
import type { DoneYear } from '../../lib/huskalendern-view'
import Details, { type ItemActions } from './Details'
import { dayText, iconOf, kr, toneOf, type T } from './shared'
import Stacks from './Stacks'
import type { House } from './types'

/** What has been done to the house, and what it cost. */
export default function DoneView({ years, house, open, onOpen, explain, figure, onGuide, onAdd, t, ...actions }: ItemActions & {
  years: readonly DoneYear[]
  house: House
  open: string | null
  onOpen: (id: string | null) => void
  explain: boolean
  figure: (element: HTMLElement | null) => void
  onGuide: () => void
  onAdd: () => void
  t: T
}) {
  const { lang } = useLang()
  const d = t.done
  const all = years.flatMap((year) => year.items)
  const cost = years.reduce((sum, year) => sum + year.cost, 0)
  const missing = all.filter((item) => item.cost === null).length
  const show = (id: string) => {
    onOpen(id)
    document.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.done}</Lead>}
      {all.length === 0 ? (
        <section><div className="view-empty"><p>{t.empty.done}</p><button type="button" className="btn-go" onClick={onAdd}>{t.empty.addDone}</button></div></section>
      ) : (<>
        <section>
          <h2 className="view-soft">{d.sum}</h2>
          <p className="big hk-sum" ref={figure} data-testid="sum"><Money value={cost} currencySuffix="kr" /><FigureChange value={cost} format={kr} /></p>
          <p className="view-soft">{d.count(all.length)}{missing > 0 && `. ${d.missing(missing)}`}</p>
        </section>
        <section>
          <div className="view-head"><div><h2>{d.stacks}</h2>{explain && <p className="view-soft view-small">{d.stacksText}</p>}</div></div>
          <Stacks years={years} onChoose={show} />
        </section>
        {years.map((year) => (
          <section key={year.year}>
            <div className="view-head"><h2>{year.year}</h2><span className="view-soft">{year.cost > 0 ? kr(year.cost) : ''}</span></div>
            <AnimatedRows rows={year.items} className="lines hk-list">
              {(item) => (<>
                <button type="button" className="line is-button" data-id={item.id} aria-expanded={open === item.id} onClick={() => onOpen(open === item.id ? null : item.id)}>
                  <span className={`view-round is-${toneOf(item.category)}`} aria-hidden="true"><Icon icon={iconOf(item)} size={19} /></span>
                  <span className="line-text"><b>{item.title}</b><small>{dayText(item.date!, lang)}{item.vendor && ` · ${item.vendor}`}</small></span>
                  <span className="line-number">{item.cost !== null ? <b>{kr(item.cost)}</b> : <small>{d.noCost}</small>}</span>
                  <Icon icon={ChevronRight} size={18} className="line-chevron" />
                </button>
                <Collapse open={open === item.id} className="fold">
                  <Details item={item} items={house.items} today={house.today} busy={house.busy} t={t} {...actions} />
                </Collapse>
              </>)}
            </AnimatedRows>
          </section>
        ))}
      </>)}
    </>
  )
}
