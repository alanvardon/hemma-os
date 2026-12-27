// The Add tray (plan 212): the things you can put in the plan, grouped by what
// they are, and the way to the list of what is there already. A click puts the thing where it
// fits; with a mouse it can also be dragged into the room (usePlacing.ts).

import type { PointerEvent } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { ItemType } from '../../../lib/husplanen/plan'
import { typeLabel } from '../itemText'
import { mu } from '../menuMessages'
import { mt } from '../textMessages'
import ItemIcon from './icons'
import { ITEM_GROUPS } from './itemGroups'
import { Tray } from './Surface'

export default function AddTray({ count, onAdd, onGrab, onList }: { count: number; onAdd: (type: ItemType) => void; onGrab: (type: ItemType, e: PointerEvent) => void; onList: () => void }) {
  const t = useMessages(mu)
  const tt = useMessages(mt)
  return (
    <Tray label={t.dock.add} className="vp-add">
      <div className="vp-add-groups">
        {ITEM_GROUPS.map(({ id, types }) => (
          <div key={id} role="group" aria-label={t.add.groups[id]} data-cols={Math.ceil(types.length / 2)}>
            <h3>{t.add.groups[id]}</h3>
            <div>
              {types.map((type) => (
                <button key={type} type="button" className="vp-thing" onPointerDown={(e) => onGrab(type, e)} onClick={() => onAdd(type)}>
                  <ItemIcon type={type} />
                  {typeLabel(type, tt)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="vp-add-hint">{t.add.hint}</p>
      {count > 0 && <button type="button" className="vp-text" onClick={onList}>{t.add.seeAll(count)}</button>}
    </Tray>
  )
}
