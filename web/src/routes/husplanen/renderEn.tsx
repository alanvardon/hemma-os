// Test helper (plan 156): Husplanen's existing component tests assert the
// English copy, so they render inside <LanguageProvider initial="en"> (the
// context default is Swedish). Drop-in for Testing Library's `render`.
import { render as rtlRender, type RenderOptions } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { LanguageProvider } from '../../components/LanguageProvider'

const En = ({ children }: { children: ReactNode }) => <LanguageProvider initial="en">{children}</LanguageProvider>

export const render = (ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) => rtlRender(ui, { wrapper: En, ...options })
