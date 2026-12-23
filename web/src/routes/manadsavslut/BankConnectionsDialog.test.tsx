// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../../components/useConfirm'
import { SecondFactorProvider } from '../../components/useSecondFactor'
import * as Bank from '../../lib/bank-feed-store'
import { confirmCode } from '../../lib/second-factor'
import BankConnectionsDialog from './BankConnectionsDialog'
import { redirectTo } from './redirect'

vi.mock('../../lib/bank-feed-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/bank-feed-store')>()
  return { ...actual, updateBankAccount: vi.fn(), disconnectBank: vi.fn(), listBanks: vi.fn(), startLink: vi.fn() }
})
vi.mock('../../lib/second-factor', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/second-factor')>(), confirmCode: vi.fn(),
}))
vi.mock('./redirect', () => ({ redirectTo: vi.fn() }))

const ME = 'me'
const DAY = 86_400_000
const inDays = (d: number) => new Date(Date.now() + d * DAY).toISOString()
const acc = (id: string, name: string, user_id: string, extra: Partial<Bank.BankAccount> = {}): Bank.BankAccount => ({
  id, user_id, household_id: 'h', display_name: name, masked_identifier: '•••• 1234', currency: 'SEK', fronted_by: 'a',
  synced_through: null, last_sync_at: null, last_sync_error: id === 'x1' ? 'consent_expired' : null,
  aspsp_name: null, aspsp_country: null, consent_valid_until: null, ...extra,
})
const onToast = vi.fn()
const onChanged = vi.fn()
const onClose = vi.fn()

