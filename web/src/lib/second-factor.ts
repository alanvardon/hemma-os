// second-factor.ts — a code from an authenticator app, on top of the email login
// (plan 170, F1). Only bank purchases ask for it, and only for a user who has
// turned it on. The server decides: the `bank-feed` function answers
// `mfa_required`, and the database hides `bank_inbox`. This file tells the app
// where it stands, so that it can ask for the code.
//
// Every function throws the auth error as it is; second-factor-error.ts has the
// words. The key of a setup is returned to the caller and kept nowhere here.
import type { AuthError } from '@supabase/supabase-js'
import { supabase } from './supabase'

/** Shown in the authenticator app, and the name of the factor on the server. */
const NAME = 'Hemma OS'

/** `needed`: turned on, but no code has been entered in this session. */
export type SecondFactorState = 'off' | 'needed' | 'approved'

/** A started setup. Component state only: whoever has the key can make codes. */
export interface SecondFactorSetup {
  factorId: string
  /** An SVG picture as a data: URL. */
  qrCode: string
  key: string
}

export class SecondFactorError extends Error {
  readonly code: 'mfa_required' | 'already_on'
  constructor(code: 'mfa_required' | 'already_on') {
    super(code)
    this.name = 'SecondFactorError'
    this.code = code
  }
}

/** True for every error that a code would solve, whichever layer it is from. */
export function isCodeNeeded(error: unknown): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === 'mfa_required'
}

function unwrap<T>(answer: { data: T; error: null } | { data: null; error: AuthError }): T {
  if (answer.error) throw answer.error
  return answer.data
}

/** From the server: the factors in the local session can be out of date when
    one was added on another device. */
async function listFactors() {
  return unwrap(await supabase.auth.mfa.listFactors()).all
}

/** From the token on this device; no request. */
async function codeEntered(): Promise<boolean> {
  return unwrap(await supabase.auth.mfa.getAuthenticatorAssuranceLevel()).currentLevel === 'aal2'
}

export async function secondFactorState(): Promise<SecondFactorState> {
  if (!(await listFactors()).some((f) => f.status === 'verified')) return 'off'
  return (await codeEntered()) ? 'approved' : 'needed'
}

/** Whether the server would refuse this session. Asks it only when no code has
    been entered here: with one, the answer is no whatever the factors are. */
export async function needsCode(): Promise<boolean> {
  if (await codeEntered()) return false
  return (await listFactors()).some((f) => f.status === 'verified')
}

/** Nothing is asked for until `confirmCode` has turned the setup on. */
export async function startSetup(): Promise<SecondFactorSetup> {
  const factors = await listFactors()
  if (factors.some((f) => f.status === 'verified')) throw new SecondFactorError('already_on')
  // One left from an earlier attempt has the same name, which the server refuses.
  for (const factor of factors) {
    if (factor.factor_type === 'totp') unwrap(await supabase.auth.mfa.unenroll({ factorId: factor.id }))
  }
  const { id, totp } = unwrap(await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: NAME, issuer: NAME }))
  return { factorId: id, qrCode: totp.qr_code, key: totp.secret }
}

/** Removes a setup that was not finished. A failure doesn't matter: it is not in
    use, and the next setup removes it. */
export async function abandonSetup(factorId: string): Promise<void> {
  await supabase.auth.mfa.unenroll({ factorId }).catch(() => {})
}

/** Approves this session, and with `factorId` also turns that setup on. The
    server signs out the user's other sessions that have not entered a code. */
export async function confirmCode(code: string, factorId?: string): Promise<void> {
  const id = factorId ?? (await listFactors()).find((f) => f.factor_type === 'totp' && f.status === 'verified')?.id
  // Turned off on another device in the meantime: there is nothing to confirm.
  if (!id) return
  unwrap(await supabase.auth.mfa.challengeAndVerify({ factorId: id, code }))
  await removeUnfinished().catch(() => {}) // the code was right all the same, and the next one tries again
}

/** The server lets any login of this user finish a setup that was started, also
    one without a code, and then takes that login as approved. It removes others
    when a code is entered, but not one that was started in the same moment. */
async function removeUnfinished(): Promise<void> {
  for (const factor of await listFactors()) {
    if (factor.status === 'unverified') unwrap(await supabase.auth.mfa.unenroll({ factorId: factor.id }))
  }
}

/** Throws `mfa_required` when this session has not entered a code. */
export async function turnOff(): Promise<void> {
  for (const factor of await listFactors()) {
    if (factor.status !== 'verified') continue
    const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id })
    if (error) throw error.code === 'insufficient_aal' ? new SecondFactorError('mfa_required') : error
  }
  // A new token without the approval. If that fails it is still off: without a
  // factor the server no longer looks at the approval.
  await supabase.auth.refreshSession().catch(() => {})
}
