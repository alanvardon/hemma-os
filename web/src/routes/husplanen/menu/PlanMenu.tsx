// The menu under the plan's name (plan 212): what the plan measures up to,
// which plan is open, and what can be done with it. The data work (settling
// saves, the store calls, the delete confirmation) belongs to the route.

import { Check, Columns2, Copy, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { MAX_PLAN_NAME, normalizePlanName } from '../../../lib/husplanen-store'
import { mu } from '../menuMessages'
import { m } from '../messages'
import { Menu, MenuRow } from './Surface'

const ICON = { size: 18, strokeWidth: 1.6, 'aria-hidden': true } as const

export interface PlanMenuProps {
  variants: { id: string; name: string }[]
  openId: string | null
  busy: boolean
  canDelete: boolean
  /** Stored plans that could not be read. */
  invalid: number
  /** The three areas, as shown: floor, standing height, living area. */
  areas: { floor: string; stand: string; boa: string }
  /** The size line under them. */
  size: string
  onSwitch: (id: string) => void
  onDuplicate: () => void
  /** False when the name was refused (nothing saved). */
  onRename: (name: string) => boolean
  onDelete: () => void
  onCompare: () => void
}

export default function PlanMenu({ variants, openId, busy, canDelete, invalid, areas, size, onSwitch, onDuplicate, onRename, onDelete, onCompare }: PlanMenuProps) {
  const t = useMessages(mu)
  const { stats, variants: tv } = useMessages(m)
  const open = variants.find((v) => v.id === openId) ?? null
  const [renaming, setRenaming] = useState(false)
  const renameRow = useRef<HTMLDivElement>(null)
  const off = busy || !open
  return (
    <Menu side="left" label={tv.aria}>
      <div className="vp-facts">
        <div><b>{areas.floor}</b><small>{stats.floor}</small></div>
        <div><b>{areas.stand}</b><small>{stats.stand}</small></div>
        <div><b>{areas.boa}</b><small>{stats.boa}</small></div>
      </div>
      <p className="vp-size">{size}</p>
      {invalid > 0 && <p className="vp-unread">{tv.unreadable(invalid)}</p>}
      <hr />
      {variants.length > 1 && (
        <>
          <ul className="vp-plans" aria-label={t.plan.switchTo}>
            {variants.map((v) => (
              <li key={v.id}>
                <MenuRow onClick={() => onSwitch(v.id)} disabled={busy} aria-current={v.id === openId ? 'true' : undefined}>
                  <span className="vp-menurow-name">{v.name}</span>
                  {v.id === openId && <Check {...ICON} />}
                </MenuRow>
              </li>
            ))}
          </ul>
          <hr />
        </>
      )}
      <div ref={renameRow}>
        {renaming && open ? (
          <Rename
            name={open.name}
            onRename={onRename}
            onDone={() => {
              setRenaming(false)
              setTimeout(() => renameRow.current?.querySelector('button')?.focus(), 0)
            }}
          />
        ) : (
          <MenuRow icon={<Pencil {...ICON} />} onClick={() => setRenaming(true)} disabled={off}>{t.plan.rename}</MenuRow>
        )}
      </div>
      <MenuRow icon={<Copy {...ICON} />} onClick={onDuplicate} disabled={off}>{t.plan.newCopy}</MenuRow>
      {variants.length > 1 && <MenuRow icon={<Columns2 {...ICON} />} onClick={onCompare}>{t.drawers.compare}</MenuRow>}
      {canDelete && <MenuRow icon={<Trash2 {...ICON} />} className="is-danger" onClick={onDelete} disabled={off}>{t.plan.delete}</MenuRow>}
    </Menu>
  )
}

/** Enter or leaving the field saves, Esc keeps the old name; a name that is refused stays in the field with the reason. */
function Rename({ name, onRename, onDone }: { name: string; onRename: (name: string) => boolean; onDone: () => void }) {
  const t = useMessages(mu).plan
  const tv = useMessages(m).variants
  const id = useId()
  const [draft, setDraft] = useState(name)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  // set when the edit has ended (saved or cancelled), so the blur that follows is ignored
  const ended = useRef(false)
  useEffect(() => input.current?.select(), [])

  function save() {
    if (ended.current) return
    if (!normalizePlanName(draft) || !onRename(draft)) {
      setError(tv.nameInvalid(MAX_PLAN_NAME))
      return
    }
    ended.current = true
    onDone()
  }
  return (
    <div className="vp-rename">
      <input
        ref={input}
        type="text"
        aria-label={tv.planName}
        value={draft}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? id : undefined}
        onChange={(e) => {
          setDraft(e.target.value)
          if (error) setError('')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            save()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            ended.current = true
            onDone()
          }
        }}
        onBlur={save}
      />
      <button type="button" className="vp-text" onClick={save}>{t.save}</button>
      {error && <p id={id} role="alert">{error}</p>}
    </div>
  )
}
