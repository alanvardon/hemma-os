const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** A shortcut as it is written on screen: ⌘K, or Ctrl+K. */
export const shortcutLabel = (key: string): string => (isMac() ? '⌘' : 'Ctrl+') + key

/** Ctrl+K or Cmd+K: go to a tool. */
export const isSearchShortcut = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; key: string }) =>
  e.ctrlKey !== e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k'
