import { BankFeedClientError } from '../../lib/bank-feed-store'

/** Swedish user-facing message for a failed bank-feed call. */
export function bankErrorMessage(err: unknown): string {
  const code = err instanceof BankFeedClientError ? err.code : 'unknown'
  switch (code) {
    case 'bank_unavailable': return 'Banken svarar inte just nu — försök igen senare eller ladda upp en CSV'
    case 'unauthorized': return 'Din session har gått ut. Logga in igen.'
    case 'network': return 'Ingen anslutning. Försök igen.'
    case 'invalid_state': return 'Kopplingen kunde inte slutföras — försök igen'
    default: return 'Något gick fel. Försök igen.'
  }
}
