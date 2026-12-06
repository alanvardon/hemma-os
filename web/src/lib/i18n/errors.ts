// User-facing copy for the pure error builders in lib/ (plan 157): persistence
// failures, email-code sign-in errors, household-identity rule rejections and
// the bank-link result line. Pure — no React, stores or Supabase — so the
// builders take a `Lang` and stay testable in node. Swedish strings are the
// pre-existing copy, byte-identical.
import { defineMessages, pick, type Lang } from './lang'

export const errorMessages = defineMessages({
  sv: {
    persistence: {
      offline: 'Ingen anslutning. Ändringen sparades inte i molnet.',
      auth: 'Din session har gått ut. Logga in igen.',
      conflict: 'Ändringen krockade med en nyare version. Ladda om och försök igen.',
      validation: 'Ändringen kunde inte sparas. Kontrollera uppgifterna och försök igen.',
      invite_ambiguous: 'Flera hushåll har bjudit in dig. Be ett hushåll ta bort sin inbjudan innan du fortsätter.',
      household_has_data: 'Du kan inte gå med i ett annat hushåll medan du är ensam i ett hushåll med sparad data.',
      unknown: 'Kunde inte spara ändringen. Försök igen.',
    },
    otp: {
      invalid: 'Koden stämmer inte eller har gått ut. Kontrollera mejlet eller skicka en ny kod.',
      rateLimit: 'För många försök. Vänta en stund och försök igen.',
      network: 'Kunde inte logga in. Kontrollera anslutningen och försök igen.',
    },
    identity: {
      unknownEmail: 'E-postadressen tillhör inte hushållet.',
      duplicateEmail: 'Person A och Person B kan inte vara samma konto.',
      invalidName: 'Namnet får vara högst 60 tecken.',
    },
    bankLink: {
      none: 'Inga konton kopplades',
      linked: (n: number) => n + (n === 1 ? ' konto kopplat' : ' konton kopplade'),
      skipped: (n: number) => ' · ' + n + ' hoppades över (inte SEK)',
    },
  },
  en: {
    persistence: {
      offline: 'No connection. The change was not saved to the cloud.',
      auth: 'Your session has expired. Sign in again.',
      conflict: 'The change conflicted with a newer version. Reload and try again.',
      validation: 'The change could not be saved. Check the details and try again.',
      invite_ambiguous: 'Several households have invited you. Ask one household to withdraw its invitation before you continue.',
      household_has_data: 'You cannot join another household while you are alone in a household with saved data.',
      unknown: 'Could not save the change. Try again.',
    },
    otp: {
      invalid: 'The code is wrong or has expired. Check your email or request a new code.',
      rateLimit: 'Too many attempts. Wait a moment and try again.',
      network: 'Could not sign in. Check your connection and try again.',
    },
    identity: {
      unknownEmail: 'The email address does not belong to the household.',
      duplicateEmail: 'Person A and Person B cannot be the same account.',
      invalidName: 'The name can be at most 60 characters.',
    },
    bankLink: {
      none: 'No accounts were connected',
      linked: (n: number) => n + (n === 1 ? ' account connected' : ' accounts connected'),
      skipped: (n: number) => ' · ' + n + ' skipped (not SEK)',
    },
  },
})

export const errorsFor = (lang: Lang) => pick(errorMessages, lang)
