// The four kinds of things in a plan, in the order the menus show them.

import type { ItemType } from '../../../lib/husplanen/plan'

export type ItemGroupId = 'furniture' | 'walls' | 'stairs' | 'windows'

const GROUP_OF: Record<ItemType, ItemGroupId> = {
  bed: 'furniture', wardrobe: 'furniture', desk: 'furniture', sofa: 'furniture', dresser: 'furniture', nightstand: 'furniture', rug: 'furniture',
  wall: 'walls', storage: 'walls', closet: 'walls',
  curved: 'stairs', spiral: 'stairs', stairs: 'stairs',
  skylight: 'windows',
}

const IDS: readonly ItemGroupId[] = ['furniture', 'walls', 'stairs', 'windows']

export const groupOf = (type: ItemType): ItemGroupId => GROUP_OF[type]

export const ITEM_GROUPS: readonly { id: ItemGroupId; types: readonly ItemType[] }[] = IDS.map((id) => ({
  id,
  types: (Object.keys(GROUP_OF) as ItemType[]).filter((type) => GROUP_OF[type] === id),
}))
