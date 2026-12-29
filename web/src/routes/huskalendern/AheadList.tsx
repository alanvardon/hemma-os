import { ChevronRight } from 'lucide-react'
import AnimatedRows from '../../components/AnimatedRows'
import Collapse from '../../components/Collapse'
import Icon from '../../components/Icon'
import { useLang } from '../../components/LanguageProvider'
import type { Ahead } from '../../lib/huskalendern-view'
import Details, { type ItemActions } from './Details'
import { dueText, iconOf, whenText, type T } from './shared'
import type { House } from './types'

/** What is ahead, a row each. A press folds out the rest. */
export default function AheadList({ list, chosen, open, onOpen, onPoint, house, t, ...actions }: ItemActions & {
  list: readonly Ahead[]
  /** The one the ring shows. */
  chosen: string | null
  open: string | null
  onOpen: (id: string) => void
  /** A row the mouse is over or that has focus, so that the ring can show where it is. */
  onPoint?: (id: string | null) => void
  house: House
  t: T
}) {
  const { lang } = useLang()
  return (
    <AnimatedRows rows={list} className="lines hk-list" hold={0.12}>
      {(one) => (<>
        <button type="button" className={'line is-button' + (one.id === chosen ? ' is-chosen' : '')} data-id={one.id} aria-expanded={open === one.id} onClick={() => onOpen(one.id)}
          onPointerEnter={(event) => { if (event.pointerType === 'mouse') onPoint?.(one.id) }} onPointerLeave={(event) => { if (event.pointerType === 'mouse') onPoint?.(null) }}
          onFocus={() => onPoint?.(one.id)} onBlur={() => onPoint?.(null)}>
          <span className={`view-round is-${one.kind}`} aria-hidden="true"><Icon icon={iconOf(one.item)} size={19} /></span>
          <span className="line-text"><b>{one.item.title}</b><small>{whenText(one, t, lang)}</small></span>
          <span className={'hk-due is-' + one.status}>{dueText(one, t)}</span>
          <Icon icon={ChevronRight} size={18} className="line-chevron" />
        </button>
        <Collapse open={open === one.id} className="fold">
          <Details item={one.item} ahead={one} items={house.items} today={house.today} busy={house.busy} t={t} {...actions} />
        </Collapse>
      </>)}
    </AnimatedRows>
  )
}
