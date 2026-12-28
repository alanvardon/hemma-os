// @vitest-environment jsdom
// Plan 208 — what the figures, the money up front and the comparison say about the
// tax on the sale: before tax, a gain, a loss and no sale.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../components/LanguageProvider'
import { DEFAULT_CONSTANTS, DEFAULT_INPUTS, derive, type Inputs } from '../lib/calc'
import type { Lang } from '../lib/i18n/lang'
import { installNativeDialog } from '../test/nativeDialog'
import CompareView from './bostadskalkyl/CompareView'
import FiguresPanel from './bostadskalkyl/FiguresPanel'
import UpfrontView from './bostadskalkyl/UpfrontView'

vi.mock('../lib/mortgage-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))

const noop = () => {}
let removeDialog = noop
beforeEach(() => { removeDialog = installNativeDialog() })
afterEach(() => removeDialog())

// The plan's first example: gain 1 420 000, tax 312 400.
const sale: Inputs = { ...DEFAULT_INPUTS, salePrice: 5_500_000, agentCost: 80_000, currentMortgage: 2_000_000, movingCost: 20_000 }
const gain: Inputs = { ...sale, purchasePrice: 4_000_000 }
const loss: Inputs = { ...sale, purchasePrice: 6_000_000 }
const noSale: Inputs = { ...sale, salePrice: 0, purchasePrice: 4_000_000 }

const text = (element: Element) => (element.textContent ?? '').replace(/\s/g, ' ').replace(/−|-(?=\d)/g, '−')
const amounts = (element: Element) => [...text(element).matchAll(/(−?)(\d{1,3}(?: \d{3})*) kr/g)]
  .map(([, minus, digits]) => (minus ? -1 : 1) * Number(digits.replaceAll(' ', '')))
const shownFor = (inputs: Inputs) => ({ id: 'a', inputs, constants: DEFAULT_CONSTANTS, figures: derive(inputs), setField: noop })

function Panel({ initial }: { initial: Inputs }) {
  const [inputs, setInputs] = useState(initial)
  const [target] = useState({ part: 'sale' as const, key: 1 })
  return <FiguresPanel target={target} onClose={noop} onRunning={noop} shown={{ ...shownFor(inputs), setField: (key, value) => setInputs((i) => ({ ...i, [key]: value })) }} />
}
const renderInputs = (initial: Inputs, lang: Lang = 'sv') =>
  render(<LanguageProvider initial={lang}><Panel initial={initial} /></LanguageProvider>)
const renderUpfront = (inputs: Inputs, lang: Lang = 'sv', savings = 0) => render(
  <LanguageProvider initial={lang}><UpfrontView shown={shownFor(inputs)} savings={savings} explain figure={noop} onGuide={noop} onSavings={noop} onFigures={noop} /></LanguageProvider>,
)

const COPY = {
  sv: {
    before: 'före skatt på vinsten', netBefore: 'I handen före skatt', netAfter: 'I handen efter skatt', net: 'I handen',
    tax: 'Skatt på vinsten (22 %)', unknown: 'Skriv vad ni betalade för bostaden så räknas skatten med.',
    deferral: 'Ni kan kanske skjuta upp skatten (uppskov).',
    loss: 'En förlust, så ingen skatt på försäljningen. Ett eventuellt avdrag kommer med deklarationen.',
  },
  en: {
    before: 'before tax on the gain', netBefore: 'In your hand before tax', netAfter: 'In your hand after tax', net: 'In your hand',
    tax: 'Tax on the gain (22 %)', unknown: 'Write what you paid for the home to include the tax.',
    deferral: 'You may be able to defer the tax (uppskov).',
    loss: 'A loss, so no tax on the sale. Any deduction comes with your tax return.',
  },
}

describe.each(['sv', 'en'] as const)('tax on the sale (%s)', (lang) => {
  const t = COPY[lang]

  it.each([
    ['before tax', sale, t.netBefore, [3_500_000, -100_000, 3_400_000], t.unknown],
    ['gain', gain, t.netAfter, [3_500_000, -100_000, -312_400, 3_087_600], t.deferral],
    ['loss', loss, t.net, [3_500_000, -100_000, 3_400_000], t.loss],
    ['no sale price', noSale, t.net, [-2_000_000, -100_000, -2_100_000], null],
  ])('in the figures, with rows that add up: %s', (_, inputs, netLabel, shown, help) => {
    renderInputs(inputs, lang)
    const box = screen.getByTestId('sale-result')
    expect(amounts(box)).toEqual(shown)
    expect(shown.slice(0, -1).reduce((sum, amount) => sum + amount, 0)).toBe(shown.at(-1))
    expect(within(box).getByText(netLabel)).toBeTruthy()
    expect(text(box).includes(t.tax)).toBe(inputs === gain)
    for (const other of [t.unknown, t.deferral, t.loss]) expect(screen.queryByText(other) != null).toBe(other === help)
  })

  it.each([
    ['before tax', sale, 3_400_000],
    ['gain', gain, 3_087_600],
    ['loss', loss, 3_400_000],
    ['no sale price', noSale, -2_100_000],
  ])('up front, where the working adds up to what is shown: %s', async (_, inputs, net) => {
    renderUpfront(inputs, lang, 50_000)
    const left = derive(inputs).cashBalance + 50_000
    // "How is this worked out?": the sale, minus each cost, plus the savings.
    await userEvent.click(screen.getByRole('button', { name: /^(Hur räknas det ut\?|How is this worked out\?)$/ }))
    const why = amounts(document.querySelector('.view-why dl')!)
    expect(why[0]).toBe(net)
    expect(why.slice(0, -1).reduce((sum, amount) => sum + amount, 0)).toBe(why.at(-1))
    expect(why.at(-1)).toBe(Math.round(left))
    const result = screen.getByTestId('upfront-result')
    expect(amounts(result)[0]).toBe(Math.abs(Math.round(left)))
    expect(result.querySelector('.big')!.classList.contains('is-short')).toBe(left < 0)
    // Marked, with a way to put it right, only while the tax is unknown.
    expect(within(result).queryByText(t.before) != null).toBe(inputs === sale)
    expect(screen.queryByRole('button', { name: lang === 'sv' ? 'Lägg till köpesumman' : 'Add what you paid' }) != null).toBe(inputs === sale)
  })
})

it('a gain too small to tax shows 0 kr without a minus sign or the deferral note', () => {
  renderInputs({ ...sale, purchasePrice: 5_420_000 })
  expect(text(screen.getByTestId('sale-result'))).toContain(`${COPY.sv.tax}0 kr`)
  expect(screen.queryByText(COPY.sv.deferral)).toBeNull()
})

describe('money that is enough, but a down payment that is not', () => {
  const enough = { ...gain, salePrice: 9_000_000, newPrice: 5_000_000 }
  it.each([[500_000, true], [499_999, false]])('%i kr on 5 000 000 kr: the tick is shown %s', (deposit, tick) => {
    renderUpfront({ ...enough, deposit })
    const result = screen.getByTestId('upfront-result')
    expect(within(result).queryByText('Pengarna räcker') != null).toBe(tick)
    expect(within(result).queryByText('Pengarna räcker, men kontantinsatsen är lägre än kravet.') != null).toBe(!tick)
  })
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

describe('a home among the others', () => {
  const list = (inputs: Inputs, lang: Lang, draft: boolean) => render(
    <LanguageProvider initial={lang}>
      <CompareView scenarios={draft ? [] : [{ id: 'a', name: 'A', savedAt: '2026-07-01T00:00:00.000Z', inputs }]} draft={draft ? { inputs, constants: DEFAULT_CONSTANTS } : null}
        common={DEFAULT_CONSTANTS} savings={0} unread={false} explain={false} figure={noop} onGuide={noop} onAdd={noop} onOpen={noop} onDuplicate={noop} onRename={noop} onDelete={noop} onDiscard={noop} />
    </LanguageProvider>,
  )

  it.each([['sv', false], ['en', false], ['sv', true]] as const)('marks the money left as before tax (%s, draft %s)', (lang, draft) => {
    list(sale, lang, draft)
    expect(screen.getByText(COPY[lang].before)).toBeTruthy()
  })

  it.each([['with a purchase price', gain], ['with a loss', loss], ['without a sale', noSale]])('has no marker %s', (_, inputs) => {
    list(inputs, 'sv', false)
    expect(screen.queryByText(COPY.sv.before)).toBeNull()
  })
})
