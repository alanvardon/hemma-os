import CentredDialog, { type DialogProps } from './CentredDialog'
import PanelShell from './PanelShell'

type Props = DialogProps & (
  | { variant?: 'dialog'; modal?: true }
  /** Beside the page on a computer, a sheet from below on a phone. */
  | {
    variant: 'panel'
    /** False for a panel that only explains something: the page stays usable
     *  beside it. On a phone every panel is modal. */
    modal?: boolean
    /** What the panel is about. When it changes while the panel is open, focus
     *  moves to the new title and later returns to what was pressed last. */
    contentKey?: string
  }
)

/** A tool's dialog: see CentredDialog. `variant="panel"` puts the same content in
 *  a panel; its title, body and buttons are written with PanelParts. */
export default function DialogShell(props: Props) {
  if (props.variant === 'panel') {
    const { variant: _variant, ...panel } = props
    return <PanelShell {...panel} />
  }
  const { variant: _variant, modal: _modal, ...dialog } = props
  return <CentredDialog {...dialog} />
}
