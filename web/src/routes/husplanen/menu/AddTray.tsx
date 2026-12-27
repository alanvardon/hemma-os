// The Add tray (plan 212): the things you can put in the plan, grouped by what
// they are, and the way to the list of what is there already.

import { useMessages } from '../../../components/LanguageProvider'
import type { ItemType } from '../../../lib/husplanen/plan'
import { typeLabel } from '../itemText'
import { mu } from '../menuMessages'
import { mt } from '../textMessages'
import ItemIcon from './icons'
import { ITEM_GROUPS } from './itemGroups'
import { Tray } from './Surface'

export default function AddTray({ count, onAdd, onList }: { count: number; onAdd: (type: ItemType) => void; onList: () => void }) {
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
                <button key={type} type="button" className="vp-thing" onClick={() => onAdd(type)}>
                  <ItemIcon type={type} />
                  {typeLabel(type, tt)}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {count > 0 && <button type="button" className="vp-text" onClick={onList}>{t.add.seeAll(count)}</button>}
    </Tray>
  )
}
