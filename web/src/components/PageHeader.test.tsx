// @vitest-environment jsdom
// Plan 209 — on phones the back link's word and each button's word make way for
// the title, so their names must not depend on the word being visible.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { LanguageProvider } from './LanguageProvider'
import PageHeader from './PageHeader'
import type { Lang } from '../lib/i18n/lang'

const renderHeader = (lang: Lang) =>
  render(
    <LanguageProvider initial={lang}>
      <MemoryRouter>
        <PageHeader backTo="/bolanekoll" title="Bolånekoll" tagline="" />
      </MemoryRouter>
    </LanguageProvider>,
  )

describe('PageHeader back link', () => {
  it.each([
    ['sv', 'Till Hemma'],
    ['en', 'Back to Hemma'],
  ] as const)('is named in %s and keeps its word for wide screens', (lang, name) => {
    renderHeader(lang)
    const link = screen.getByRole('link', { name })
    expect(link.getAttribute('href')).toBe('/')
    expect(link.textContent).toBe('‹ Hemma')
    expect(link.querySelector('.hide-sm')?.textContent).toBe(' Hemma')
  })
})
