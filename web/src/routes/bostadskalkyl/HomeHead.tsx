import { ChevronDown, House as HomeIcon, SlidersHorizontal } from 'lucide-react'
import ActionMenu from '../../components/ActionMenu'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import type { Scenario } from '../../lib/storage'
import { m } from '../Bostadskalkyl.messages'

/** Which home this is, whether it is saved, and the ways to another. */
export default function HomeHead({ scenario, others, hasDraft, saving, onRename, onOpen, onFigures, onSave }: {
  /** null for the draft. */
  scenario: Scenario | null
  others: readonly Scenario[]
  hasDraft: boolean
  saving: boolean
  onRename: (name: string) => void
  onOpen: (home: string) => void
  onFigures: () => void
  onSave: () => void
}) {
  const messages = useMessages(m)
  const t = messages.home
  const elsewhere = [
    ...others.map(({ id, name }) => ({ id, label: name.trim() || messages.untitled })),
    ...(scenario && hasDraft ? [{ id: 'new', label: messages.draft, hint: messages.compare.unsaved }] : []),
  ]
  return (
    <section className="bo-head">
      <div className="bo-head-name">
        <div>
          {scenario ? (
            <input className="bo-name" type="text" autoComplete="off" value={scenario.name} placeholder={messages.untitled} aria-label={t.name}
              onChange={(event) => onRename(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
          ) : <h2>{messages.draft}</h2>}
          {elsewhere.length > 0 && (
            <ActionMenu label={t.switch} className="icon-button" items={elsewhere.map((one) => ({ ...one, icon: HomeIcon, onSelect: () => onOpen(one.id) }))}>
              <Icon icon={ChevronDown} size={20} />
            </ActionMenu>
          )}
        </div>
        <p className={'bo-saved' + (scenario && saving ? ' is-saving' : '')} role="status">{!scenario ? t.draft : saving ? t.saving : t.saved}</p>
      </div>
      <div className="bo-head-actions">
        <button type="button" className="btn-quiet" aria-haspopup="dialog" onClick={onFigures}><Icon icon={SlidersHorizontal} size={18} />{t.figures}</button>
        {!scenario && <button type="button" className="btn-go" aria-haspopup="dialog" onClick={onSave}>{t.save}</button>}
      </div>
    </section>
  )
}