function renderDialog(accounts: Bank.BankAccount[] = [acc('x1', 'Mitt kort', ME), acc('x2', 'Partnerns kort', 'other')], presetPerson: 'a' | 'b' | null = null) {
  return render(
    <ConfirmProvider>
      <SecondFactorProvider>
        <BankConnectionsDialog open presetPerson={presetPerson} selfSlot="a" accounts={accounts}
          myUserId={ME} displayNames={{ a: 'Alex', b: 'Sam' }} duName={p => (p === 'a' ? 'Alex (du)' : 'Sam')}
          onChanged={onChanged} onClose={onClose} onToast={onToast} />
      </SecondFactorProvider>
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

  it('shows "Giltig till" and no warning with 20 days left', () => {
    renderDialog([acc('y1', 'Långt kvar', ME, { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(20) })])
    expect(screen.getByText(/Giltig till \d{1,2} [a-zé]+ \d{4}/)).toBeInTheDocument()
    expect(screen.queryByText(/Går ut om/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Förnya/ })).not.toBeInTheDocument()
  })

  it('warns with text and offers Förnya with 10 days left', () => {
    renderDialog([acc('y1', 'Snart slut', ME, { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(10) })])
    expect(screen.getByText('Går ut om 10 dagar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Förnya kopplingen till Snart slut' })).toBeInTheDocument()
  })

  it('shows the partner’s expiry warning without a Förnya button (only the owner can renew)', () => {
    renderDialog([acc('y2', 'Partnerns kort', 'other', { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(5) })])
    expect(screen.getByText('Går ut om 5 dagar')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Förnya/ })).not.toBeInTheDocument()
  })

  it('Förnya restarts the link with the account’s bank, country and person and redirects', async () => {
    vi.mocked(Bank.startLink).mockResolvedValue('https://bank.example/auth')
    renderDialog([acc('y1', 'Snart slut', ME, { aspsp_name: 'Fiktiv Bank Norge', aspsp_country: 'NO', fronted_by: 'b', consent_valid_until: inDays(10) })])
    await userEvent.click(screen.getByRole('button', { name: 'Förnya kopplingen till Snart slut' }))
    await waitFor(() => expect(redirectTo).toHaveBeenCalledWith('https://bank.example/auth'))
    expect(Bank.startLink).toHaveBeenCalledWith({ aspsp_name: 'Fiktiv Bank Norge', country: 'NO', fronted_by: 'b' })
    expect(Bank.listBanks).not.toHaveBeenCalled()
  })

  it('toasts and stays when Förnya fails to start the link', async () => {
    vi.mocked(Bank.startLink).mockRejectedValue(new Bank.BankFeedClientError('bank_unavailable'))
    renderDialog([acc('y1', 'Snart slut', ME, { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(10) })])
    await userEvent.click(screen.getByRole('button', { name: 'Förnya kopplingen till Snart slut' }))
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Banken svarar inte just nu — försök igen senare eller ladda upp en CSV'))
    expect(redirectTo).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Förnya kopplingen till Snart slut' })).toBeEnabled()
  })

  it('says to wait when a new link is refused for too many attempts, and lets the user try again', async () => {
    vi.mocked(Bank.listBanks).mockResolvedValue([{ name: 'Fiktiv Bank', country: 'SE', max_validity_days: 180 }])
    vi.mocked(Bank.startLink).mockRejectedValue(new Bank.BankFeedClientError('rate_limited'))
    renderDialog()
    await userEvent.click(screen.getByRole('button', { name: 'Lägg till bank' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Fiktiv Bank' }))
    await userEvent.click(screen.getByRole('button', { name: 'Fortsätt till BankID' }))
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('För många försök. Vänta en kvart och försök igen.'))
    expect(screen.getByRole('button', { name: 'Fortsätt till BankID' })).toBeEnabled()
  })

  it('falls back to the bank picker with the person preset when the bank is unknown', async () => {
    vi.mocked(Bank.listBanks).mockResolvedValue([{ name: 'Fiktiv Bank', country: 'SE', max_validity_days: 180 }])
    renderDialog([acc('x1', 'Mitt kort', ME, { fronted_by: 'b' })])
    expect(screen.getByText('Kopplingen har gått ut')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Förnya kopplingen till Mitt kort' }))
    expect(await screen.findByRole('button', { name: 'Fiktiv Bank' })).toBeInTheDocument()
    expect(Bank.startLink).not.toHaveBeenCalled()
    const who = screen.getByRole('radiogroup', { name: 'Vems kort?' })
    expect(within(who).getByRole('radio', { name: 'Sam' })).toBeChecked()
  })
})

// Plan 170: the function refuses everything until this session has entered a code.
describe('BankConnectionsDialog when a code is needed', () => {
  const refused = new Bank.BankFeedClientError('mfa_required')
  const BANKS: Bank.BankInfo[] = [{ name: 'Fiktiv Bank', country: 'SE', max_validity_days: 180 }]
  const question = () => screen.findByRole('dialog', { name: 'Bekräfta med din autentiseringsapp' })
  const enterCode = async () => userEvent.type(within(await question()).getByLabelText('Kod (6 siffror)'), '123456')
  const cancel = async () => userEvent.click(within(await question()).getByRole('button', { name: 'Avbryt' }))
  const click = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
  const answered = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Bekräfta med din autentiseringsapp' })).not.toBeInTheDocument())
  const confirmDisconnect = async () => {
    await click('Koppla bort')
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Koppla bort Mitt kort?' })).getByRole('button', { name: 'Koppla bort' }))
  }
  beforeEach(() => { vi.mocked(confirmCode).mockResolvedValue(undefined) })

  it('lists the banks after the code', async () => {
    vi.mocked(Bank.listBanks).mockRejectedValueOnce(refused).mockResolvedValue(BANKS)
    renderDialog()
    await click('Lägg till bank')
    await enterCode()
    expect(await screen.findByRole('button', { name: 'Fiktiv Bank' })).toBeInTheDocument()
    expect(confirmCode).toHaveBeenCalledWith('123456')
  })

  it('goes back to the accounts, without an error, when the list of banks is cancelled', async () => {
    vi.mocked(Bank.listBanks).mockRejectedValue(refused)
    renderDialog()
    await click('Lägg till bank')
    await cancel()
    expect(await screen.findByRole('button', { name: 'Lägg till bank' })).toBeInTheDocument()
    expect(screen.queryByText('Hämtar banker…')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onToast).not.toHaveBeenCalled()
  })

  it('closes when it was opened only to renew and that is cancelled', async () => {
    vi.mocked(Bank.listBanks).mockRejectedValue(refused)
    renderDialog(undefined, 'a')
    await cancel()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('connects a bank after the code, and lets the user try again after a cancel', async () => {
    vi.mocked(Bank.listBanks).mockResolvedValue(BANKS)
    vi.mocked(Bank.startLink).mockRejectedValueOnce(refused).mockRejectedValueOnce(refused).mockResolvedValue('https://bank.example/auth')
    renderDialog()
    await click('Lägg till bank')
    await click('Fiktiv Bank')
    await click('Fortsätt till BankID')
    await cancel()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Fortsätt till BankID' })).toBeEnabled())
    expect(redirectTo).not.toHaveBeenCalled()

    await click('Fortsätt till BankID')
    await enterCode()
    await waitFor(() => expect(redirectTo).toHaveBeenCalledWith('https://bank.example/auth'))
    expect(onToast).not.toHaveBeenCalled()
  })

  it('renews after the code; a cancel does not open the list of banks', async () => {
    vi.mocked(Bank.startLink).mockRejectedValueOnce(refused).mockRejectedValueOnce(refused).mockResolvedValue('https://bank.example/auth')
    renderDialog([acc('y1', 'Snart slut', ME, { aspsp_name: 'Fiktiv Bank', aspsp_country: 'SE', consent_valid_until: inDays(10) })])
    await click('Förnya kopplingen till Snart slut')
    await cancel()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Förnya kopplingen till Snart slut' })).toBeEnabled())
    expect(Bank.listBanks).not.toHaveBeenCalled()

    await click('Förnya kopplingen till Snart slut')
    await enterCode()
    await waitFor(() => expect(redirectTo).toHaveBeenCalledWith('https://bank.example/auth'))
  })

  it('disconnects after the code', async () => {
    vi.mocked(Bank.disconnectBank).mockRejectedValueOnce(refused).mockResolvedValue(1)
    renderDialog()
    await confirmDisconnect()
    await enterCode()
    await waitFor(() => expect(onToast).toHaveBeenCalledWith('Bankkopplingen togs bort'))
    expect(Bank.disconnectBank).toHaveBeenCalledTimes(2)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('leaves the connection alone, and says nothing, when the code is cancelled', async () => {
    vi.mocked(Bank.disconnectBank).mockRejectedValue(refused)
    renderDialog()
    await confirmDisconnect()
    await cancel()
    await answered()
    expect(Bank.disconnectBank).toHaveBeenCalledTimes(1)
    expect(onChanged).not.toHaveBeenCalled()
    expect(onToast).not.toHaveBeenCalled()
  })
})
