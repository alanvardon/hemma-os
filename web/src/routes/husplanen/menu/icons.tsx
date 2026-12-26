// The things you can put in the plan, drawn as small line pictures (plan 212).
// Every other icon in the menus is a lucide one.

import type { ItemType } from '../../../lib/husplanen/plan'

const PATHS: Record<ItemType, string> = {
  skylight: 'M3 34L30 7l11 11M12.500 24.500l8-8 5 5-8 8zM16.500 20.500l5 5',
  wall: 'M4 8h36v30H27V18H17v20H4z',
  storage: 'M4 38V26L24 6h16v32zM14 38V22h16v16M22 22v16M19.500 30h.01M24.500 30h.01',
  closet: 'M4 38V28L26 6h14v32zM26 6v32M30 24h.01M4 28h22',
  curved: 'M6 40V22h12v18M6 28h12M6 34h12M6 22L18 10h22v12H18M24 10v12M30 10v12M36 10v12M18 22V10M6 22h12',
  spiral: 'M22 6v13.500M38 22H24.500M22 38V24.500M6 22h13.500M33.300 10.700l-9.500 9.500M33.300 33.300l-9.500-9.500M10.700 33.300l9.500-9.500M6 22a16 16 0 1032 0a16 16 0 10-32 0M19.500 22a2.500 2.500 0 105 0a2.500 2.500 0 10-5 0',
  stairs: 'M4 38h7v-6h7v-6h7v-6h7v-6h8M4 28L30 5',
  bed: 'M4 38V12M40 38V24M4 33h36M4 24h36M8 24v-5h11v5',
  wardrobe: 'M9 5h26v31H9zM22 5v31M19 20v3M25 20v3M12 36v3M32 36v3',
  desk: 'M4 14h36M7 14v24M37 14v24M24 14v9h13',
  sofa: 'M9 21v-8h26v8M4 20h6v7h24v-7h6v14H4zM22 13v14M8 34v4M36 34v4',
  dresser: 'M6 10h32v24H6zM6 18h32M6 26h32M20 14h4M20 22h4M20 30h4M9 34v4M35 34v4',
  nightstand: 'M11 16h22v12H11zM20 22h4M13 28v10M31 28v10M22 16v-4M17 12l2-6h6l2 6z',
  rug: 'M7 12h30v20H7zM11 16h22v12H11zM4 14h3M4 19h3M4 25h3M4 30h3M37 14h3M37 19h3M37 25h3M37 30h3',
}

export default function ItemIcon({ type, size = 44, stroke = 1.3 }: { type: ItemType; size?: number; stroke?: number }) {
  return (
    <svg className="vp-item-icon" width={size} height={size} viewBox="0 0 44 44" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[type]} />
    </svg>
  )
}
