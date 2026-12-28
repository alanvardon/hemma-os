import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, CircleHelp, type LucideIcon } from 'lucide-react'
import Collapse from './Collapse'
import DialogShell from './DialogShell'
import { m } from './Explain.messages'
import Icon from './Icon'
import { useMessages } from './LanguageProvider'
import { PanelBody, PanelHeader } from './PanelParts'

// How a tool explains itself. The page hides Lead and Why when the user has turned
// the explanations off (useExplanations); the guide can always be opened.

/** What a view is for, in a line or two. */
export function Lead({ children, onGuide }: { children: ReactNode; onGuide: () => void }) {
  const t = useMessages(m)
  return (
    <section className="view-lead">
      <p>{children} <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onGuide}>{t.more}</button></p>
    </section>
  )
}

/** How a figure is worked out, with the real figures. Folds out. */
export function Why({ text, rows }: { text: string; rows: { label: string; value: ReactNode; total?: boolean }[] }) {
  const t = useMessages(m)
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="view-why">
      <button type="button" className="view-why-button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <Icon icon={CircleHelp} size={18} />{t.why}<Icon icon={ChevronDown} size={18} className="view-why-chevron" />
      </button>
      <Collapse open={open}>
        <div id={id} className="view-why-body">
          <p>{text}</p>
          <dl className="sum">
            {rows.map((row) => (
              <div key={row.label} className={'sum-row' + (row.total ? ' is-total' : '')}><dt>{row.label}</dt><dd>{row.value}</dd></div>
            ))}
          </dl>
        </div>
      </Collapse>
    </div>
  )
}

/** The whole tool, step by step. */
export function GuidePanel({ open, onClose, title, steps, className }: {
  open: boolean
  onClose: () => void
  title: string
  steps: readonly (readonly [icon: LucideIcon, title: string, text: string])[]
  className?: string
}) {
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose} className={className}>
      <PanelHeader title={title} />
      <PanelBody>
        <ol className="view-guide">
          {steps.map(([icon, name, text]) => (
            <li key={name}>
              <span className="view-round" aria-hidden="true"><Icon icon={icon} size={20} /></span>
              <div><b>{name}</b><p>{text}</p></div>
            </li>
          ))}
        </ol>
      </PanelBody>
    </DialogShell>
  )
}

/** Drawn when it appears: something is finished. */
export function DoneMark() {
  return (
    <svg className="done-mark" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="29" pathLength="1" /><path d="M19 33l9 9 17-19" pathLength="1" />
    </svg>
  )
}
