// @vitest-environment jsdom
// Plan 208 — what section 1, the summary and the scenario cards say about the
// tax on the sale: before tax, a gain, a loss and no sale.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import InputsColumn from '../components/InputsColumn'
import SummaryColumn from '../components/SummaryColumn'
import ScenarioCard from '../components/ScenarioCard'
import { LanguageProvider } from '../components/LanguageProvider'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, derive, type Inputs } from '../lib/calc'
import type { Lang } from '../lib/i18n/lang'

// Prints what NumberFlow would show, prefix included.
vi.mock('@number-flow/react', () => ({
  default: ({ value, prefix = '', suffix = '', format, locales }: {
    value: number; prefix?: string; suffix?: string; format?: Intl.NumberFormatOptions; locales?: string
  }) => <span>{prefix + new Intl.NumberFormat(locales, format).format(value) + suffix}</span>,
}))

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

const noop = () => {}
const idlePull = { status: 'idle', preview: null, pull: noop, apply: noop, dismiss: noop } as const

// The plan's first example: gain 1 420 000, tax 312 400.
const sale: Inputs = { ...DEFAULT_INPUTS, salePrice: 5_500_000, agentCost: 80_000, currentMortgage: 2_000_000, movingCost: 20_000 }
const gain: Inputs = { ...sale, purchasePrice: 4_000_000 }
const loss: Inputs = { ...sale, purchasePrice: 6_000_000 }
const noSale: Inputs = { ...sale, salePrice: 0, purchasePrice: 4_000_000 }

const text = (element: Element) => (element.textContent ?? '').replace(/\s/g, ' ').replace(/−|-(?=\d)/g, '−')
const amounts = (element: Element) => [...text(element).matchAll(/(−?)(\d{1,3}(?: \d{3})*) kr/g)]
  .map(([, minus, digits]) => (minus ? -1 : 1) * Number(digits.replaceAll(' ', '')))

function Section({ initial }: { initial: Inputs }) {
  const [inputs, setInputs] = useState(initial)
  return (
    <InputsColumn
      inputs={inputs} setField={(key, value) => setInputs((i) => ({ ...i, [key]: value }))}
      figures={derive(inputs)} constants={DEFAULT_CONSTANTS} onOpenDrift={noop}
      mortgagePull={idlePull} purchasePull={idlePull} deductionsKey="draft"
      currentComparator={{ status: 'empty' }} onRefreshCurrentComparator={noop} currentSharedCosts={{ status: 'empty' }}
    />
  )
}

const renderInputs = (initial: Inputs, lang: Lang = 'sv') =>
  render(<LanguageProvider initial={lang}><Section initial={initial} /></LanguageProvider>)

const renderSummary = (inputs: Inputs, lang: Lang = 'sv') => render(
  <LanguageProvider initial={lang}>
    <SummaryColumn inputs={inputs} setField={noop} figures={derive(inputs)} constants={DEFAULT_CONSTANTS} savingsTotal={0} onOpenSavings={noop} />
  </LanguageProvider>,
)

const COPY = {
  sv: {
    before: 'före skatt', netBefore: 'Nettobehållning före skatt', netAfter: 'Nettobehållning efter skatt', net: 'Nettobehållning',
    tax: 'Uppskattad skatt på vinsten (22 %)', hint: 'efter mäklare & flytt',
    unknown: 'Fyll i vad du köpte bostaden för, så räknas skatten med.',
    deferral: 'Du kan kanske skjuta upp skatten (uppskov).',
    loss: 'Förlust, så ingen skatt vid försäljningen. Ett eventuellt avdrag får du i deklarationen.',
  },
  en: {
    before: 'before tax', netBefore: 'Net proceeds before tax', netAfter: 'Net proceeds after tax', net: 'Net proceeds',
    tax: 'Estimated tax on the gain (22%)', hint: 'after agent & moving',
    unknown: 'Enter what you paid for the home to include the tax.',
    deferral: 'You may be able to defer the tax (uppskov).',
    loss: 'A loss, so no tax on the sale. Any deduction comes with your tax return.',
  },
}

