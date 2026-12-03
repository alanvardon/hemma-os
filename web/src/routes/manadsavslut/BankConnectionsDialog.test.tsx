// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../../components/useConfirm'
import * as Bank from '../../lib/bank-feed-store'
import BankConnectionsDialog from './BankConnectionsDialog'

vi.mock('../../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/bank-feed-store')>()
  return { ...actual, updateBankAccount: vi.fn(), disconnectBank: vi.fn(), listBanks: vi.fn(), startLink: vi.fn() }
})

const ME = 'me'
const acc = (id: string, name: string, user_id: string): Bank.BankAccount => ({
  id, user_id, household_id: 'h', display_name: name, masked_identifier: '•••• 1234', currency: 'SEK', fronted_by: 'a',
  synced_through: null, last_sync_at: null, last_sync_error: id === 'x1' ? 'consent_expired' : null,
})
const onToast = vi.fn()
const onChanged = vi.fn()

function renderDialog() {
  return render(
    <ConfirmProvider>
      <BankConnectionsDialog open presetPerson={null} selfSlot="a" accounts={[acc('x1', 'Mitt kort', ME), acc('x2', 'Partnerns kort', 'other')]}
        myUserId={ME} displayNames={{ a: 'Alex', b: 'Sam' }} duName={p => (p === 'a' ? 'Alex (du)' : 'Sam')}
        onChanged={onChanged} onClose={vi.fn()} onToast={onToast} />
    </ConfirmProvider>,
  )
}

beforeEach(() => { vi.clearAllMocks() })

describe('BankConnectionsDialog', () => {
  it('shows the partner’s account read-only and the expiry badge on an expired one', () => {
    renderDialog()
    expect(screen.getByText('Kopplingen har gått ut')).toBeInTheDocument()
    expect(screen.getByText('Partnerns kort')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Koppla bort' })).toHaveLength(1)
    expect(screen.getByText(/Ägs av Sam/)).toBeInTheDocument()
  })

  it('reverts a rename and toasts when the save fails', async () => {
    vi.mocked(Bank.updateBankAccount).mockRejectedValue(new Bank.BankFeedClientError('db_error'))
    renderDialog()
    const input = screen.getByLabelText('Namn på Mitt kort') as HTMLInputElement
    await userEvent.clear(input)
    await userEvent.type(input, 'Nytt namn')
    await userEvent.tab()
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Ändringen kunde inte sparas. Försök igen.'))
    expect((screen.getByLabelText('Namn på Mitt kort') as HTMLInputElement).value).toBe('Mitt kort')
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('confirms before disconnecting and explains that the whole login is removed', async () => {
    vi.mocked(Bank.disconnectBank).mockResolvedValue(2)
    renderDialog()
    await userEvent.click(screen.getByRole('button', { name: 'Koppla bort' }))
    expect(await screen.findByText(/Alla konton från samma bankinloggning kopplas bort/)).toBeInTheDocument()
    expect(Bank.disconnectBank).not.toHaveBeenCalled()
    const confirmButtons = screen.getAllByRole('button', { name: 'Koppla bort' })
    await userEvent.click(confirmButtons[confirmButtons.length - 1])
    await waitFor(() => expect(Bank.disconnectBank).toHaveBeenCalledWith('x1'))
    expect(onChanged).toHaveBeenCalled()
  })

  it('toasts and does not refresh when disconnect fails', async () => {
    vi.mocked(Bank.disconnectBank).mockRejectedValue(new Bank.BankFeedClientError('server_error'))
    renderDialog()
    await userEvent.click(screen.getByRole('button', { name: 'Koppla bort' }))
    await screen.findByText(/Alla konton från samma bankinloggning/)
    const confirmButtons = screen.getAllByRole('button', { name: 'Koppla bort' })
    await userEvent.click(confirmButtons[confirmButtons.length - 1])
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Något gick fel. Försök igen.'))
    expect(onChanged).not.toHaveBeenCalled()
  })
})
