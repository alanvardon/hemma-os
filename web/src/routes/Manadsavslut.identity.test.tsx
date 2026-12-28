// @vitest-environment jsdom
// Plan 111, Stage 4 — the signed-in-person "Du" treatment on Månadsavslut.
// Proves: mapped-to-A and mapped-to-B both mark the right person (identical figures
// and direction, only the marker moves), and an unmapped household shows the plain
// A/B names with no Du. usePersonIdentity is mocked with the
// same identityView(slot) shape the Bolånekoll suite uses.
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, type Item } from '../lib/manadsavslut'
import * as Store from '../lib/manadsavslut-store'
import { usePersonIdentity } from '../components/usePersonIdentity'
import type { PersonIdentityView } from '../components/usePersonIdentity'
import { renderMonthEnd } from '../test/monthEnd'

vi.mock('../lib/manadsavslut-store')
vi.mock('@number-flow/react', () => import('../test/numberFlow'))
vi.mock('../components/usePersonIdentity')

const PA = { id: 'p-a', slot: 'a' as const, display_name: 'Alex', assigned_email: null }
const PB = { id: 'p-b', slot: 'b' as const, display_name: 'Sam', assigned_email: null }

// slot === the account's Månadsavslut person, or null = unmapped/unbound.
function identityView(slot: 'a' | 'b' | null): PersonIdentityView {
  const bound = slot !== null
  return {
    status: 'ready', identity: null, configured: bound, people: bound ? [PA, PB] : [],
    myPerson: slot === 'a' ? PA : slot === 'b' ? PB : null,
    personFor: (tool, s) => (bound && tool === 'manadsavslut' ? (s === 'a' ? PA : PB) : null),
    isMe: (tool, s) => bound && tool === 'manadsavslut' && s === slot,
    myToolSlot: (tool) => (tool === 'manadsavslut' ? slot : null),
    refresh: async () => {},
  }
}

const settings = { ...defaultSettings(), person_a_name: 'Alex', person_b_name: 'Sam' }
const openItem: Item = {
  id: 'it-1', created_at: '2026-07-17T10:00:00.000Z', date_purchased: '2026-07-16',
  description: 'Fiktiv mat', enter_amount: 240, split: true, amount: 120,
  fronted_by: 'a', owed_by: 'b', paid: false, pending: false, payment_id: null,
  note: '', personal_items: [], personal_a: 0, personal_b: 0, source: 'manual',
}

/** The purchase in the list, and its panel. */
async function open() {
  renderMonthEnd('purchases')
  const row = await screen.findByRole('button', { name: /^Fiktiv mat(?!:)/ })
  await userEvent.click(row)
  return { row, panel: within(document.querySelector<HTMLElement>('dialog.ma-dialog[open]')!) }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(Store.cachedSnapshot).mockReturnValue({ items: [], payments: [], settings })
  vi.mocked(Store.listItemsDetailed).mockResolvedValue({
    rows: [openItem], source: 'cloud', degraded: false, rejectedRowCount: 0,
    diagnostics: [], allCloudRowsRejected: false,
  })
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
})

describe('Månadsavslut — signed-in person treatment', () => {
  it.each([
    ['unmapped household shows plain A/B names and no Du', null, ['Alex', 'Sam'], 'Sam blir skyldig 120 kr (hälften av 240 kr)'],
    ['mapped to A marks the payer (A) as "Alex (du)", partner unmarked', 'a', ['Alex (du)', 'Sam'], 'Sam blir skyldig 120 kr (hälften av 240 kr)'],
    ['mapped to B marks the debtor (B) as "Sam (du)" without moving anything', 'b', ['Alex', 'Sam (du)'], 'Sam (du) blir skyldig 120 kr (hälften av 240 kr)'],
  ] as const)('%s', async (_what, slot, names, hint) => {
    vi.mocked(usePersonIdentity).mockReturnValue(identityView(slot))
    const { row, panel } = await open()
    // The list has the names alone, whoever is signed in.
    expect(row).toHaveTextContent('Alex betalade')
    expect(row).toHaveTextContent('Sam är skyldig 120 kr')
    expect(row).toHaveTextContent('240 kr')
    // Paid by: A first, B second, and A is the one who paid.
    const payers = names.map((name) => panel.getByRole('radio', { name }))
    expect(payers.map((payer) => payer.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    expect(payers[0].compareDocumentPosition(payers[1])).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(panel.getByText(hint)).toBeInTheDocument()
  })
})
