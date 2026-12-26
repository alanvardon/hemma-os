// @vitest-environment jsdom
// Plan 207. The year and date are props, so nothing here depends on today.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import YearlyFiguresNotice from './YearlyFiguresNotice'
import { LanguageProvider } from './LanguageProvider'
import type { Lang } from '../lib/i18n/lang'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('../lib/yearly-figures.json', () => import('../lib/__fixtures__/yearly-figures/committed-2026-12-25.json'))

const renderIn = (lang: Lang, notice: ReactElement) => render(<LanguageProvider initial={lang}>{notice}</LanguageProvider>)
/** Visible text with the non-breaking spaces read as ordinary ones. */
const lines = () => screen.queryAllByRole('listitem').map((li) => li.querySelector('p')!.textContent!.replace(/\u00a0/g, ' '))

const COPY = {
  sv: {
    title: 'Årliga belopp',
    allowance: 'Du räknar med 2026 års gränsbelopp, 322 400 kr. För 2027 är det 333 600 kr.',
    cap: 'Du räknar med 2026 års takbelopp för fastighetsavgiften, 10 425 kr. För 2027 är det 10 824 kr.',
    update: 'Uppdatera till 2027',
    missing: '2028 års belopp är inte inlagda än. Vi räknar med 2027 års.',
    rate: 'Du räknar med räntan 3,2 %, som gällde 1 september 2025 till 31 augusti 2026. Den senaste är 4,1 % från 1 september 2026.',
    threshold: 'Du räknar med inkomstgränsen £26 065, som gällde 6 april 2025 till 5 april 2026. Den senaste är £26 900 från 6 april 2026. Jämför med ditt senaste brev från SLC. Beloppet där kan vara ett annat.',
    start: 'Prognosen räknar från 2026. Nu är det 2027. Kontrollera också att skulden stämmer.',
    buttons: ['Uppdatera räntan till 4,1 %', 'Uppdatera gränsen till £26 900', 'Räkna från 2027'],
    missingPlan1: 'Nya uppgifter för Plan 1 är inte inlagda än. Vi räknar med de senast kända.',
  },
  en: {
    title: 'Yearly figures',
    allowance: 'You are using the 2026 dividend allowance (gränsbelopp), 322 400 kr. For 2027 it is 333 600 kr.',
    cap: 'You are using the 2026 property fee (fastighetsavgift) cap, 10 425 kr. For 2027 it is 10 824 kr.',
    update: 'Update to 2027',
    missing: 'The 2028 amounts have not been added yet. We use the 2027 amounts.',
    rate: 'You are using the 3,2% interest rate, which applied 1 September 2025 to 31 August 2026. The latest is 4,1% from 1 September 2026.',
    threshold: 'You are using the £26 065 threshold, which applied 6 April 2025 to 5 April 2026. The latest is £26 900 from 6 April 2026. Check it against your latest letter from SLC. The amount there can differ.',
    start: 'The forecast starts in 2026. It is now 2027. Also check that the balance is right.',
    buttons: ['Update the rate to 4,1%', 'Update the threshold to £26 900', 'Start from 2027'],
    missingPlan1: 'New Plan 1 figures have not been added yet. We use the latest known ones.',
  },
} as const

describe.each(['sv', 'en'] as const)('YearlyFiguresNotice (%s)', (lang) => {
  const copy = COPY[lang]
  const allowance = (year: number, dividendAllowance: number, onUpdate = vi.fn()) =>
    <YearlyFiguresNotice tool="contracting" year={year} dividendAllowance={dividendAllowance} onUpdate={onUpdate} />

  it('names a 2026 dividend allowance in 2027 and updates it from the button', async () => {
    const onUpdate = vi.fn()
    renderIn(lang, allowance(2027, 322_400, onUpdate))
    expect(screen.getByRole('note', { name: copy.title })).toBeInTheDocument()
    expect(lines()).toEqual([copy.allowance])
    expect(onUpdate).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: copy.update }))
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith(333_600)
  })

  it.each([
    ['a value the user chose', 2027, 300_000],
    ['the current value', 2027, 333_600],
    ['the value of the year in use', 2026, 322_400],
  ])('shows nothing for %s', (_, year, value) => {
    const { container } = renderIn(lang, allowance(year, value))
    expect(container).toBeEmptyDOMElement()
  })

  it('says that 2028 is not added yet, without a button', () => {
    renderIn(lang, <YearlyFiguresNotice tool="salarySacrifice" year={2028} />)
    expect(screen.getByRole('note')).toHaveTextContent(copy.missing)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows nothing for a known year in a tool that saves no official figure', () => {
    const { container } = renderIn(lang, <YearlyFiguresNotice tool="salarySacrifice" year={2027} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('names the property fee cap and updates it', async () => {
    const onUpdate = vi.fn()
    renderIn(lang, <YearlyFiguresNotice tool="housing" year={2027} fastighetsavgiftCap={10_425} onUpdate={onUpdate} />)
    expect(lines()).toEqual([copy.cap])
    await userEvent.click(screen.getByRole('button', { name: copy.update }))
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith(10_824)
  })

  const loan = (today: string, interest_rate: number, se_threshold_gbp: number, current_year: number, onUpdate = vi.fn()) =>
    <YearlyFiguresNotice tool="studentLoan" today={today} saved={{ interest_rate, se_threshold_gbp, current_year }} onUpdate={onUpdate} />

  it('lists each outdated student loan figure with its own button', async () => {
    const onUpdate = vi.fn()
    renderIn(lang, loan('2027-01-02', 3.2, 26_065, 2026, onUpdate))
    expect(lines()).toEqual([copy.rate, copy.threshold, copy.start])
    // The names hold non-breaking spaces: match any whitespace.
    for (const name of copy.buttons) await userEvent.click(screen.getByRole('button', { name: new RegExp(`^${name.replace(/ /g, '\\s')}$`) }))
    expect(onUpdate.mock.calls).toEqual([[{ interest_rate: 4.1 }], [{ se_threshold_gbp: 26_900 }], [{ current_year: 2027 }]])
  })

  it('shows nothing for chosen or current student loan values', () => {
    const { container } = renderIn(lang, loan('2026-12-25', 4.25, 25_000, 2026))
    expect(container).toBeEmptyDOMElement()
  })

  it('says when the last Plan 1 period has ended', () => {
    renderIn(lang, loan('2999-01-01', 5, 25_000, 2999))
    expect(screen.getByRole('note')).toHaveTextContent(copy.missingPlan1)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
