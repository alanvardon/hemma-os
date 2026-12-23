// User-facing copy for the pure error builders in lib/ (plan 157): persistence
// failures, email-code sign-in errors, authenticator-code errors, household-
// identity rule rejections and the bank-link result line. Pure — no React,
// stores or Supabase — so the builders take a `Lang` and stay testable in node.
// Swedish strings are the pre-existing copy, byte-identical.
import { defineMessages, pick, type Lang } from './lang'

/** Where a recoverable read failure came from. */
export type WarningSource = 'cloud' | 'cache' | 'backup'
/** What kind of saved data the storage.ts / salary-store readers rejected. */
export type WarningDataKind =
  | 'scenarios' | 'scenariosBackup' | 'session' | 'preferences' | 'preferencesBackup'
  | 'draft' | 'draftPreferences' | 'driftYearly' | 'salary'
/** `tool_state.tool` discriminators that use the single-blob tool store. */
export type WarningTool = 'hushallsbudget' | 'konsultkalkyl' | 'lonevaxling' | 'studentloan'
export type WarningDraftScope = 'all' | 'month'

const svSource: Record<WarningSource, string> = { cloud: 'molnet', cache: 'cachen', backup: 'säkerhetskopian' }
const enSource: Record<WarningSource, string> = { cloud: 'the cloud', cache: 'the cache', backup: 'the backup' }
const svKind: Record<WarningDataKind, string> = {
  scenarios: 'scenarier', scenariosBackup: 'scenarier från säkerhetskopian', session: 'session',
  preferences: 'inställningar', preferencesBackup: 'inställningar från säkerhetskopian',
  draft: 'utkast', draftPreferences: 'utkastets inställningar', driftYearly: 'driftvy', salary: 'löneunderlag',
}
const enKind: Record<WarningDataKind, string> = {
  scenarios: 'scenarios', scenariosBackup: 'scenarios from the backup', session: 'session',
  preferences: 'settings', preferencesBackup: 'settings from the backup',
  draft: 'drafts', draftPreferences: 'draft settings', driftYearly: 'running-costs view', salary: 'salary submissions',
}
// Swedish keeps the raw tool key (pre-existing copy); English gets the tool's name.
const svTool: Record<WarningTool, string> = {
  hushallsbudget: 'Hushållsbudget', konsultkalkyl: 'Konsultkalkyl',
  lonevaxling: 'Löneväxling', studentloan: 'Studielån',
}
const enTool: Record<WarningTool, string> = {
  hushallsbudget: 'Household budget', konsultkalkyl: 'Contractor calculator',
  lonevaxling: 'Salary sacrifice', studentloan: 'Student loan',
}
const svRecords = (n: number) => `${n} ${n === 1 ? 'post' : 'poster'}`
const enRecords = (n: number) => `${n} ${n === 1 ? 'record' : 'records'}`
const svKept = 'Övriga sparade uppgifter finns kvar.'
const enKept = 'Your other saved data is kept.'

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
    warnings: {
      rejected: (k: WarningDataKind, n: number) => `Några sparade ${svKind[k]} kunde inte läsas (${svRecords(n)}). ${svKept}`,
      mortgage: (s: WarningSource) => `Några sparade bolåneuppgifter kunde inte läsas från ${svSource[s]}. ${svKept}`,
      monthEnd: (s: WarningSource) => `Några sparade månadsavslut kunde inte läsas från ${svSource[s]}. ${svKept}`,
      toolInvalid: (t: WarningTool, s: WarningSource) => `Sparade uppgifter för ${svTool[t]} kunde inte läsas från ${svSource[s]}. ${svKept}`,
      emailStatus: 'Kunde inte läsa mejlstatus för månaderna.',
      drafts: (scope: WarningDraftScope) => scope === 'all'
        ? 'Kunde inte hämta inskickade löner som väntar på den andra halvan — försök igen senare.'
        : 'Kunde inte hämta lönerna som skickats in via mejl för den här månaden — visar den vanliga förifyllningen i stället.',
    },
    otp: {
      invalid: 'Koden stämmer inte eller har gått ut. Kontrollera mejlet eller skicka en ny kod.',
      rateLimit: 'För många försök. Vänta en stund och försök igen.',
      network: 'Kunde inte logga in. Kontrollera anslutningen och försök igen.',
    },
    secondFactor: {
      wrongCode: 'Koden stämmer inte. Vänta på nästa kod i appen och försök igen.',
      rateLimit: 'För många försök. Vänta en stund och försök igen.',
      network: 'Ingen kontakt med servern. Kontrollera anslutningen och försök igen.',
      signedOut: 'Din session har gått ut. Logga in igen.',
      notEnabled: 'Det går inte att använda en autentiseringsapp med Hemma OS ännu.',
      unknown: 'Något gick fel. Försök igen.',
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
      offline: 'No connection. The change wasn’t saved to the cloud.',
      auth: 'Your session has expired. Sign in again.',
      conflict: 'The change clashed with a newer version. Reload and try again.',
      validation: 'The change couldn’t be saved. Check the details and try again.',
      invite_ambiguous: 'Several households have invited you. Ask one household to remove its invitation before you continue.',
      household_has_data: 'You can’t join another household while you’re alone in a household with saved data.',
      unknown: 'Couldn’t save the change. Try again.',
    },
    warnings: {
      rejected: (k: WarningDataKind, n: number) => `Some saved ${enKind[k]} couldn’t be read (${enRecords(n)}). ${enKept}`,
      mortgage: (s: WarningSource) => `Some saved mortgage data couldn’t be read from ${enSource[s]}. ${enKept}`,
      monthEnd: (s: WarningSource) => `Some saved month-end settlements couldn’t be read from ${enSource[s]}. ${enKept}`,
      toolInvalid: (t: WarningTool, s: WarningSource) => `Saved data for ${enTool[t]} couldn’t be read from ${enSource[s]}. ${enKept}`,
      emailStatus: 'Couldn’t read the email status for the months.',
      drafts: (scope: WarningDraftScope) => scope === 'all'
        ? 'Couldn’t load submitted salaries waiting for the other half — try again later.'
        : 'Couldn’t load salary entries submitted by email for this month — showing the usual prefill instead.',
    },
    otp: {
      invalid: 'The code is wrong or has expired. Check your email or request a new code.',
      rateLimit: 'Too many attempts. Wait a moment and try again.',
      network: 'Couldn’t sign in. Check your connection and try again.',
    },
    secondFactor: {
      wrongCode: 'That code is wrong. Wait for the next code in the app and try again.',
      rateLimit: 'Too many attempts. Wait a moment and try again.',
      network: 'Couldn’t reach the server. Check your connection and try again.',
      signedOut: 'Your session has expired. Sign in again.',
      notEnabled: 'You can’t use an authenticator app with Hemma OS yet.',
      unknown: 'Something went wrong. Try again.',
    },
    identity: {
      unknownEmail: 'The email address does not belong to the household.',
      duplicateEmail: 'Person A and Person B can’t be the same account.',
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
export type WarningMessages = ReturnType<typeof errorsFor>['warnings']
