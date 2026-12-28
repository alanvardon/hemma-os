// @vitest-environment jsdom
// Plan 201: the income surcharge was abolished for new loans on 1 April 2026.
// The income field must not claim it still applies, unless the scenario keeps it.
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../../components/LanguageProvider'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, derive, type Constants } from '../../lib/calc'
import type { Lang } from '../../lib/i18n/lang'
import { installNativeDialog } from '../../test/nativeDialog'
import FiguresPanel from './FiguresPanel'

vi.mock('../../lib/mortgage-store')
vi.mock('@number-flow/react', () => import('../../test/numberFlow'))

const withSurcharge: Constants = {
  ...DEFAULT_CONSTANTS,
  amort: { ...DEFAULT_CONSTANTS.amort, incomeMultiple: 4.5, incomeSurchargePct: 1 },
}
const noop = () => {}

function renderInputs(lang: Lang, constants: Constants) {
  render(
    <LanguageProvider initial={lang}>
      <FiguresPanel target={{ part: 'month', key: 1 }} onClose={noop} onRunning={noop}
        shown={{ id: 'a', inputs: DEFAULT_INPUTS, constants, figures: derive(DEFAULT_INPUTS, constants), setField: noop }} />
    </LanguageProvider>,
  )
}

let removeDialog = noop
beforeEach(() => { removeDialog = installNativeDialog() })
afterEach(() => removeDialog())

describe('income field hint', () => {
  const OLD = { sv: /^4,5 × inkomsten avgör om amorteringen höjs/, en: /^More than 4\.5 × the income raises what you must pay off/ }
  const NOW = {
    sv: 'Påverkar inte längre kravet på amortering för nya lån (sedan april 2026)',
    en: 'No longer affects what you must pay off for new loans (since April 2026)',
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
