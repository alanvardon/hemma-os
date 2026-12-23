import type { Lang } from './i18n/lang'
import { errorMessages, errorsFor, type WarningMessages } from './i18n/errors'
import { documentLang } from './i18n/docLang'

export type PersistenceErrorCategory =
  | 'offline'
  | 'auth'
  | 'conflict'
  | 'validation'
  | 'invite_ambiguous'
  | 'household_has_data'
  | 'unknown'

interface BackendErrorLike {
  code?: string | number
  message?: string
  status?: number
}

// Swedish message baked into the Error (sv default); display sites that know the
// language use persistenceErrorMessage(error, lang) instead.
const USER_MESSAGES: Record<PersistenceErrorCategory, string> = errorMessages.sv.persistence

export class PersistenceError extends Error {
  readonly category: PersistenceErrorCategory
  /** The change is kept on this device, in the queue. Making it again would save it twice. */
  readonly queued: boolean

  constructor(category: PersistenceErrorCategory, { queued = false } = {}) {
    super(USER_MESSAGES[category])
    this.name = 'PersistenceError'
    this.category = category
    this.queued = queued
  }
}

function classify(error: unknown): PersistenceErrorCategory {
  if (error instanceof PersistenceError) return error.category
  if (error instanceof TypeError) return 'offline'

  const backend = (error && typeof error === 'object' ? error : {}) as BackendErrorLike
  // A DOMException's code is a number: 22 when the browser's storage is full.
  const code = typeof backend.code === 'string' ? backend.code.toUpperCase() : ''
  const message = backend.message?.toLowerCase() ?? ''

  if (code === 'P0003') return 'invite_ambiguous'
  if (code === 'P0004') return 'household_has_data'
  if (backend.status === 401 || backend.status === 403 || code.includes('JWT') || message.includes('jwt')) return 'auth'
  if (backend.status === 409 || code === '23505') return 'conflict'
  if (backend.status === 0 || message.includes('fetch') || message.includes('network') || message.includes('offline')) return 'offline'
  if (backend.status === 400 || code.startsWith('22') || code.startsWith('23')) return 'validation'
  return 'unknown'
}

/** Whether a failed change is kept in this device's queue, to be sent later. */
export function isQueued(error: unknown): boolean {
  return error instanceof PersistenceError && error.queued
}

export function toPersistenceError(error: unknown): PersistenceError {
  return error instanceof PersistenceError ? error : new PersistenceError(classify(error))
}

/** User copy for a failed write. `lang` defaults to Swedish for callers not yet language-aware. */
export function persistenceErrorMessage(error: unknown, lang: Lang = 'sv'): string {
  return errorsFor(lang).persistence[toPersistenceError(error).category]
}

export const PERSISTENCE_ERROR_EVENT = 'hemma:persistence-error'

/** Report an already-handled background write failure to the app-level notice. */
export function reportPersistenceError(error: unknown): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(PERSISTENCE_ERROR_EVENT, {
    detail: { message: persistenceErrorMessage(error, documentLang()) },
  }))
}

/** Report recoverable invalid persisted data while keeping the valid records visible. */
export function reportPersistenceWarning(message: (w: WarningMessages) => string): void {
  if (typeof window === 'undefined') return
  // The app-level notice already handles this event. Warnings are recoverable
  // but still need to be visible, rather than disappearing in a console log.
  window.dispatchEvent(new CustomEvent(PERSISTENCE_ERROR_EVENT, { detail: { message: message(errorsFor(documentLang()).warnings) } }))
}
