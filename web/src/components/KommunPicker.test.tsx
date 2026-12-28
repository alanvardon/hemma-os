// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import KommunPicker from './KommunPicker'
import { LanguageProvider } from './LanguageProvider'

// Frozen: next year's rates must not change these tests.
vi.mock('../lib/municipal-tax.json', () => ({ default: { kommuner: {
  '0160': { name: 'Täby', tax: { 2026: 29.5, 2027: 29.5 } },
  '0180': { name: 'Stockholm', tax: { 2026: 30.55, 2027: 30.5 } },
  '1480': { name: 'Göteborg', tax: { 2026: 32.6, 2027: 32.6 } },
  '2425': { name: 'Dorotea', tax: { 2026: 35.65, 2027: 35.65 } },
} } }))

const user = userEvent.setup({ delay: null })
const show = (props: Partial<Parameters<typeof KommunPicker>[0]> = {}) => {
  const onPick = vi.fn()
  render(<LanguageProvider initial="sv"><KommunPicker kommun={undefined} ratePct={32.38} year={2026} onPick={onPick} {...props} /></LanguageProvider>)
  return onPick
}
const field = () => screen.getByRole<HTMLInputElement>('combobox', { name: 'Din kommun' })
const names = () => screen.queryAllByRole('option').map((option) => option.querySelector('span')!.textContent)
const about = () => document.getElementById(field().getAttribute('aria-describedby')!)!.textContent!.replace(/\s/g, ' ')

it('lists every kommun with its tax, and a press takes one', async () => {
  const onPick = show()
  expect(names()).toEqual([])
  await user.click(field())
  expect(names()).toEqual(['Dorotea', 'Göteborg', 'Stockholm', 'Täby'])
  await user.click(within(screen.getByRole('option', { name: /Göteborg/ })).getByText(/32,6/))
  expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: '1480', ratePct: 32.6 }))
})

it('is worked with the keyboard, and Escape closes only the list', async () => {
  const onPick = show({ kommun: '0180', ratePct: 30.55 })
  const outside = vi.fn((event: KeyboardEvent) => event.defaultPrevented)
  window.addEventListener('keydown', outside)
  await user.tab()
  await user.keyboard('{ArrowDown}')
  // It starts at the chosen one.
  expect(document.getElementById(field().getAttribute('aria-activedescendant')!)).toHaveTextContent('Stockholm')
  await user.keyboard('{Escape}')
  expect(outside).toHaveLastReturnedWith(true)
  expect(field()).toHaveAttribute('aria-expanded', 'false')
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}')
  expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: '2425' }))
  window.removeEventListener('keydown', outside)
})

it('finds by a part of the name, says how many, and gives up what was written when it is left', async () => {
  const onPick = show({ kommun: '0180', ratePct: 30.55 })
  await user.clear(field())
  await user.type(field(), 'tab')
  expect(names()).toEqual(['Täby'])
  expect(screen.getByRole('status')).toHaveTextContent('1 kommun')
  await user.type(field(), 'xx{Enter}')
  expect(screen.getByRole('status')).toHaveTextContent('Ingen kommun heter så.')
  await user.tab()
  expect(field()).toHaveValue('Stockholm')
  expect(onPick).not.toHaveBeenCalled()
})

it('says from which year the tax is, and what it becomes', () => {
  show({ kommun: '0180', ratePct: 30.55 })
  expect(about()).toBe('30,55 % för 2026. Byts av sig själv varje år. Från 1 januari 2027 blir den 30,50 %.')
})
it('says what it was the year before', () => {
  show({ kommun: '0180', ratePct: 30.5, year: 2027 })
  expect(about()).toBe('30,50 % för 2027. Byts av sig själv varje år. 2026 var den 30,55 %.')
})
it('says so when the tax of the year is not there yet', () => {
  show({ kommun: '0180', ratePct: 30.5, year: 2028 })
  expect(about()).toBe('Skatten för 2028 är inte inlagd än. Vi räknar med 30,50 % från 2027.')
})
