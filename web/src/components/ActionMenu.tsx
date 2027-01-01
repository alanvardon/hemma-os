import { useRef, useState, type ReactNode } from 'react'
import { DropdownMenu } from 'radix-ui'
import type { LucideIcon } from 'lucide-react'
import type { Lang } from '../lib/i18n/lang'
import Icon from './Icon'

export interface MenuAction {
  id: string
  label: string
  /** A second, quieter line. */
  hint?: string
  icon?: LucideIcon
  /** As it is written on screen, such as `shortcutLabel('Z')`. */
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  /** The language of the label, when it isn't the page's. */
  lang?: Lang
  onSelect: () => void
}
export type MenuEntry = MenuAction | 'separator'

/** A button that opens a menu. `children` is what the button shows and `label` its name. */
export default function ActionMenu({ label, items, className, gap = 8, children }: {
  label: string
  items: readonly MenuEntry[]
  className?: string
  /** Pixels between the button and its menu. */
  gap?: number
  children: ReactNode
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const chosen = useRef<(() => void) | null>(null)
  // A menu in a sheet has to be in it too: a modal dialog covers the rest of the page.
  const [dialog, setDialog] = useState<HTMLElement | null>(null)
  return (
    // Not modal: Radix then locks the scroll of <body>, which lets go of a pinned top bar.
    <DropdownMenu.Root modal={false} onOpenChange={(open) => { if (open) setDialog(trigger.current?.closest('dialog') ?? null) }}>
      <DropdownMenu.Trigger ref={trigger} className={className} aria-label={label} title={label}>
        {children}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={dialog}>
        <DropdownMenu.Content
          className="action-menu"
          align="end"
          sideOffset={gap}
          collisionPadding={8}
          loop
          // An action waits until the menu is gone and focus is back on the button.
          // A panel it opens then returns focus there, and the menu can't take it back.
          onCloseAutoFocus={(event) => {
            const run = chosen.current
            chosen.current = null
            if (!run) return
            event.preventDefault()
            trigger.current?.focus({ preventScroll: true })
            run()
          }}
        >
          {items.map((item, i) => item === 'separator'
            ? <DropdownMenu.Separator key={`separator-${i}`} className="action-menu-line" />
            : (
              <DropdownMenu.Item
                key={item.id}
                className={item.danger ? 'action-menu-item is-danger' : 'action-menu-item'}
                disabled={item.disabled}
                textValue={item.label}
                onSelect={() => { chosen.current = item.onSelect }}
              >
                {item.icon && <Icon icon={item.icon} size={20} />}
                <span className="action-menu-text">
                  <span lang={item.lang}>{item.label}</span>
                  {item.hint && <small>{item.hint}</small>}
                </span>
                {item.shortcut && <kbd aria-hidden="true">{item.shortcut}</kbd>}
              </DropdownMenu.Item>
            ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