describe.each(['sv', 'en'] as const)('tax on the sale in section 1 and the summary (%s)', (lang) => {
  const t = COPY[lang]

  it.each([
    ['before tax', sale, t.netBefore, [3_500_000, 3_400_000], t.unknown],
    ['gain', gain, t.netAfter, [3_500_000, -312_400, 3_087_600], t.deferral],
    ['loss', loss, t.net, [3_500_000, 3_400_000], t.loss],
    ['no sale price', noSale, t.net, [-2_000_000, -2_100_000], null],
  ])('%s', (_, inputs, netLabel, shown, help) => {
    renderInputs(inputs, lang)
    const box = screen.getByTestId('sale-result')
    expect(amounts(box)).toEqual(shown)
    expect(within(box).getByText(netLabel, { exact: false }).firstChild?.textContent).toBe(netLabel)
    expect(within(box).getByText(t.hint)).toBeTruthy()
    expect(text(box).includes(t.tax)).toBe(inputs === gain)
    for (const other of [t.unknown, t.deferral, t.loss]) expect(within(box).queryByText(other) != null).toBe(other === help)
    // Beside the cash balance, the marker is there only while the tax is unknown.
    expect(screen.queryByText(t.before) != null).toBe(inputs === sale)
  })

  it.each([
    ['before tax', sale, 3_400_000],
    ['gain', gain, 3_087_600],
    ['loss', loss, 3_400_000],
    ['no sale price', noSale, -2_100_000],
  ])('the summary card’s rows add up to its total: %s', (_, inputs, net) => {
    renderSummary(inputs, lang)
    const card = screen.getByTestId('net-from-sale')
    const [total, takeaway, ...less] = amounts(card)
    expect(total).toBe(net)
    expect(less.reduce((sum, amount) => sum - Math.abs(amount), takeaway)).toBe(total)
    expect(card.querySelector('.sum-big')).toHaveClass(net >= 0 ? 'positive' : 'negative')
    // Both cards built on the proceeds carry the marker, or neither.
    expect(screen.queryAllByText(t.before)).toHaveLength(inputs === sale ? 2 : 0)
  })
})

it('a gain too small to tax shows 0 kr without a minus sign or the deferral note', () => {
  renderInputs({ ...sale, purchasePrice: 5_420_000 })
  const box = screen.getByTestId('sale-result')
  expect(text(box)).toContain(`${COPY.sv.tax}0 kr`)
  expect(within(box).queryByText(COPY.sv.deferral)).toBeNull()
})

describe('the further deductions', () => {
  const toggle = () => screen.getByRole('button', { name: /Fler avdrag och tidigare uppskov/ })
  const improvements = () => screen.queryByRole('textbox', { name: 'Förbättringar' })

  it('start closed when empty and open on request', async () => {
    renderInputs(gain)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(improvements()).toBeNull()

    await userEvent.setup().click(toggle())

    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(improvements()).toBeTruthy()
    expect(screen.getByText(/minst 5\s000\skr/)).toBeTruthy()
  })

  it.each(['purchaseCosts', 'improvements', 'previousDeferral'] as const)('start open when %s holds a value', (field) => {
    renderInputs({ ...gain, [field]: 60_000 })
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(improvements()).toBeTruthy()
  })

  it('stay open while the last value is cleared, and can still be closed', async () => {
    renderInputs({ ...gain, improvements: 60_000 })
    const user = userEvent.setup()
    await user.clear(improvements()!)
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')

    await user.click(toggle())
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('scenario card', () => {
  const card = (inputs: Inputs, lang: Lang, draft: boolean) => render(
    <LanguageProvider initial={lang}>
      <ScenarioCard name="A" dateLabel="" inputs={inputs} figures={derive(inputs)} limits={{ high: 70, max: 90 }} olderRules={false} reduce draft={draft} onOpen={noop} />
    </LanguageProvider>,
  )

  it.each([['sv', false], ['en', false], ['sv', true]] as const)('marks a cash figure before tax (%s, draft %s)', (lang, draft) => {
    card(sale, lang, draft)
    expect(screen.getByText(COPY[lang].before)).toBeTruthy()
  })

  it.each([['with a purchase price', gain], ['with a loss', loss], ['without a sale', noSale]])('has no marker %s', (_, inputs) => {
    card(inputs, 'sv', false)
    expect(screen.queryByText(COPY.sv.before)).toBeNull()
  })
})
