// UI copy for Hushållsbudget: its name, its questions, the lines about the mortgage
// and the salaries, and the salary column that Löner and the salary page also use.
// (hushallsbudget/messages.ts has the four views.)
//
// Never translated here: persisted names (see hushallsbudgetDefaults.ts for the
// system defaults that display translated while unedited), person names, and amounts
// (sv-SE in both languages).
import { defineMessages } from '../lib/i18n/lang'
import { TERMS, toolNames } from '../lib/i18n/terms'

const T = TERMS

export const m = defineMessages({
  sv: {
    toolName: 'Hushållsbudget',
    docTitle: 'Hushållsbudget — Hemma·OS',
    resetConfirmTitle: 'Återställa budgeten till exempeldata?',
    resetConfirmMessage: 'Dina nuvarande rader ersätts.',
    resetConfirmLabel: 'Återställ',
    salaryRow: {
      label: 'Löner för ',
      open: 'Öppna Löner',
      complete: 'Klar',
      zeroTotal: 'Summan är 0 kr',
      waitingFor: (name: string) => `Väntar på ${name}`,
      waitingMonth: 'Väntar på att månaden slutförs',
      notSubmitted: 'Ej inskickad',
      awaitingTransfer: ' · väntar på överföring',
    },
    mortgage: {
      gapTitle: 'Bolånesiffrorna kunde inte uppdateras.',
      gapParts: (n: number) =>
        (n === 1 ? 'En lånedel' : n + ' lånedelar') + ' saknar räntevillkor för idag — tidigare värden behålls.',
      openTool: 'Öppna Bolånekoll',
      turnOff: 'Stäng av synk',
      syncOff: 'Bolån-synk är avstängd',
      turnOn: 'Slå på igen',
      hint: 'Din manuella bolånerad räknas också med i totalen — ta bort den om den nu dubblas.',
      hintDismiss: 'Ok, göm',
    },
    salaryColumn: {
      emailTag: 'Inskickad via e-post',
      labelPlaceholder: 't.ex. Lön, Barnbidrag, skatt',
      labelAria: 'Inkomstens namn',
      amountAria: 'Belopp, kr',
      removeAria: 'Ta bort inkomst',
      add: '+ Lägg till inkomst',
    },
  },
  en: {
    toolName: toolNames.Hushållsbudget,
    docTitle: `${toolNames.Hushållsbudget} — Hemma·OS`,
    resetConfirmTitle: 'Reset the budget to the example data?',
    resetConfirmMessage: 'Your current rows will be replaced.',
    resetConfirmLabel: 'Reset',
    salaryRow: {
      label: 'Salaries for ',
      open: `Open ${toolNames.Löner}`,
      complete: 'Complete',
      zeroTotal: 'The total is 0 kr',
      waitingFor: (name: string) => `Waiting for ${name}`,
      waitingMonth: 'Waiting for the month to be completed',
      notSubmitted: 'Not submitted',
      awaitingTransfer: ' · waiting for the transfer',
    },
    mortgage: {
      gapTitle: 'The mortgage figures could not be updated.',
      gapParts: (n: number) =>
        (n === 1 ? 'One loan part (lånedel)' : n + ' loan parts (lånedelar)') +
        ` ${n === 1 ? 'has' : 'have'} no ${T.rantevillkor.en} for today — previous values are kept.`,
      openTool: `Open ${toolNames.Bolånekoll}`,
      turnOff: 'Turn off sync',
      syncOff: 'Mortgage sync is off',
      turnOn: 'Turn back on',
      hint: 'Your manual mortgage row is also counted in the total — remove it if it is now doubled.',
      hintDismiss: 'OK, hide',
    },
    salaryColumn: {
      emailTag: 'Submitted via email',
      labelPlaceholder: 'e.g. Lön, Barnbidrag, skatt',
      labelAria: 'Income name',
      amountAria: 'Amount, kr',
      removeAria: 'Remove income',
      add: '+ Add income',
    },
  },
})
