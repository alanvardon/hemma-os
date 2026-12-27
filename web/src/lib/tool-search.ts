// tool-search.ts — whether the tool search is open. Outside React, because it is
// mounted once in the app shell and opened from any page's top bar.
import type { ComponentType } from 'react'

let open = false
const listeners = new Set<() => void>()

function set(value: boolean): void {
  if (open === value) return
  open = value
  listeners.forEach((fn) => fn())
}

export const isToolSearchOpen = (): boolean => open
export const openToolSearch = (): void => set(true)
export const closeToolSearch = (): void => set(false)

export function subscribeToolSearch(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

// What it opens is a file of its own, so that the home page doesn't wait for it.
type SearchDialog = ComponentType<{ open: boolean; pathname: string }>
let dialog: SearchDialog | null = null

export const loadedToolSearchDialog = (): SearchDialog | null => dialog
export async function loadToolSearchDialog(): Promise<SearchDialog> {
  dialog ??= (await import('../components/ToolSearchDialog')).default
  return dialog
}
