// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../../components/LanguageProvider'
import { DEFAULT_CONSTANTS } from '../../lib/calc'
import { installNativeDialog } from '../../test/nativeDialog'
import SettingsPanel from './SettingsPanel'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('../../lib/yearly-figures.json', () => import('../../lib/__fixtures__/yearly-figures/committed-2026-12-25.json'))

let removeDialog = () => {}
beforeEach(() => { removeDialog = installNativeDialog() })
afterEach(() => { removeDialog(); vi.useRealTimers() })

it.each([
  ['2026-12-31T12:00:00+01:00', 10_425],
  ['2027-01-01T00:00:00+01:00', 10_824],
])('reset at %s gives the cap of that year: %d', async (now, cap) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  const onReset = vi.fn()
  render(
    <LanguageProvider initial="en">
      <SettingsPanel
        open about="new" onClose={() => {}} onChange={() => {}} onReset={onReset}
        value={{ ...DEFAULT_CONSTANTS, fastighetsavgiftCap: 9_000, lagfartPct: 3 }}
      />
    </LanguageProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: /^Reset to/ }))
  expect(onReset).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_CONSTANTS, fastighetsavgiftCap: cap })
})

it.each([
  ['sv', 'Avskaffat för nya lån 1 april 2026'],
  ['en', 'Abolished for new loans on 1 April 2026'],
] as const)('says that the extra for a high loan is abolished for new loans (%s)', (lang, hint) => {
  render(
    <LanguageProvider initial={lang}>
      <SettingsPanel open about="home" onClose={() => {}} onChange={() => {}} onReset={() => {}} value={DEFAULT_CONSTANTS} />
    </LanguageProvider>,
  )
  expect(screen.getByText(hint)).toBeTruthy()
})
