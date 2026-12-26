// "In the plan" (plan 212): everything in the plan by kind, with its problems,
// and the rooms the partition walls make. A row selects its thing in 3D.

import { useMessages } from '../../../components/LanguageProvider'
import { cm, type Geometry } from '../../../lib/husplanen/attic'
import { furnitureChecks } from '../../../lib/husplanen/items'
import { isFurniture } from '../../../lib/husplanen/placement'
import type { Item, PlanV2 } from '../../../lib/husplanen/plan'
import type { Zones } from '../../../lib/husplanen/zones'
import { fmt } from '../fmt'
import { describeItem, typeLabel } from '../itemText'
import { mu, type MenuMessages } from '../menuMessages'
import { mt, type TextMessages } from '../textMessages'
import ItemIcon from './icons'
import { groupOf, ITEM_GROUPS } from './itemGroups'

/** What tells one thing from another of its kind: its size, and which side it stands on when there are several. */
function about(geo: Geometry, plan: PlanV2, it: Item, t: MenuMessages['list'], tt: TextMessages): string {
  if (it.type === 'skylight') return `${it.size.replace('×', ' × ')} cm, ${it.slope === 'N' ? t.roofNorth : t.roofSouth}, ${t.gap(it.bay + 1)}`
  if (it.type === 'wall') return it.door ? t.doorway : ''
  if (!isFurniture(it)) return describeItem(geo, plan, it, tt)
  const { w, d } = furnitureChecks(it)
  const twin = plan.items.some((o) => o !== it && o.type === it.type)
  return t.size(cm(w), cm(d)) + (twin ? `, ${it.z < 0 ? t.north : t.south}` : '')
}

export default function ListDrawer({ geo, plan, zones, problems, selectedId, onSelect, onAdd }: {
  geo: Geometry
  plan: PlanV2
  zones: Zones
  /** How many problems each item has, by id. */
  problems: ReadonlyMap<string, number>
  selectedId: string | null
  onSelect: (id: string) => void
  onAdd: () => void
}) {
  const t = useMessages(mu)
  const tt = useMessages(mt)
  const area = (n: number) => fmt(n * zones.cellArea, 1)
  return (
    <div className="vp-list">
      {plan.items.length === 0 && (
        <>
          <p>{t.list.empty}</p>
          <button type="button" className="vp-pill is-go" onClick={onAdd}>{t.list.addFirst}</button>
        </>
      )}
      {ITEM_GROUPS.map(({ id }) => {
        const items = plan.items.filter((it) => groupOf(it.type) === id)
        if (!items.length) return null
        return (
          <section key={id} aria-label={t.list.kinds[id]}>
            <h3>{t.list.kinds[id]}</h3>
            <ul>
              {items.map((it) => {
                const n = problems.get(it.id) ?? 0
                const text = about(geo, plan, it, t.list, tt)
                return (
                  <li key={it.id}>
                    <button type="button" className="vp-listrow" aria-current={it.id === selectedId ? 'true' : undefined} onClick={() => onSelect(it.id)}>
                      <ItemIcon type={it.type} size={30} stroke={1.6} />
                      <span>
                        {typeLabel(it.type, tt)}
                        {text && <small>{text}</small>}
                      </span>
                      {n > 0 && <em>{t.bar.problems(n)}</em>}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
      {zones.segs.length > 1 && (
        <section aria-label={t.list.rooms}>
          <h3>{t.list.rooms}</h3>
          <dl>
            {zones.segs.map((s, i) => (
              <div key={i}>
                <dt>{t.list.room(i + 1)}</dt>
                <dd>{t.list.roomArea(area(s.boa), area(s.stand))}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  )
}
