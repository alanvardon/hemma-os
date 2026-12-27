import { useContext, type ReactNode } from 'react'
import { X } from 'lucide-react'
import Icon from './Icon'
import { useMessages } from './LanguageProvider'
import { m } from './messages'
import { PanelContext } from './panelContext'

// The three parts of every panel (`<DialogShell variant="panel">`), so that they
// all look alike. Directly inside the panel, or inside one <form> in it:
//
//   <PanelHeader title="…" />
//   <PanelBody>…</PanelBody>
//   <PanelFooter start={<button>Ta bort</button>}>…</PanelFooter>

/** The title names the panel. The row is also what a sheet is dragged down by. */
export function PanelHeader({ title }: { title: ReactNode }) {
  const t = useMessages(m).common
  const { titleId, onClose } = useContext(PanelContext)
  return (
    <div className="panel-head">
      <h3 className="dialog-title panel-title" id={titleId} tabIndex={-1}>{title}</h3>
      <button type="button" className="icon-button" aria-label={t.close} title={t.close} onClick={onClose}>
        <Icon icon={X} size={20} />
      </button>
    </div>
  )
}

/** The part that scrolls. */
export function PanelBody({ children }: { children: ReactNode }) {
  return <div className="panel-body">{children}</div>
}

/** The buttons, always in view. `start` is for the one that is kept apart, such as Delete. */
export function PanelFooter({ start, children }: { start?: ReactNode; children?: ReactNode }) {
  return (
    <div className="panel-foot">
      {start && <div className="panel-foot-start">{start}</div>}
      {children}
    </div>
  )
}
