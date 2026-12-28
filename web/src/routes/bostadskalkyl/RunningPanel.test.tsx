// @vitest-environment jsdom
// Plan 158: default running-cost labels are persisted verbatim (a legacy mix of
// English and Swedish), so the panel translates them at display time only.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@number-flow/react', () => import('../../test/numberFlow'))
vi.mock('../../lib/storage', () => import('../../test/purchaseStorage'))

import { LanguageProvider } from '../../components/LanguageProvider'
import { DEFAULT_INPUTS } from '../../lib/calc'
import type { Lang } from '../../lib/i18n/lang'
import { useStore } from '../../store/useStore'
import { installNativeDialog } from '../../test/nativeDialog'
import { RunningPanel } from './ItemsPanels'

function renderIn(lang: Lang) {
  render(
    <LanguageProvider initial={lang}>
      <RunningPanel open onClose={() => {}} />
    </LanguageProvider>,
  )
}

const labelValues = () => screen.getAllByRole<HTMLInputElement>('textbox', { name: /^(Post|Item) \d+, (namn|name)$/ }).map((field) => field.value)

let removeDialog = () => {}
beforeEach(() => { removeDialog = installNativeDialog() })
afterEach(() => removeDialog())

describe('the names of the running costs', () => {
  beforeEach(() => {
    useStore.setState({
      driftItems: [
        { id: 'drift_0', label: 'Electricity', amount: 0 },
        { id: 'drift_1', label: 'Vatten / avlopp', amount: 0 },
        { id: 'drift_9', label: 'Bredband (Telia)', amount: 300 },
      ],
    })
  })

  it('shows persisted default labels in English and user labels verbatim', () => {
    renderIn('en')
    expect(labelValues()).toEqual(['Electricity', 'Water / sewage', 'Bredband (Telia)'])
  })

  it('shows persisted default labels in Swedish and user labels verbatim', () => {
    renderIn('sv')
    expect(labelValues()).toEqual(['El', 'Vatten / avlopp', 'Bredband (Telia)'])
  })

  it('does not rewrite the stored labels', () => {
    renderIn('sv')
    expect(useStore.getState().driftItems.map((i) => i.label)).toEqual(['Electricity', 'Vatten / avlopp', 'Bredband (Telia)'])
  })
})

describe('the sum of the running costs', () => {
  const amount = (n: number) => screen.getByRole<HTMLInputElement>('textbox', { name: `Post ${n}, belopp` })
  const running = () => useStore.getState().inputs.driftkostnad
  beforeEach(() => useStore.setState({ driftItems: [], driftYearly: false, mode: 'draft', activeScenarioId: null, inputs: { ...DEFAULT_INPUTS, driftkostnad: 4_200 } }))

  it('leaves the home’s own amount alone until an amount is written', () => {
    renderIn('sv')
    fireEvent.change(screen.getByRole('textbox', { name: 'Post 1, namn' }), { target: { value: 'Värme' } })
    expect(running()).toBe(4_200)
    fireEvent.change(amount(1), { target: { value: '1 200' } })
    fireEvent.change(amount(3), { target: { value: '300' } })
    expect(running()).toBe(1_500)
  })

  it('keeps what is meant when the amounts are shown for a year', () => {
    renderIn('sv')
    fireEvent.change(amount(1), { target: { value: '1200' } })
    act(() => screen.getByRole('radio', { name: 'Per år' }).click())
    expect(amount(1).value.replace(/\s/g, ' ')).toBe('14 400')
    expect(running()).toBe(1_200)
    fireEvent.change(amount(2), { target: { value: '6000' } })
    expect(running()).toBe(1_700)
  })

  it('takes a removed row out of the sum', () => {
    renderIn('sv')
    fireEvent.change(amount(1), { target: { value: '1200' } })
    fireEvent.change(amount(5), { target: { value: '500' } })
    act(() => screen.getByRole('button', { name: 'Ta bort El' }).click())
    expect(running()).toBe(500)
  })
})
