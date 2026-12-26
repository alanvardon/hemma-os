// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import ConstantsModal from './ConstantsModal'
import { LanguageProvider } from './LanguageProvider'
import { DEFAULT_CONSTANTS } from '../lib/calc'

// Frozen: new or corrected figures in the real file must not change these tests.
vi.mock('../lib/yearly-figures.json', () => import('../lib/__fixtures__/yearly-figures/committed-2026-12-25.json'))

afterEach(() => { vi.useRealTimers() })

it.each([
  ['2026-12-31T12:00:00+01:00', 10_425],
  ['2027-01-01T00:00:00+01:00', 10_824],
])('reset at %s gives the cap of that year: %d', async (now, cap) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  const onChange = vi.fn()
  render(
    <LanguageProvider initial="en">
      <ConstantsModal
        open onOpenChange={() => {}} onChange={onChange} title="Test"
        value={{ ...DEFAULT_CONSTANTS, fastighetsavgiftCap: 9_000, lagfartPct: 3 }}
      />
    </LanguageProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: /^Reset to/ }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_CONSTANTS, fastighetsavgiftCap: cap })
})
