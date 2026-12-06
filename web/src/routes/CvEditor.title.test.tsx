// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { syncCoordinator } from '../lib/sync'
import CvEditor from './CvEditor'

// Without its own title the CV editor kept the previous route's tab title,
// in whatever language that route had set it.
describe('CvEditor tab title', () => {
  afterEach(() => vi.restoreAllMocks())

  function renderAt(lang: 'sv' | 'en') {
    vi.spyOn(syncCoordinator, 'getActiveIdentity').mockReturnValue(null)
    document.title = 'House calendar — Hemma·OS'
    const router = createMemoryRouter([{ path: '/cv/:id?', element: <CvEditor /> }], { initialEntries: ['/cv'] })
    render(<LanguageProvider initial={lang} enabled><RouterProvider router={router} /></LanguageProvider>)
  }

  it('sets a Swedish title in Swedish', () => {
    renderAt('sv')
    expect(document.title).toBe('CV-redigerare — Hemma·OS')
  })

  it('sets an English title in English', () => {
    renderAt('en')
    expect(document.title).toBe('CV editor — Hemma·OS')
  })
})
