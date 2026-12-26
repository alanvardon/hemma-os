// What can be open over the 3D view (plan 212): one thing at a time. A menu
// hangs under a corner, a tray rises over the dock, a drawer stands on the
// right (a sheet from below on a phone). The rules for what an opening or a
// click on an item does to the rest are here, pure; useOpen.ts holds the state.

export type MenuId = 'plan' | 'more'
export type TrayId = 'add' | 'finishes' | 'view'
export type DrawerId = 'problems' | 'list' | 'rules' | 'cost' | 'copies' | 'files' | 'site' | 'compare' | 'measure' | 'adjust'

export type OpenThing =
  | { kind: 'menu'; id: MenuId }
  | { kind: 'tray'; id: TrayId }
  | { kind: 'drawer'; id: DrawerId }
export type Open = OpenThing | null

/** The drawers that are about items: they stay when another item is picked. */
const ABOUT_ITEMS: ReadonlySet<DrawerId> = new Set(['adjust', 'list', 'rules'])
const aboutItems = (o: OpenThing) => o.kind === 'drawer' && ABOUT_ITEMS.has(o.id)

export const isOpen = (open: Open, thing: OpenThing): boolean => open?.kind === thing.kind && open.id === thing.id

/** Opening this keeps the item selected. The trays and the other drawers are about the whole house. */
export const keepsItem = (thing: OpenThing): boolean => thing.kind === 'menu' || aboutItems(thing)

/** What is still open after an item was picked, or let go (null). */
export function afterSelect(open: Open, itemId: string | null): Open {
  if (!open) return null
  if (itemId === null) return isOpen(open, { kind: 'drawer', id: 'adjust' }) ? null : open
  return aboutItems(open) ? open : null
}

/** The bar beside the selected item steps aside for everything but the list and Adjust. */
export const showsItemBar = (open: Open): boolean => !open || (open.kind === 'drawer' && (open.id === 'adjust' || open.id === 'list'))

/** A click on the 3D view closes menus and trays; a drawer stays beside it. */
export const closesOnView = (open: Open): boolean => !!open && open.kind !== 'drawer'
