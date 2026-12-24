// @vitest-environment jsdom
// Turning the extra code for bank purchases on and off (plan 170). Only the
// Supabase client is mocked; its factors answer like the auth server.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../../components/useConfirm'
import { SecondFactorProvider } from '../../components/useSecondFactor'
import { defaultSettings } from '../../lib/manadsavslut'
import { MOCK_TOTP_KEY, type createSupabaseMock } from '../../lib/testSupabaseMock'
import SettingsDialog from './SettingsDialog'

const state = vi.hoisted(() => ({ mock: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('../../lib/supabase', async () => {
  const { createSupabaseMock: createMock } = await import('../../lib/testSupabaseMock')
  state.mock = createMock()
  return { supabase: state.mock.supabase }
})

const APP = { id: 'app', factor_type: 'totp' as const, status: 'verified' as const, friendly_name: 'Hemma OS' }
const OFFLINE = Object.assign({ message: 'Failed to fetch', status: 0 }, { name: 'AuthRetryableFetchError' })
const SETUP = 'Slå på extra kod för bankköp'
const QUESTION = 'Bekräfta med din autentiseringsapp'
const onSave = vi.fn()

const tree = (open: boolean) => (
  <ConfirmProvider>
    <SecondFactorProvider>
      <SettingsDialog open={open} settings={defaultSettings()} onSave={onSave} onClose={vi.fn()} onExport={vi.fn()} onImport={vi.fn()} onOpenBank={vi.fn()} />
    </SecondFactorProvider>
  </ConfirmProvider>
)
const openSettings = () => render(tree(true))
const button = (name: string) => screen.findByRole('button', { name })
const setupDialog = () => screen.findByRole('dialog', { name: SETUP })
const noDialog = (name: string) => waitFor(() => expect(screen.queryByRole('dialog', { name })).not.toBeInTheDocument())
const enterCode = async (dialog: HTMLElement, code: string) => userEvent.type(within(dialog).getByLabelText('Kod (6 siffror)'), code)
const verified = () => state.mock.control.factors.filter((f) => f.status === 'verified').length

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  const { control } = state.mock
  control.failing.clear()
  control.errors = {}
  control.factors = []
  control.aal = 'aal1'
})

describe('turning on the extra code', () => {
  async function start() {
    openSettings()
    expect(await screen.findByText('Avstängt')).toBeInTheDocument()
    await userEvent.click(await button('Slå på'))
    return setupDialog()
  }

  it('shows the QR code, the key and what to know, and is on after the right code', async () => {
    const dialog = await start()
    expect(within(dialog).getByRole('img', { name: 'QR-kod att skanna med autentiseringsappen' })).toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/))
    expect(within(dialog).getByText((_text, node) => node?.tagName === 'CODE' && node.textContent === MOCK_TOTP_KEY)).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Spara också nyckeln i din lösenordshanterare.')
    expect(dialog).toHaveTextContent('Dina andra enheter loggas ut när du slår på.')
    expect(verified()).toBe(0)

    await enterCode(dialog, '123456')
    await noDialog(SETUP)
    expect(screen.getByText('Påslaget')).toBeInTheDocument()
    expect(await button('Stäng av')).toBeInTheDocument()
    expect(verified()).toBe(1)
    // The form in the setup is not the settings form.
    expect(onSave).not.toHaveBeenCalled()
  })

  it('copies the key without spaces, and says so', async () => {
    const user = userEvent.setup()
    openSettings()
    await user.click(await button('Slå på'))
    await user.click(await button('Kopiera nyckeln'))
    expect(await button('Kopierad')).toBeInTheDocument()
    expect(await navigator.clipboard.readText()).toBe(MOCK_TOTP_KEY)
  })

  it('says what to do when the key cannot be copied', async () => {
    const user = userEvent.setup()
    openSettings()
    await user.click(await button('Slå på'))
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    await user.click(await button('Kopiera nyckeln'))
    expect(await screen.findByText('Det gick inte att kopiera. Markera nyckeln och kopiera den själv.')).toBeInTheDocument()
    write.mockRestore()
  })

  it('says that a wrong code is wrong, and is still off', async () => {
    const dialog = await start()
    await enterCode(dialog, '000000')
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Koden stämmer inte.')
    expect(verified()).toBe(0)
  })

  it('keeps the code after a lost connection, and sends it once more only once', async () => {
    const dialog = await start()
    state.mock.control.failing.add('challengeAndVerify')
    state.mock.control.errors.challengeAndVerify = OFFLINE
    await enterCode(dialog, '123456')
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Ingen kontakt med servern.')
    expect(within(dialog).getByLabelText('Kod (6 siffror)')).toHaveValue('123456')

    state.mock.control.failing.clear()
    const verify = vi.spyOn(state.mock.supabase.auth.mfa, 'challengeAndVerify')
    const form = dialog.querySelector('form')!
    act(() => { fireEvent.submit(form); fireEvent.submit(form) }) // before React has drawn the first
    await noDialog(SETUP)
    expect(verify).toHaveBeenCalledTimes(1)
    verify.mockRestore()
  })

  it.each([
    ['Avbryt', async (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole('button', { name: 'Avbryt' }))],
    ['Escape', async (dialog: HTMLElement) => { dialog.dispatchEvent(new Event('cancel')) }],
  ])('leaves nothing on the server when it is closed half-way with %s, and can start again', async (_how, close) => {
    const dialog = await start()
    await enterCode(dialog, '12')
    await close(dialog)
    await noDialog(SETUP)
    await waitFor(() => expect(state.mock.control.factors).toEqual([]))
    expect(screen.getByText('Avstängt')).toBeInTheDocument()

    await waitFor(async () => { await userEvent.click(await button('Slå på')); expect(screen.queryByRole('dialog', { name: SETUP })).toBeInTheDocument() })
    expect(within(await setupDialog()).getByLabelText('Kod (6 siffror)')).toHaveValue('')
  })

  it('stays open when someone taps outside it: the key can’t be shown again', async () => {
    const dialog = await start()
    await userEvent.click(dialog)
    expect(screen.getByRole('dialog', { name: SETUP })).toBeInTheDocument()
    expect(state.mock.control.factors).toHaveLength(1)
  })

  it('leaves nothing on the server when a second setup is cancelled, after turning it on and off', async () => {
    await enterCode(await start(), '123456')
    await noDialog(SETUP)
    await userEvent.click(await button('Stäng av'))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Stänga av den extra koden?' })).getByRole('button', { name: 'Stäng av' }))
    await screen.findByText('Avstängt')

    await userEvent.click(await button('Slå på'))
    await userEvent.click(within(await setupDialog()).getByRole('button', { name: 'Avbryt' }))
    await noDialog(SETUP)
    await waitFor(() => expect(state.mock.control.factors).toEqual([]))
  })

  it('shows that it is on when it is closed just as the right code is accepted', async () => {
    const dialog = await start()
    let accept = () => {}
    const real = state.mock.supabase.auth.mfa.challengeAndVerify
    const verify = vi.spyOn(state.mock.supabase.auth.mfa, 'challengeAndVerify').mockImplementation(async (params) => {
      await new Promise<void>((resolve) => { accept = resolve })
      return real(params)
    })
    await enterCode(dialog, '123456')
    dialog.dispatchEvent(new Event('cancel'))
    await noDialog(SETUP)
    accept()
    expect(await screen.findByText('Påslaget')).toBeInTheDocument()
    expect(verified()).toBe(1)
    verify.mockRestore()
  })

  it('never puts the key in storage, the address or the log', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
    const dialog = await start()
    await enterCode(dialog, '000000')
    await within(dialog).findByRole('alert')
    await enterCode(dialog, '123456')
    await noDialog(SETUP)
    const written = JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state, logs.map((spy) => spy.mock.calls)])
    expect(written).not.toContain(MOCK_TOTP_KEY)
    logs.forEach((spy) => spy.mockRestore())
    // Gone from the page as well, once the dialog has faded out.
    await waitFor(() => expect(document.body.textContent).not.toContain(MOCK_TOTP_KEY))
  })

  it('says that it can’t be used when the project has it turned off', async () => {
    state.mock.control.failing.add('enroll')
    state.mock.control.errors.enroll = { message: 'MFA enroll is disabled for TOTP', status: 422, code: 'mfa_totp_enroll_not_enabled' }
    openSettings()
    await userEvent.click(await button('Slå på'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Det går inte att använda en autentiseringsapp med Hemma OS ännu.')
    expect(screen.queryByRole('dialog', { name: SETUP })).not.toBeInTheDocument()
  })

  it('shows that it is on when it was turned on somewhere else in the meantime', async () => {
    openSettings()
    const turnOn = await button('Slå på')
    state.mock.control.factors = [{ ...APP }]
    await userEvent.click(turnOn)
    expect(await screen.findByText('Påslaget')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: SETUP })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('turning off the extra code', () => {
  const turnOff = async () => {
    await userEvent.click(await button('Stäng av'))
    const dialog = await screen.findByRole('dialog', { name: 'Stänga av den extra koden?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stäng av' }))
  }

  it('confirms, and is off when this session has entered a code', async () => {
    Object.assign(state.mock.control, { factors: [{ ...APP }], aal: 'aal2' })
    openSettings()
    await userEvent.click(await button('Stäng av'))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Stänga av den extra koden?' })).getByRole('button', { name: 'Avbryt' }))
    expect(verified()).toBe(1)

    await turnOff()
    expect(await screen.findByText('Avstängt')).toBeInTheDocument()
    expect(verified()).toBe(0)
    expect(screen.queryByRole('dialog', { name: QUESTION })).not.toBeInTheDocument()
  })

  it('asks for a code first when this session has not entered one', async () => {
    state.mock.control.factors = [{ ...APP }]
    openSettings()
    await turnOff()
    const question = await screen.findByRole('dialog', { name: QUESTION })
    expect(verified()).toBe(1)
    await enterCode(question, '123456')
    expect(await screen.findByText('Avstängt')).toBeInTheDocument()
    expect(verified()).toBe(0)
  })

  it('stays on, without an error, when that question is cancelled', async () => {
    state.mock.control.factors = [{ ...APP }]
    openSettings()
    await turnOff()
    await userEvent.click(within(await screen.findByRole('dialog', { name: QUESTION })).getByRole('button', { name: 'Avbryt' }))
    await noDialog(QUESTION)
    expect(screen.getByText('Påslaget')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(verified()).toBe(1)
  })

  it('stays on and says so when it could not be removed', async () => {
    Object.assign(state.mock.control, { factors: [{ ...APP }], aal: 'aal2' })
    state.mock.control.failing.add('unenroll')
    state.mock.control.errors.unenroll = OFFLINE
    openSettings()
    await turnOff()
    expect(await screen.findByRole('alert')).toHaveTextContent('Ingen kontakt med servern.')
    expect(screen.getByText('Påslaget')).toBeInTheDocument()
  })
})

describe('the state in the settings', () => {
  it('does not say "off" when it could not check, and tries again', async () => {
    state.mock.control.failing.add('listFactors')
    state.mock.control.errors.listFactors = OFFLINE
    state.mock.control.factors = [{ ...APP }]
    openSettings()
    expect(await screen.findByRole('alert')).toHaveTextContent('Kunde inte se om det är påslaget.')
    expect(screen.queryByText('Avstängt')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Slå på' })).not.toBeInTheDocument()

    state.mock.control.failing.clear()
    await userEvent.click(await button('Försök igen'))
    expect(await screen.findByText('Påslaget')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('asks the server only when the settings are open', async () => {
    const list = vi.spyOn(state.mock.supabase.auth.mfa, 'listFactors')
    const { rerender } = render(tree(false))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(list).not.toHaveBeenCalled()
    rerender(tree(true))
    expect(await screen.findByText('Avstängt')).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(1)
    list.mockRestore()
  })
})
