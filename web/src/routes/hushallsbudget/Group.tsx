import { useId, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { ChevronRight, Ellipsis } from 'lucide-react'
import ActionMenu, { type MenuEntry } from '../../components/ActionMenu'
import Collapse from '../../components/Collapse'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { bm } from './messages'
import { M } from './shared'

/** A heading with a bar and a sum that folds out its lines. */
export default function Group({ id, name, amount, longest, color, open, onToggle, menu, naming, onDrop, children }: {
  id: string
  name: ReactNode
  amount: number
  /** The amount that fills the whole bar. */
  longest: number
  color: string
  open: boolean
  onToggle: () => void
  menu?: { label: string; items: readonly MenuEntry[] }
  /** The field that takes the place of the heading while the group gets its name. */
  naming?: ReactNode
  /** Something is being dragged that can be put here. */
  onDrop?: (() => void) | null
  children: ReactNode
}) {
  const body = useId()
  const [over, setOver] = useState(false)
  const drop = onDrop && {
    onDragOver: (event: DragEvent) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(true) },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) },
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); onDrop() },
  }
  return (
    <div className={'bu-group' + (over && onDrop ? ' is-over' : '')} data-group={id} {...drop}>
      <div className="bu-group-head">
        {naming ?? (
          <button type="button" aria-expanded={open} aria-controls={open ? body : undefined} onClick={onToggle}>
            <Icon icon={ChevronRight} size={18} className="line-chevron" />
            <b>{name}</b>{' '}
            <span className="bu-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(1, amount / (longest || 1))) * 100}%`, background: color }} /></span>
            <span className="bu-group-sum">{M(amount)}</span>
          </button>
        )}
        {menu && <ActionMenu label={menu.label} items={menu.items} className="icon-button"><Icon icon={Ellipsis} size={18} /></ActionMenu>}
      </div>
      <Collapse open={open} animateFirst={false} className="fold"><div id={body} className="bu-group-body">{children}</div></Collapse>
    </div>
  )
}

export function GroupName({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const t = useMessages(bm).costs
  const [text, setText] = useState(name)
  const isDone = useRef(false)
  // Taking the field away can make it lose the focus, and end once more.
  const end = (result: string | null) => { if (!isDone.current) { isDone.current = true; onDone(result) } }
  return (
    <input type="text" className="bu-name-field bu-group-name" autoComplete="off" autoFocus aria-label={t.groupName} placeholder={t.groupName} value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => end(text.trim())}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); end(text.trim()) }
        else if (event.key === 'Escape') { event.preventDefault(); end(null) }
      }} />
  )
}
