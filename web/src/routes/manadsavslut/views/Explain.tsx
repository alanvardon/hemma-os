import { useId, useState, type ReactNode } from 'react'
import { ArrowLeftRight, Check, ChevronDown, CircleHelp, Landmark, Lock } from 'lucide-react'
import Collapse from '../../../components/Collapse'
import DialogShell from '../../../components/DialogShell'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import { PanelBody, PanelHeader } from '../../../components/PanelParts'
import { vm } from './messages'

/** What a view is for, in a line or two. */
export function Lead({ children, onGuide }: { children: ReactNode; onGuide: () => void }) {
  const t = useMessages(vm).lead
  return (
    <section className="ma-lead">
      <p>{children} <button type="button" className="link-btn" aria-haspopup="dialog" onClick={onGuide}>{t.more}</button></p>
    </section>
  )
}

/** How a figure is worked out, with the real figures. Folds out. */
export function Why({ text, rows }: { text: string; rows: { label: string; value: ReactNode; total?: boolean }[] }) {
  const t = useMessages(vm).why
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="ma-why">
      <button type="button" className="ma-why-button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <Icon icon={CircleHelp} size={18} />{t.ask}<Icon icon={ChevronDown} size={18} className="ma-why-chevron" />
      </button>
      <Collapse open={open}>
        <div id={id} className="ma-why-body">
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

export function GuidePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useMessages(vm).guide
  const steps = [
    [Landmark, t.bank, t.bankText], [Lock, t.private, t.privateText], [ArrowLeftRight, t.sort, t.sortText], [Check, t.settle, t.settleText],
  ] as const
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose} className="ma-dialog">
      <PanelHeader title={t.title} />
      <PanelBody>
        <ol className="ma-guide">
          {steps.map(([icon, title, text]) => (
            <li key={title}>
              <span className="ma-round" aria-hidden="true"><Icon icon={icon} size={20} /></span>
              <div><b>{title}</b><p>{text}</p></div>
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
    <svg className="ma-done-mark" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="29" pathLength="1" /><path d="M19 33l9 9 17-19" pathLength="1" />
    </svg>
  )
}
