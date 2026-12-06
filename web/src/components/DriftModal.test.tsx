// @vitest-environment jsdom
// Plan 158: default running-cost labels are persisted verbatim (a legacy mix of
// English and Swedish), so DriftModal translates them at display time only.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import DriftModal from './DriftModal'
import { LanguageProvider } from './LanguageProvider'
import { useStore } from '../store/useStore'
import type { Lang } from '../lib/i18n/lang'

function renderIn(lang: Lang) {
  render(
    <LanguageProvider initial={lang}>
      <DriftModal open onOpenChange={() => {}} />
    </LanguageProvider>,
  )
}

const labelValues = () =>
  screen.getAllByRole('textbox', { name: /^(Kostnadskategori|Cost category) \d+/ })
    .filter((el) => /(namn|name)$/.test(el.getAttribute('aria-label') ?? ''))
    .map((el) => (el as HTMLInputElement).value)

describe('DriftModal labels', () => {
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
