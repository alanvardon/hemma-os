// The words over each shot of the tour (lib/husplanen/tour.ts): a title and a
// line of facts about the plan.

import type { Geometry } from '../../../lib/husplanen/attic'
import type { PlanV2 } from '../../../lib/husplanen/plan'
import type { Shot } from '../../../lib/husplanen/tour'
import { fmt } from '../fmt'
import { describeItem } from '../itemText'
import type { MenuMessages } from '../menuMessages'
import type { TextMessages } from '../textMessages'

export function shotText({ id, about: a }: Shot, planName: string, geo: Geometry, plan: PlanV2, t: MenuMessages, tt: TextMessages): { title: string; sub: string } {
  const one = (n = 0) => fmt(n, 1)
  const room = a.boa === undefined ? '' : t.list.roomArea(one(a.boa), one(a.stand))
  switch (id) {
    case 'house':
      return { title: planName, sub: t.show.under(one(a.area)) }
    case 'bedroom':
      return { title: t.show.bedroom, sub: room }
    case 'room':
      return { title: a.room ? t.list.room(a.room) : t.show.room, sub: room }
    case 'windows':
      return { title: t.show.windows(a.count ?? 0), sub: t.show.windowCount(a.count ?? 0, a.size?.replace('×', ' × ')) }
    case 'stairs': {
      const it = plan.items.find((i) => i.id === a.itemId)
      const text = it ? describeItem(geo, plan, it, tt) : ''
      return { title: t.show.stairs, sub: text.charAt(0).toUpperCase() + text.slice(1) }
    }
    case 'evening':
      return { title: t.show.evening, sub: t.show.lamps }
    case 'above':
      return { title: t.show.above, sub: t.show.size(one(a.length), one(a.width)) }
  }
}
