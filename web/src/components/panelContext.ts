import { createContext } from 'react'

/** What PanelShell gives the title row inside it. */
export const PanelContext = createContext<{ titleId?: string; onClose?: () => void }>({})
