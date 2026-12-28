import { ChevronRight } from 'lucide-react'
import AnimatedRows from '../../components/AnimatedRows'
import Collapse from '../../components/Collapse'
import { Lead } from '../../components/Explain'
import Icon from '../../components/Icon'
import { useLang } from '../../components/LanguageProvider'
import { needsYou, yearLeft, type Ahead } from '../../lib/huskalendern-view'
import Details, { type ItemActions } from './Details'
import { dueText, iconOf, whenText, type T } from './shared'
import type { House } from './types'

/** How long every contract has left. */
export default function ContractsView({ ahead, house, open, onOpen, explain, onGuide, onAdd, t, ...actions }: ItemActions & {
  ahead: readonly Ahead[]
  house: House
  open: string | null
  onOpen: (id: string | null) => void
  explain: boolean
  onGuide: () => void
  onAdd: () => void
  t: T
}) {
  const { lang } = useLang()
  const list = ahead.filter((one) => one.kind === 'contract')
  return (
    <>
      {explain && <Lead onGuide={onGuide}>{t.lead.contracts}</Lead>}
      <section>
        {list.length === 0 ? (
          <div className="view-empty"><p>{t.empty.contracts}</p><button type="button" className="btn-go" onClick={onAdd}>{t.empty.addContract}</button></div>
        ) : (
          <AnimatedRows rows={list} className="lines hk-lanes">
            {(one) => (<>
              <button type="button" className="line is-button hk-lane" data-id={one.id} aria-expanded={open === one.id} onClick={() => onOpen(open === one.id ? null : one.id)}>
                <span className="view-round is-contract" aria-hidden="true"><Icon icon={iconOf(one.item)} size={19} /></span>
                <span className="line-text"><b>{one.item.title}</b>{(one.item.auto || one.item.vendor) && <small>{one.item.auto ? t.auto.from[one.item.auto.source] : one.item.vendor}</small>}</span>
                <span className="hk-lane-bar" aria-hidden="true">
                  <i className={needsYou(one) ? 'is-soon' : undefined} style={{ width: `${yearLeft(one.days) * 100}%` }} />
                  {one.item.remind_days < 365 && <em style={{ left: `${yearLeft(one.item.remind_days) * 100}%` }} />}
                </span>
                <span className="line-number"><b className={needsYou(one) ? 'is-soon' : undefined}>{dueText(one, t)}</b><small>{whenText(one, t, lang)}</small></span>
                <Icon icon={ChevronRight} size={18} className="line-chevron" />
              </button>
              <Collapse open={open === one.id} className="fold">
                <Details item={one.item} ahead={one} items={house.items} today={house.today} busy={house.busy} t={t} {...actions} />
              </Collapse>
            </>)}
          </AnimatedRows>
        )}
        {explain && list.length > 0 && <p className="view-soft view-small hk-below">{t.contracts.full}</p>}
      </section>
    </>
  )
}
