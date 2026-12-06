// UI copy for the public #/lon/<token> page (plan 157). Pure and import-light:
// SalarySubmitPage.import-boundary.test.ts forbids this module from reaching
// stores or Supabase. English is the pre-existing copy, byte-identical;
// Swedish is authored here (Löner's wording is reused where the same words
// appear, e.g. the income-column strings).
// Pure, import-free module shared with the Deno edge function (plan 132); the
// existing Vitest suite already imports it the same way (relative path,
// `allowImportingTsExtensions` in tsconfig.app.json).
import { monthLabelEn } from '../../../supabase/functions/_shared/salary-reminder-logic.ts'
import { defineMessages, type Lang } from '../lib/i18n/lang'

/** `2026-10` → "October 2026" (en) / "oktober 2026" (sv); malformed input is shown as-is. */
export function monthLabel(month: string, lang: Lang): string {
  if (lang === 'en') return monthLabelEn(month)
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!match) return month
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1))
    .toLocaleDateString('sv-SE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}


export const m = defineMessages({
  sv: {
    submitTitle: 'Skicka in din lön',
    docTitle: 'Skicka in din lön — Hemma·OS',
    goToApp: 'Gå till Hemma OS',
    invalidTitle: 'Länken gäller inte längre',
    invalidMessage: 'Länken har gått ut eller gäller inte längre. Logga in på Hemma OS för att skicka in.',
    loadError: 'Det gick inte att öppna länken — kontrollera anslutningen och försök igen.',
    retry: 'Försök igen',
    alreadyLoggedTitle: 'Redan loggad',
    alreadyLogged: (month: string) => `${month} är redan loggad.`,
    finalizedTitle: 'Inskickad',
    finalized: (month: string) => `Båda lönerna är inne — ${month} är loggad.`,
    intro: 'Fyll i vad du tjänade den här månaden. Din partner får en egen länk — inget här delas med hen.',
    note: 'Anteckning',
    optional: '(valfritt)',
    notePlaceholder: 't.ex. bonus, föräldraledighet …',
    submitted: 'Sparat. Väntar på din partner — du kan fortfarande ändra tills hen skickar in.',
    zeroTotal: 'Båda posterna är 0 kr — öppna Hemma OS för att slutföra den här månaden.',
    saveFailed: 'Det gick inte att spara — kontrollera anslutningen och försök igen.',
    saving: 'Sparar …',
    confirm: 'Bekräfta och spara',
    column: {
      emailTag: 'Inskickad via e-post',
      labelPlaceholder: 't.ex. Lön, Barnbidrag, skatt',
      labelAria: 'Inkomstens namn',
      amountAria: 'Belopp, kr',
      removeAria: 'Ta bort inkomst',
      add: '+ Lägg till inkomst',
    },
    // Server validation messages are English; map the known ones.
    validation: (message: string) => {
      let r: RegExpExecArray | null
      if ((r = /^At most (\d+) income rows/.exec(message))) return `Högst ${r[1]} inkomstrader.`
      if ((r = /^Income name must be at most (\d+)/.exec(message))) return `Inkomstens namn får vara högst ${r[1]} tecken.`
      if (/^Income name must be text/.test(message)) return 'Inkomstens namn måste vara text.'
      if (/^Amount must be a number/.test(message)) return 'Beloppet måste vara ett tal.'
      if (/^Amount must be at most/.test(message)) return 'Beloppet får vara högst 10 000 000 kr åt vardera hållet.'
      if ((r = /^Note must be at most (\d+)/.exec(message))) return `Anteckningen får vara högst ${r[1]} tecken.`
      if (/^Note must be text/.test(message)) return 'Anteckningen måste vara text.'
      return 'Det gick inte att spara — kontrollera uppgifterna och försök igen.'
    },
  },
  en: {
    submitTitle: 'Submit your salary',
    docTitle: 'Submit your salary — Hemma·OS',
    goToApp: 'Go to Hemma OS',
    invalidTitle: 'Link no longer valid',
    invalidMessage: 'This link has expired or is no longer valid. Log in to Hemma OS to submit.',
    loadError: 'Could not load this link — check your connection and try again.',
    retry: 'Retry',
    alreadyLoggedTitle: 'Already logged',
    alreadyLogged: (month: string) => `${month} is already logged.`,
    finalizedTitle: 'Submitted',
    finalized: (month: string) => `Both salaries are in — ${month} is logged.`,
    intro: 'Enter what you earned this month. Your partner gets their own link — nothing here is shared with them.',
    note: 'Note',
    optional: '(optional)',
    notePlaceholder: 'e.g. bonus, parental leave…',
    submitted: 'Saved. Waiting for your partner — you can still edit until they submit.',
    zeroTotal: 'Both entries are 0 kr — open Hemma OS to finish this month.',
    saveFailed: 'Could not save — check your connection and try again.',
    saving: 'Saving…',
    confirm: 'Confirm & save',
    column: {
      emailTag: 'Submitted via email',
      labelPlaceholder: 'e.g. Lön, Barnbidrag, skatt',
      labelAria: 'Income name',
      amountAria: 'Amount, kr',
      removeAria: 'Remove income',
      add: '+ Add income',
    },
    validation: (message: string) => message,
  },
})
