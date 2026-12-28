// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import RulesNotice from './RulesNotice'
import { LanguageProvider } from '../../components/LanguageProvider'
import { DEFAULT_CONSTANTS, type Constants } from '../../lib/calc'
import type { Lang } from '../../lib/i18n/lang'

// The statutory values in force until 31 March 2026.
const OLD: Constants = {
  ...DEFAULT_CONSTANTS,
  minDownPaymentPct: 15,
  amort: { ...DEFAULT_CONSTANTS.amort, incomeSurchargePct: 1 },
}

const COPY = {
  sv: {
    title: 'Räknar med regler från före 1 april 2026',
    deposit: 'Lägsta kontantinsats vid köp är nu 10\u00a0% (var 15\u00a0%).',
    surcharge: 'Tillägget på 1\u00a0procentenhet över 4,5\u00a0× inkomsten är avskaffat för nya lån.',
    button: 'Uppdatera till dagens regler',
  },
  en: {
    title: 'Uses the rules from before 1 April 2026',
    deposit: 'The minimum deposit for a purchase is now 10% (was 15%).',
    surcharge: 'The extra 1 percentage point above 4.5× income is abolished for new loans.',
    button: 'Update to today’s rules',
  },
} as const

const renderNotice = (constants: Constants, lang: Lang = 'sv', onUpdate = vi.fn()) => {
  const view = render(<LanguageProvider initial={lang}><RulesNotice constants={constants} onUpdate={onUpdate} /></LanguageProvider>)
  return { ...view, onUpdate }
}

describe.each(['sv', 'en'] as const)('RulesNotice (%s)', (lang) => {
  const copy = COPY[lang]

  it('shows one line per outdated rule in a note', () => {
    renderNotice(OLD, lang)
    const note = screen.getByRole('note', { name: copy.title })
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([copy.deposit, copy.surcharge])
    expect(note).toHaveTextContent(copy.title)
    expect(screen.getByRole('button', { name: copy.button })).toBeInTheDocument()
  })

  it('shows only the deposit line when only the deposit is old', () => {
    renderNotice({ ...DEFAULT_CONSTANTS, minDownPaymentPct: 15 }, lang)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([copy.deposit])
  })

  it('shows only the surcharge line when only the surcharge is old', () => {
    renderNotice({ ...OLD, minDownPaymentPct: 10 }, lang)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([copy.surcharge])
  })

  it('renders nothing for today’s rules', () => {
    const { container } = renderNotice(DEFAULT_CONSTANTS, lang)
    expect(container).toBeEmptyDOMElement()
  })

  it('calls onUpdate from a click and from the keyboard', async () => {
    const user = userEvent.setup()
    const { onUpdate } = renderNotice(OLD, lang)
    const button = screen.getByRole('button', { name: copy.button })
    await user.click(button)
    expect(onUpdate).toHaveBeenCalledTimes(1)
    button.blur()
    await user.tab()
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onUpdate).toHaveBeenCalledTimes(3)
  })
})
