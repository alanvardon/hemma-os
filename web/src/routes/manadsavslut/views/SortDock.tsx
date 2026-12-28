import FigureChange from '../../../components/FigureChange'
import { useMessages } from '../../../components/LanguageProvider'
import type { Person, Transfer } from '../../../lib/manadsavslut'
import { fmtMoney, M } from '../shared'
import { vm } from './messages'

export interface SortCount { shared: number; own: number; there: number; later: number; left: number }

/** What the choices add up to, and the button that saves them. Nothing counts before that. */
export default function SortDock({ count, after, nameOf, busy, onAdd }: {
  count: SortCount
  /** Who owes whom when these are added. */
  after: Transfer
  nameOf: (p: Person) => string
  busy: boolean
  onAdd: () => void
}) {
  const s = useMessages(vm).sort
  const ready = count.shared + count.own + count.there + count.later
  const parts = [
    count.shared && s.countShared(count.shared), count.own && s.countOwn(count.own), count.there && s.countThere(count.there), count.later && s.countLater(count.later),
  ].filter(Boolean).join(' · ')
  return (
    <div className="ma-dock" role="group" aria-label={s.dock}>
      <div className="ma-dock-count">
        <p>{parts || s.countNone}{count.left > 0 && <> · <b>{s.countLeft(count.left)}</b></>}</p>
        <span className="ma-meter" aria-hidden="true">
          {([['shared', count.shared], ['own', count.own + count.there], ['later', count.later], ['left', count.left]] as const).map(([kind, n]) => <i key={kind} data-kind={kind} style={{ flexGrow: n, marginLeft: n ? 0 : -2 }} />)}
        </span>
      </div>
      <div className="ma-dock-sum">
        <p>{after.from && after.to && after.amount > 0 ? s.willOwe(nameOf(after.from), nameOf(after.to)) : s.willBeEven}</p>
        <p className="ma-dock-figure" data-dock-figure="">{M(after.amount)}<FigureChange value={after.amount} format={fmtMoney} /></p>
      </div>
      <button type="button" className="btn-go" disabled={!ready || busy} aria-busy={busy} onClick={onAdd}>{ready ? s.add(ready) : s.addNone}</button>
    </div>
  )
}
