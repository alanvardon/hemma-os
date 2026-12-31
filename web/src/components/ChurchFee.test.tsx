// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import ChurchFee from './ChurchFee'
import { LanguageProvider } from './LanguageProvider'

// Frozen: next year's rates must not change these tests.
vi.mock('../lib/municipal-fees.json', () => ({ default: { burial: { 2026: 0.292, 2027: 0.293 }, kommuner: {
  '0114': { burial: { 2026: 0.292, 2027: 0.293 }, church: { 2026: 0.86, 2027: 0.89 } },
  '0180': { burial: { 2026: 0.07, 2027: 0.08 }, church: { 2026: { 'Bromma församling': 0.77, 'Adolf Fredriks församling': 1.18 }, 2027: { 'Bromma församling': 0.77, 'Adolf Fredrik-Matteus församling': 1.1 } } },
} } }))

const user = userEvent.setup({ delay: null })
const load = vi.fn<() => Promise<{ kommun?: string; church?: { parish?: string } } | null>>()
const show = (props: Partial<Parameters<typeof ChurchFee>[0]> = {}) => {
  load.mockResolvedValue(null)
  const onChange = vi.fn()
  const view = render(<LanguageProvider initial="sv"><ChurchFee kommun="0180" church={undefined} year={2027} other={{ name: 'Löneväxling', load }} onChange={onChange} {...props} /></LanguageProvider>)
  return { onChange, says: () => view.container.textContent!.replace(/\s/g, ' ') }
}
const member = () => screen.getByRole<HTMLInputElement>('switch', { name: /^Medlem i Svenska kyrkan/ })
const parish = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Din församling' })

it('is off until it is turned on, and always tells of the burial fee', async () => {
  const { onChange, says } = show()
  expect(member()).not.toBeChecked()
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(says()).toContain('Begravningsavgiften är 0,08 % för 2027')
  await user.click(member())
  expect(onChange).toHaveBeenCalledExactlyOnceWith({})
  expect(load).not.toHaveBeenCalled()
})

it('is turned off again', async () => {
  const { onChange } = show({ church: { parish: 'Bromma församling' } })
  await user.click(member())
  expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined)
})

it('needs no parish where all have the same fee', () => {
  const { says } = show({ kommun: '0114', church: {} })
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(says()).toContain('Kyrkoavgiften är 0,89 % i hela kommunen 2027.')
  expect(says()).toContain('Begravningsavgiften är 0,293 % för 2027')
})

it('lists only the parishes of the kommun, and says that nothing is counted before one is chosen', async () => {
  const { onChange } = show({ church: {} })
  expect([...parish().options].map((one) => one.textContent!.replace(/\s/g, ' '))).toEqual(['Välj församling', 'Adolf Fredrik-Matteus församling · 1,10 %', 'Bromma församling · 0,77 %'])
  expect(screen.getByRole('status')).toHaveTextContent('Kyrkoavgiften räknas inte med förrän du har valt.')
  await user.selectOptions(parish(), 'Bromma församling')
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ parish: 'Bromma församling' })
})

it('asks again when the parish is gone', () => {
  show({ church: { parish: 'Adolf Fredriks församling' } })
  expect(parish()).toHaveValue('')
  expect(screen.getByRole('status')).toHaveTextContent('Adolf Fredriks församling finns inte med för 2027. Välj igen')
})

it('offers the parish of the other tool, but only in the same kommun', async () => {
  const { onChange } = show({ church: {} })
  expect(screen.queryByRole('button')).toBeNull()
  onChange.mockClear()
  load.mockResolvedValue({ kommun: '0114', church: { parish: 'Bromma församling' } })
  const second = render(<LanguageProvider initial="sv"><ChurchFee kommun="0180" church={{}} year={2027} other={{ name: 'Löneväxling', load: () => Promise.resolve({ kommun: '0180', church: { parish: 'Bromma församling' } }) }} onChange={onChange} /></LanguageProvider>)
  await waitFor(() => expect(second.getByRole('button', { name: 'Använd Bromma församling som i Löneväxling' })).toBeInTheDocument())
  await user.click(second.getByRole('button', { name: /^Använd/ }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ parish: 'Bromma församling' })
})

it('does without the other tool when it can not be read', async () => {
  load.mockRejectedValue(new Error('offline'))
  show({ church: {}, other: { name: 'Löneväxling', load: () => Promise.reject(new Error('offline')) } })
  await Promise.resolve()
  expect(parish()).toBeEnabled()
  expect(screen.queryByRole('button')).toBeNull()
})

it('is written where the tax is', async () => {
  const { onChange } = show({ kommun: undefined, church: { pct: 0.9 } })
  const field = screen.getByRole('textbox', { name: 'Kyrkoavgift' })
  expect(field).toHaveValue('0,9')
  await user.clear(field)
  await user.type(field, '1')
  expect(onChange).toHaveBeenLastCalledWith({ pct: 1 })
})

it('says when the fees of the year are not there yet', () => {
  const { says } = show({ kommun: '0114', church: {}, year: 2028 })
  expect(says()).toContain('Begravningsavgiften för 2028 är inte inlagd än. Vi räknar med 0,293 % från 2027.')
  expect(says()).toContain('Avgiften för 2028 är inte inlagd än. Vi räknar med 0,89 % från 2027.')
})
