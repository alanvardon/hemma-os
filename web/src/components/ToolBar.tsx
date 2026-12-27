import { useRef, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, Ellipsis, Plus, type LucideIcon } from 'lucide-react'
import { Link, type To } from 'react-router-dom'
import { shortcutLabel } from '../lib/shortcut'
import { openToolSearch } from '../lib/tool-search'
import { useMedia } from '../lib/useMedia'
import { useReveal } from '../lib/useReveal'
import { markVtTransition } from '../lib/viewTransition'
import ActionMenu, { type MenuEntry } from './ActionMenu'
import Icon from './Icon'
import { useMessages } from './LanguageProvider'
import { m as sharedM } from './messages'
import { SHEET_QUERY } from './sheetQuery'
import SlidingMark from './SlidingMark'
import { m } from './ToolBar.messages'

export interface ToolBarTab {
  id: string
  label: string
  icon: LucideIcon
  to: To
  /** Something waits in this tab: a dot, and this text for those who can't see it. */
  note?: string
  /** How many things wait: shown instead of the dot. `note` says it in words. */
  count?: number
}

/** The top bar of a tool with several views. On a phone the tabs and "+" are a bar
 *  at the bottom of the screen; the space for it is kept free by components.css.
 *  Keep `backdrop-filter`, `transform` and `filter` off everything around it:
 *  they would tie the bottom bar to that element instead of to the screen. */
export default function ToolBar({ path, title, tabs = [], current, add = [], more = [], figure, saveVisible = false }: {
  /** The tool's address, e.g. '/bolanekoll'. */
  path: string
  title: ReactNode
  /** None, as before there is anything to show, also means no bottom bar. */
  tabs?: readonly ToolBarTab[]
  /** The id of the tab that is shown. */
  current?: string
  add?: readonly MenuEntry[]
  more?: readonly MenuEntry[]
  /** The page's main number, while the page itself doesn't show it. */
  figure?: ReactNode
  saveVisible?: boolean
}) {
  const t = useMessages(m).toolBar
  const header = useMessages(sharedM).pageHeader
  const bar = useRef<HTMLElement>(null)
  useReveal(bar, tabs.findIndex((tab) => tab.id === current))
  const addInTabs = useMedia(SHEET_QUERY) && tabs.length > 0

  const addMenu = add.length > 0 && (
    <ActionMenu label={t.add} items={add} className={addInTabs ? 'tool-bar-plus' : 'tool-bar-add'}>
      <Icon icon={Plus} size={addInTabs ? 24 : 18} />
      {!addInTabs && <span>{t.add}</span>}
    </ActionMenu>
  )
  const tab = ({ id, label, icon, to, note, count }: ToolBarTab) => (
    // Back leaves the tool, whatever tabs were opened.
    <Link key={id} className="tool-bar-tab" to={to} replace aria-current={id === current ? 'page' : undefined}>
      <Icon icon={icon} size={20} />
      <span className="tool-bar-tab-label">{label}</span>
      {note && (
        <span className={count ? 'tool-bar-count' : 'tool-bar-dot'}>
          {count ? <span key={count} aria-hidden="true">{count}</span> : null}
          <span className="tool-bar-hidden">, {note}</span>
        </span>
      )}
    </Link>
  )
  const middle = Math.ceil(tabs.length / 2)

  return (
    <header ref={bar} className="page-header tool-bar">
      <div className="tool-bar-start">
        <Link className="icon-button" to="/" viewTransition aria-label={header.backLabel} title={header.backLabel}
          onClick={() => markVtTransition(path, 'back')}>
          <Icon icon={ChevronLeft} size={22} />
        </Link>
        <h1>
          <button type="button" className="tool-bar-title" aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K"
            title={`${t.switchTool} (${shortcutLabel('K')})`} onClick={openToolSearch}>
            <span>{title}</span>
            <Icon icon={ChevronDown} size={18} />
          </button>
        </h1>
      </div>
      {tabs.length > 0 && (
        <nav className="tool-bar-tabs" aria-label={t.tabs}>
          <SlidingMark className="tool-bar-mark" at={current} />
          {tabs.slice(0, middle).map(tab)}
          {addInTabs && addMenu}
          {tabs.slice(middle).map(tab)}
        </nav>
      )}
      <div className="tool-bar-end">
        {figure !== undefined && <span className={'tool-bar-figure' + (figure ? ' is-on' : '')} aria-hidden="true">{figure}</span>}
        <span className={'save-state' + (saveVisible ? ' show' : '')}>{header.saved}</span>
        {!addInTabs && addMenu}
        {more.length > 0 && (
          <ActionMenu label={t.more} items={more} className="icon-button">
            <Icon icon={Ellipsis} size={22} />
          </ActionMenu>
        )}
      </div>
    </header>
  )
}
