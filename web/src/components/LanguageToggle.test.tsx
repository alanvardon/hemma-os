// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import PageHeader from './PageHeader'
import { LanguageProvider } from './LanguageProvider'
import { LANGUAGE_SWITCH_ENABLED } from '../lib/i18n/lang'

const SV_LABEL = 'Språk: svenska. Byt till engelska'
const EN_LABEL = 'Language: English. Switch to Swedish'

function header() {
  return (
    <MemoryRouter>
      <PageHeader backTo="/bolanekoll" title="Titel" tagline="Rad" saveVisible />
    </MemoryRouter>
  )
}

beforeEach(() => {
  localStorage.clear()
  document.documentElement.lang = 'sv'
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('LanguageToggle in PageHeader', () => {
  it('switches the visible copy, the html lang and the stored choice', async () => {
    localStorage.setItem('hemma_lang', 'sv')
    render(<LanguageProvider enabled>{header()}</LanguageProvider>)

    expect(screen.getByText('Sparat ✓')).toBeTruthy()
    const toggle = screen.getByRole('button', { name: SV_LABEL })
    expect(toggle.textContent).toBe('SV')
    expect(document.documentElement.lang).toBe('sv')

    await userEvent.click(toggle)
    expect(screen.getByText('Saved ✓')).toBeTruthy()
    expect(screen.queryByText('Sparat ✓')).toBeNull()
    expect(screen.getByRole('button', { name: EN_LABEL }).textContent).toBe('EN')
    expect(document.documentElement.lang).toBe('en')
    expect(localStorage.getItem('hemma_lang')).toBe('en')

    await userEvent.click(screen.getByRole('button', { name: EN_LABEL }))
    expect(screen.getByText('Sparat ✓')).toBeTruthy()
    expect(document.documentElement.lang).toBe('sv')
    expect(localStorage.getItem('hemma_lang')).toBe('sv')
  })

  it('follows the browser language on a first visit (jsdom is en-US)', () => {
    render(<LanguageProvider enabled>{header()}</LanguageProvider>)
    expect(screen.getByRole('button', { name: EN_LABEL })).toBeTruthy()
    expect(document.documentElement.lang).toBe('en')
  })

  it('survives a throwing localStorage and falls back to Swedish', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-DE'])

    render(<LanguageProvider enabled>{header()}</LanguageProvider>)
    expect(screen.getByRole('button', { name: SV_LABEL })).toBeTruthy()
    expect(screen.getByText('Sparat ✓')).toBeTruthy()
    expect(document.documentElement.lang).toBe('sv')

    // Switching still works in memory even though nothing can be stored.
    await userEvent.click(screen.getByRole('button', { name: SV_LABEL }))
    expect(screen.getByText('Saved ✓')).toBeTruthy()
  })

  it('renders Swedish without a provider (the context default)', () => {
    render(header())
    expect(screen.getByText('Sparat ✓')).toBeTruthy()
  })
})

describe('language switch parked (flag off)', () => {
  it('ships switched on now that every route is translated', () => {
    expect(LANGUAGE_SWITCH_ENABLED).toBe(true)
  })

  it('hides the toggle and forces Swedish despite a stored en and en-US browser', () => {
    localStorage.setItem('hemma_lang', 'en')
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US'])
    render(<LanguageProvider enabled={false}>{header()}</LanguageProvider>)

    expect(screen.queryByRole('button', { name: SV_LABEL })).toBeNull()
    expect(screen.queryByRole('button', { name: EN_LABEL })).toBeNull()
    expect(screen.getByText('Sparat ✓')).toBeTruthy()
    expect(document.documentElement.lang).toBe('sv')
    // The stored choice is kept for when the flag flips.
    expect(localStorage.getItem('hemma_lang')).toBe('en')
  })

  it('still honours an explicit initial language (tests pin one) and keeps the toggle hidden', () => {
    render(<LanguageProvider enabled={false} initial="en">{header()}</LanguageProvider>)

    expect(screen.getByText('Saved ✓')).toBeTruthy()
    expect(document.documentElement.lang).toBe('en')
    expect(screen.queryByRole('button', { name: EN_LABEL })).toBeNull()
  })

  it('renders no toggle at all by default (no provider)', () => {
    render(header())
    expect(screen.queryByRole('button', { name: SV_LABEL })).toBeNull()
  })
})
