// @vitest-environment jsdom
// Plan 159 Stage 3 — the bank-connections and settings dialogs in English.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../../components/LanguageProvider'
import { ConfirmProvider } from '../../components/useConfirm'
import * as Bank from '../../lib/bank-feed-store'
import { defaultSettings } from '../../lib/manadsavslut'
import BankConnectionsDialog from './BankConnectionsDialog'
import SettingsDialog from './SettingsDialog'

vi.mock('../../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/bank-feed-store')>()
  return { ...actual, updateBankAccount: vi.fn(), disconnectBank: vi.fn(), listBanks: vi.fn(), startLink: vi.fn() }
})
vi.mock('./redirect', () => ({ redirectTo: vi.fn() }))

const DAY = 86_400_000
const acc = (id: string, user_id: string, extra: Partial<Bank.BankAccount> = {}): Bank.BankAccount => ({
  id, user_id, household_id: 'h', display_name: id === 'x1' ? 'My card' : 'Partner card', masked_identifier: '•••• 1234', currency: 'SEK', fronted_by: 'a',
  synced_through: null, last_sync_at: null, last_sync_error: null,
  aspsp_name: null, aspsp_country: null, consent_valid_until: new Date(Date.now() + 10 * DAY).toISOString(), ...extra,
})

beforeEach(() => { vi.clearAllMocks() })

describe('Månadsavslut dialogs in English', () => {
  it('bank connections: no Swedish left, plural and ownership wording', () => {
    render(
      <LanguageProvider initial="en"><ConfirmProvider>
        <BankConnectionsDialog open presetPerson={null} selfSlot="a" accounts={[acc('x1', 'me'), acc('x2', 'other')]}
          myUserId="me" displayNames={{ a: 'Alex', b: 'Sam' }} duName={p => (p === 'a' ? 'Alex (you)' : 'Sam')}
          onChanged={vi.fn()} onClose={vi.fn()} onToast={vi.fn()} />
      </ConfirmProvider></LanguageProvider>,
    )
    expect(screen.getByRole('heading', { name: 'Bank connections' })).toBeInTheDocument()
    expect(screen.getAllByText('Expires in 10 days')).toHaveLength(2)
    expect(screen.getByText(/Owned by Sam/)).toBeInTheDocument()
    expect(screen.getAllByText(/Valid until \d{1,2} [A-Za-z]+ \d{4}/)).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Renew the connection to My card' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a bank' })).toBeInTheDocument()
    expect(screen.getByLabelText('Name of My card')).toBeInTheDocument()
    for (const swedish of ['Ägs', 'Giltig', 'Förnya', 'Koppla', 'Lägg till', 'Stäng', 'dagar']) {
      expect(document.body.textContent).not.toContain(swedish)
    }
  })

  it('settings: every label is English', () => {
    render(
      <LanguageProvider initial="en">
        <SettingsDialog open settings={defaultSettings()} onSave={vi.fn()} onClose={vi.fn()} onExport={vi.fn()} onImport={vi.fn()} onOpenBank={vi.fn()} />
      </LanguageProvider>,
    )
    expect(screen.getByText('Settings', { selector: '.dialog-title' })).toBeInTheDocument()
    expect(screen.getByText('Bank connections')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Manage bank connections' })).toBeInTheDocument()
    expect(screen.getByText('Export JSON')).toBeInTheDocument()
    for (const swedish of ['Inställningar', 'Bankkopplingar', 'Säkerhetskopia', 'Valuta']) {
      expect(document.body.textContent).not.toContain(swedish)
    }
  })

  it('settings: the Swedish text is shown by default', () => {
    render(<SettingsDialog open settings={defaultSettings()} onSave={vi.fn()} onClose={vi.fn()} onExport={vi.fn()} onImport={vi.fn()} />)
    expect(screen.getByText('Inställningar', { selector: '.dialog-title' })).toBeInTheDocument()
    expect(screen.getByText('Säkerhetskopia')).toBeInTheDocument()
  })
})
