import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MOCK_TOTP_CODE, MOCK_TOTP_KEY, type createSupabaseMock } from './testSupabaseMock'
import {
  abandonSetup, confirmCode, isCodeNeeded, needsCode, secondFactorState, startSetup, turnOff,
} from './second-factor'

const state = vi.hoisted(() => ({ mock: undefined as unknown as ReturnType<typeof createSupabaseMock> }))
vi.mock('./supabase', async () => {
  const { createSupabaseMock: createMock } = await import('./testSupabaseMock')
  state.mock = createMock()
  return { supabase: state.mock.supabase }
})

const VERIFIED = { id: 'phone-app', factor_type: 'totp', status: 'verified', friendly_name: 'Hemma OS' } as const
const UNFINISHED = { id: 'left-over', factor_type: 'totp', status: 'unverified', friendly_name: 'Hemma OS' } as const
const OFFLINE = { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' }

beforeEach(() => {
  const { control } = state.mock
  control.failing.clear()
  control.errors = {}
  control.factors = []
  control.aal = 'aal1'
})

function offline(call: string) {
  state.mock.control.failing.add(call)
  state.mock.control.errors[call] = OFFLINE
}

describe('the state for this user and session', () => {
  it.each([
    ['off', 'no factor', [], 'aal1'],
    ['off', 'a setup that was never finished', [UNFINISHED], 'aal1'],
    ['needed', 'a factor, and no code in this session', [VERIFIED], 'aal1'],
    ['approved', 'a factor, and a code in this session', [VERIFIED], 'aal2'],
    ['off', 'a factor turned off elsewhere after a code here', [], 'aal2'],
  ] as const)('is %s with %s', async (expected, _what, factors, aal) => {
    Object.assign(state.mock.control, { factors: [...factors], aal })
    expect(await secondFactorState()).toBe(expected)
    expect(await needsCode()).toBe(expected === 'needed')
  })

  it('fails when the server cannot be asked, instead of saying that there is no factor', async () => {
    offline('listFactors')
    await expect(secondFactorState()).rejects.toMatchObject(OFFLINE)
    await expect(needsCode()).rejects.toMatchObject(OFFLINE)
  })

  it('does not ask the server when this session has entered a code', async () => {
    Object.assign(state.mock.control, { factors: [VERIFIED], aal: 'aal2' })
    offline('listFactors')
    expect(await needsCode()).toBe(false)
  })
})

describe('setup', () => {
  it('gives the key and the picture, and asks for nothing until a code is confirmed', async () => {
    const setup = await startSetup()
    expect(setup).toEqual({ factorId: expect.any(String), key: MOCK_TOTP_KEY, qrCode: expect.stringMatching(/^data:image\/svg\+xml/) })
    expect(state.mock.control.factors).toEqual([expect.objectContaining({ friendly_name: 'Hemma OS', status: 'unverified' })])
    expect(await secondFactorState()).toBe('off')

    await confirmCode(MOCK_TOTP_CODE, setup.factorId)
    expect(await secondFactorState()).toBe('approved')
  })

  it('names Hemma OS as the issuer, so the entry in the app says what it is for', async () => {
    const enroll = vi.spyOn(state.mock.supabase.auth.mfa, 'enroll')
    await startSetup()
    expect(enroll).toHaveBeenCalledWith({ factorType: 'totp', friendlyName: 'Hemma OS', issuer: 'Hemma OS' })
    enroll.mockRestore()
  })

  it('removes a setup left over from an earlier attempt first', async () => {
    state.mock.control.factors = [UNFINISHED]
    const setup = await startSetup()
    expect(state.mock.control.factors.map((f) => f.id)).toEqual([setup.factorId])
  })

  it('does not add a second factor when one was turned on somewhere else', async () => {
    state.mock.control.factors = [VERIFIED]
    await expect(startSetup()).rejects.toMatchObject({ code: 'already_on' })
    expect(state.mock.control.factors).toEqual([VERIFIED])
  })

  it('fails when setup is not turned on for the project', async () => {
    state.mock.control.failing.add('enroll')
    state.mock.control.errors.enroll = { message: 'x', status: 422, code: 'mfa_totp_enroll_not_enabled' }
    await expect(startSetup()).rejects.toMatchObject({ code: 'mfa_totp_enroll_not_enabled' })
  })

  it('leaves nothing behind when it is abandoned, and does not mind a lost connection', async () => {
    const setup = await startSetup()
    await abandonSetup(setup.factorId)
    expect(state.mock.control.factors).toEqual([])

    offline('unenroll')
    await expect(abandonSetup(setup.factorId)).resolves.toBeUndefined()
  })
})

describe('confirming a code', () => {
  beforeEach(() => { state.mock.control.factors = [VERIFIED] })

  it('approves the session', async () => {
    await confirmCode(MOCK_TOTP_CODE)
    expect(await secondFactorState()).toBe('approved')
  })

  it('throws on a wrong code, and the session still needs one', async () => {
    await expect(confirmCode('000000')).rejects.toMatchObject({ code: 'mfa_verification_failed' })
    expect(await secondFactorState()).toBe('needed')
  })

  // One started from another login of this user in the same moment. It could be
  // finished there later, and would then count as a code.
  it.each([
    ['at setup', 'own'],
    ['later', undefined],
  ])('removes every unfinished setup once the code is right: %s', async (_when, factorId) => {
    const own = { ...VERIFIED, id: 'own', status: factorId ? 'unverified' as const : 'verified' as const }
    state.mock.control.factors = [{ ...UNFINISHED }, own, { ...UNFINISHED, id: 'left-over-2', friendly_name: 'Something else' }]
    await confirmCode(MOCK_TOTP_CODE, factorId)
    expect(state.mock.control.factors).toMatchObject([{ id: 'own', status: 'verified' }])
    expect(await secondFactorState()).toBe('approved')
  })

  it('removes nothing after a wrong code', async () => {
    state.mock.control.factors = [{ ...VERIFIED }, { ...UNFINISHED }]
    await expect(confirmCode('000000')).rejects.toMatchObject({ code: 'mfa_verification_failed' })
    expect(state.mock.control.factors).toHaveLength(2)
  })

  it('is still right when the unfinished setup could not be removed; the next code tries again', async () => {
    state.mock.control.factors = [{ ...VERIFIED }, { ...UNFINISHED }]
    offline('unenroll')
    await expect(confirmCode(MOCK_TOTP_CODE)).resolves.toBeUndefined()
    expect(await secondFactorState()).toBe('approved')
    state.mock.control.failing.clear()
    await confirmCode(MOCK_TOTP_CODE)
    expect(state.mock.control.factors).toHaveLength(1)
  })

  it('has nothing to confirm when the factor was turned off somewhere else', async () => {
    state.mock.control.factors = []
    await expect(confirmCode('000000')).resolves.toBeUndefined()
  })
})

describe('turning it off', () => {
  it('removes the factor and drops the approval', async () => {
    Object.assign(state.mock.control, { factors: [VERIFIED], aal: 'aal2' })
    await turnOff()
    expect(state.mock.control).toMatchObject({ factors: [], aal: 'aal1' })
    expect(await secondFactorState()).toBe('off')
  })

  it('asks for a code first when this session has not entered one', async () => {
    state.mock.control.factors = [VERIFIED]
    const refused = await turnOff().catch((error: unknown) => error)
    expect(isCodeNeeded(refused)).toBe(true)
    expect(state.mock.control.factors).toEqual([VERIFIED])
  })

  it('is off even if the session could not be renewed afterwards', async () => {
    Object.assign(state.mock.control, { factors: [VERIFIED], aal: 'aal2' })
    offline('refreshSession')
    await turnOff()
    expect(await secondFactorState()).toBe('off')
  })

  it('throws when the factor could not be removed', async () => {
    Object.assign(state.mock.control, { factors: [VERIFIED], aal: 'aal2' })
    offline('unenroll')
    await expect(turnOff()).rejects.toMatchObject(OFFLINE)
  })
})
