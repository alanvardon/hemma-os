// @vitest-environment jsdom
// The return from the bank (plan 169), and the code it can need (plan 170). The
// code and state of the return work once, so a refused try must be repeated with
// the same ones, and they must never be put anywhere but in memory.
import { StrictMode } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BankFeedClientError, completeLink } from '../lib/bank-feed-store'
import { takeBankNotice } from '../lib/bank-callback'
import { confirmCode } from '../lib/second-factor'
import BankCallbackHandler from './BankCallbackHandler'
import { SecondFactorProvider } from './useSecondFactor'

vi.mock('../lib/bank-feed-store', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/bank-feed-store')>(), completeLink: vi.fn(),
}))
vi.mock('../lib/second-factor', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/second-factor')>(), confirmCode: vi.fn(),
}))

const refused = new BankFeedClientError('mfa_required')
const question = () => screen.findByRole('dialog', { name: 'Bekräfta med din autentiseringsapp' })
const enterCode = async () => userEvent.type(within(await question()).getByLabelText('Kod (6 siffror)'), '123456')

function returnFromBank(query = '?code=bank-code-1&state=bank-state-1') {
  window.history.replaceState(null, '', '/' + query)
  render(<StrictMode><SecondFactorProvider><BankCallbackHandler /></SecondFactorProvider></StrictMode>)
}
async function notice() {
  await waitFor(() => expect(window.location.hash).toBe('#/manadsavslut'))
  return takeBankNotice()
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  takeBankNotice()
  vi.mocked(confirmCode).mockResolvedValue(undefined)
})

describe('BankCallbackHandler', () => {
  it('finishes the link without a question when no code is needed', async () => {
    vi.mocked(completeLink).mockResolvedValue({ linked: 1, renewed: 0, skipped: [] })
    returnFromBank()
    expect(await notice()).toBe('1 konto kopplat')
    expect(completeLink).toHaveBeenCalledTimes(1)
  })

  it('asks for the code, then sends the same code and state once more', async () => {
    vi.mocked(completeLink).mockRejectedValueOnce(refused).mockResolvedValue({ linked: 2, renewed: 0, skipped: [] })
    returnFromBank()
    await question()
    expect(window.location.search).toBe('')
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.history.state])).not.toMatch(/bank-(code|state)/)

    await enterCode()
    expect(await notice()).toBe('2 konton kopplade')
    expect(vi.mocked(completeLink).mock.calls).toEqual([['bank-code-1', 'bank-state-1'], ['bank-code-1', 'bank-state-1']])
  })

  it('says that the connection was cancelled when the user cancels the code', async () => {
    vi.mocked(completeLink).mockRejectedValue(refused)
    returnFromBank()
    await userEvent.click(within(await question()).getByRole('button', { name: 'Avbryt' }))
    expect(await notice()).toBe('Bankkopplingen avbröts')
    expect(completeLink).toHaveBeenCalledTimes(1)
  })

  it('says that it failed when the second try fails', async () => {
    vi.mocked(completeLink).mockRejectedValueOnce(refused).mockRejectedValue(new BankFeedClientError('invalid_state'))
    returnFromBank()
    await enterCode()
    expect(await notice()).toBe('Kopplingen kunde inte slutföras — försök igen')
  })

  it('does nothing without a return from the bank', () => {
    returnFromBank('?utm=1')
    expect(completeLink).not.toHaveBeenCalled()
    expect(window.location.search).toBe('?utm=1')
  })
})
