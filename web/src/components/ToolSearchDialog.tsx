import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Search, X } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { markOpened } from '../lib/hub-stats'
import { loadPageFor, setWaitingForCode } from '../lib/route-pages'
import { isSearchShortcut } from '../lib/shortcut'
import { closeToolSearch } from '../lib/tool-search'
import { toolAt, tools } from '../lib/tools'
import { markVtTransition } from '../lib/viewTransition'
import { m as homeM } from '../routes/Home.messages'
import CentredDialog from './CentredDialog'
import Icon from './Icon'
import { useLang, useMessages } from './LanguageProvider'
import { m as sharedM } from './messages'
import { m } from './ToolSearch.messages'

/** "loner" finds Löner too, but "lån" doesn't find Husplanen. */
function matches(name: string, wanted: string): boolean {
  const lower = name.toLowerCase()
  return lower.includes(wanted) || lower.normalize('NFD').replace(/\p{M}/gu, '').includes(wanted)
}

/** What ToolSearch opens, in a file of its own. */
export default function ToolSearchDialog({ open, pathname }: { open: boolean; pathname: string }) {
  const { label } = useMessages(m)
  return (
    <CentredDialog open={open} onClose={closeToolSearch} className="tool-search" ariaLabel={label}>
      {open && <SearchBox pathname={pathname} />}
    </CentredDialog>
  )
}

/** Mounted for as long as the search is open, so it always starts empty. */
function SearchBox({ pathname }: { pathname: string }) {
  const navigate = useNavigate()
  const { lang } = useLang()
  const t = useMessages(m)
  const { close } = useMessages(sharedM).common
  const [query, setQuery] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const wanted = query.trim().toLowerCase()
  const other = lang === 'sv' ? 'en' : 'sv'
  const here = toolAt(pathname)
  const found = tools
    .map((tool) => ({ ...tool, name: homeM[lang].tools[tool.id].name, otherName: homeM[other].tools[tool.id].name }))
    .filter((tool) => matches(tool.name, wanted) || matches(tool.otherName, wanted))

  async function go(path: string) {
    closeToolSearch()
    if (path === pathname) return
    const from = window.location.hash
    markOpened(path, Date.now())
    // As on the home page: the code first, because the mark only lasts a moment.
    setWaitingForCode(true)
    await loadPageFor(path).catch(() => {}) // the router tries again, and shows the error page
    setWaitingForCode(false)
    if (window.location.hash !== from) return // they went somewhere else meanwhile
    markVtTransition(path, pathname === '/' ? 'forward' : 'switch')
    navigate(path, { viewTransition: true })
  }

  function onKeyDown(event: KeyboardEvent) {
    // The page behind has keys of its own, such as the arrows in Husplanen's walk.
    event.stopPropagation()
    if (isSearchShortcut(event)) {
      event.preventDefault()
      field.current?.select()
      field.current?.focus()
      return
    }
    if (event.key === 'Enter' && event.target === field.current) {
      event.preventDefault()
      if (wanted && found[0]) void go(found[0].path)
      return
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    event.preventDefault()
    // The field and the links are one round: up from the field is the last tool.
    const stops: HTMLElement[] = [field.current!, ...list.current!.querySelectorAll('a')]
    const at = Math.max(0, stops.indexOf(document.activeElement as HTMLElement))
    stops[(at + step + stops.length) % stops.length].focus()
  }

  function onClick(event: MouseEvent, path: string) {
    // A new tab or window, as with any link.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    void go(path)
  }

  return (
    <div className="tool-search-box" onKeyDown={onKeyDown}>
      <div className="tool-search-head">
        <label className="tool-search-field">
          <Icon icon={Search} size={18} />
          <input ref={field} type="text" value={query} placeholder={t.label} aria-label={t.label}
            autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
            onChange={(event) => setQuery(event.target.value)} />
        </label>
        <button type="button" className="icon-button" aria-label={close} title={close} onClick={closeToolSearch}>
          <Icon icon={X} size={20} />
        </button>
      </div>
      <ul ref={list} className="tool-search-list">
        {found.map((tool, i) => (
          <li key={tool.id}>
            <Link to={tool.path} onClick={(event) => onClick(event, tool.path)}
              aria-current={tool.id !== here?.id ? undefined : tool.path === pathname ? 'page' : 'true'}>
              <span className="tool-search-name">
                {tool.name}
                {/* Why it was found, when its own name doesn't say. */}
                {!matches(tool.name, wanted) && <small lang={other}>{tool.otherName}</small>}
              </span>
              {tool.id === here?.id && <span className="tool-search-note">{t.current}</span>}
              {wanted && i === 0 && <kbd aria-hidden="true">↵</kbd>}
            </Link>
          </li>
        ))}
      </ul>
      <p className="tool-search-none" role="status">{found.length === 0 ? t.none : ''}</p>
    </div>
  )
}
