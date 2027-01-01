// UI copy for the public #/overforing/<token> page (plan 172). Pure and
// import-light: TransferConfirmPage.import-boundary.test.ts forbids this
// module from reaching stores or Supabase. The invalid-link / load-error /
// retry / go-to-app copy is shared with the salary page (SalarySubmitPage.messages).
import { defineMessages } from '../lib/i18n/lang'

export const m = defineMessages({
  sv: {
    title: 'Bekräfta överföring',
    docTitle: 'Bekräfta överföring — Hemma·OS',
    awaiting: (payer: string, amount: string, payee: string, month: string) =>
      `${payer}, bekräfta att du har fört över ${amount} till ${payee}${month && ` för ${month}`}.`,
    hint: 'Det här är en bekräftelse i Hemma OS. Själva överföringen gör du i din bank.',
    confirm: 'Jag har fört över pengarna',
    confirming: 'Bekräftar …',
    confirmError: 'Det gick inte att bekräfta — kontrollera anslutningen och försök igen.',
    confirmedTitle: 'Överföringen är bekräftad',
    confirmed: 'Tack — överföringen är bekräftad.',
    confirmedOn: (date: string) => `Bekräftad ${date}.`,
    changedTitle: 'Beloppet har ändrats',
    changed: (month: string) =>
      `Beloppet för ${month} har ändrats sedan mejlet skickades. Öppna Löner för att se det nya beloppet.`,
    openLoner: 'Öppna Löner',
    changedSettlement: (name: string) =>
      `Beloppet${name && ` för ${name}`} har ändrats sedan mejlet skickades. Öppna Månadsavslut för att se det nya beloppet.`,
    openMonthEnd: 'Öppna Månadsavslut',
    invalidMessage: 'Länken har gått ut eller gäller inte längre. Logga in på Hemma OS och bekräfta överföringen i Löner eller Månadsavslut.',
  },
  en: {
    title: 'Confirm transfer',
    docTitle: 'Confirm transfer — Hemma·OS',
    awaiting: (payer: string, amount: string, payee: string, month: string) =>
      `${payer}, confirm that you have transferred ${amount} to ${payee}${month && ` for ${month}`}.`,
    hint: 'This is a confirmation in Hemma OS. You make the transfer itself in your bank.',
    confirm: 'I have transferred the money',
    confirming: 'Confirming…',
    confirmError: 'Could not confirm — check your connection and try again.',
    confirmedTitle: 'Transfer confirmed',
    confirmed: 'Thank you — the transfer is confirmed.',
    confirmedOn: (date: string) => `Confirmed ${date}.`,
    changedTitle: 'The amount has changed',
    changed: (month: string) =>
      `The amount for ${month} has changed since the email was sent. Open Salaries to see the new amount.`,
    openLoner: 'Open Salaries',
    changedSettlement: (name: string) =>
      `The amount${name && ` for ${name}`} has changed since the email was sent. Open Month-end to see the new amount.`,
    openMonthEnd: 'Open Month-end',
    invalidMessage: 'This link has expired or is no longer valid. Log in to Hemma OS and confirm the transfer in Salaries or Month-end.',
  },
})
