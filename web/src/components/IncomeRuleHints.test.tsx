// @vitest-environment jsdom
// Plan 201: the income surcharge was abolished for new loans on 1 April 2026.
// The income field must not claim it still applies, unless the scenario keeps it.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ConstantsModal from './ConstantsModal'
import InputsColumn from './InputsColumn'
import { LanguageProvider } from './LanguageProvider'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, derive, type Constants } from '../lib/calc'
import type { Lang } from '../lib/i18n/lang'

vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))

const withSurcharge: Constants = {
  ...DEFAULT_CONSTANTS,
  amort: { ...DEFAULT_CONSTANTS.amort, incomeMultiple: 4.5, incomeSurchargePct: 1 },
}

const noop = () => {}
const idlePull = { status: 'idle', preview: null, pull: noop, apply: noop, dismiss: noop } as const

function renderInputs(lang: Lang, constants: Constants) {
  render(
    <LanguageProvider initial={lang}>
      <InputsColumn
        inputs={DEFAULT_INPUTS} setField={noop} figures={derive(DEFAULT_INPUTS, constants)} constants={constants}
        onOpenDrift={noop} mortgagePull={idlePull} purchasePull={idlePull} deductionsKey="draft"
        currentComparator={{ status: 'empty' }} onRefreshCurrentComparator={noop} currentSharedCosts={{ status: 'empty' }}
      />
    </LanguageProvider>,
  )
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

describe('income field hint', () => {
  const OLD = { sv: /styr det skärpta amorteringskravet vid 4,5× inkomsten/, en: /drives the 4\.5× amortisation surcharge/ }
  const NOW = {
    sv: 'Per år. Påverkar inte amorteringskravet för nya lån sedan april 2026',
    en: 'Per year. No longer affects the amortisation requirement for new loans (since April 2026)',
  }

  it.each(['sv', 'en'] as const)('says income no longer matters on today’s rules (%s)', (lang) => {
    renderInputs(lang, DEFAULT_CONSTANTS)
    expect(screen.getByText(NOW[lang])).toBeTruthy()
    expect(screen.queryByText(OLD[lang])).toBeNull()
  })

  it.each(['sv', 'en'] as const)('keeps the surcharge hint while the scenario has a surcharge (%s)', (lang) => {
    renderInputs(lang, withSurcharge)
    expect(screen.getByText(OLD[lang])).toBeTruthy()
    expect(screen.queryByText(NOW[lang])).toBeNull()
  })
})

describe('surcharge row in the settings dialog', () => {
  it.each([
    ['sv', 'avskaffat för nya lån 1 april 2026'],
    ['en', 'abolished for new loans on 1 April 2026'],
  ] as const)('says the surcharge is abolished for new loans (%s)', (lang, hint) => {
    render(
      <LanguageProvider initial={lang}>
        <ConstantsModal open onOpenChange={noop} value={DEFAULT_CONSTANTS} onChange={noop} title="Test" />
      </LanguageProvider>,
    )
    expect(screen.getByText(hint)).toBeTruthy()
  })
})
