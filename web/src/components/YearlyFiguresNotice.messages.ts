// UI copy for YearlyFiguresNotice. Not in messages.ts, which the home page waits
// for: only tools show this notice.
import { defineMessages } from '../lib/i18n/lang'

export const m = defineMessages({
  sv: {
    title: 'Årliga belopp',
    dividendAllowance: (year: number, amount: string, now: number, current: string) =>
      `Du räknar med ${year} års gränsbelopp, ${amount}\u00a0kr. För ${now} är det ${current}\u00a0kr.`,
    propertyFeeCap: (year: number, amount: string, now: number, current: string) =>
      `Du räknar med ${year} års takbelopp för fastighetsavgiften, ${amount}\u00a0kr. För ${now} är det ${current}\u00a0kr.`,
    updateYear: (now: number) => `Uppdatera till ${now}`,
    rate: (old: string, from: string, to: string, current: string, since: string) =>
      `Du räknar med räntan ${old}\u00a0%, som gällde ${from} till ${to}. Den senaste är ${current}\u00a0% från ${since}.`,
    updateRate: (current: string) => `Uppdatera räntan till ${current}\u00a0%`,
    threshold: (old: string, from: string, to: string, current: string, since: string) =>
      `Du räknar med inkomstgränsen £${old}, som gällde ${from} till ${to}. Den senaste är £${current} från ${since}. Jämför med ditt senaste brev från SLC. Beloppet där kan vara ett annat.`,
    updateThreshold: (current: string) => `Uppdatera gränsen till £${current}`,
    startYear: (old: number, now: number) =>
      `Prognosen räknar från ${old}. Nu är det ${now}. Kontrollera också att skulden stämmer.`,
    updateStartYear: (now: number) => `Räkna från ${now}`,
    missingYear: (asked: number, used: number) => `${asked} års belopp är inte inlagda än. Vi räknar med ${used} års.`,
    missingPlan1: 'Nya uppgifter för Plan 1 är inte inlagda än. Vi räknar med de senast kända.',
  },
  en: {
    title: 'Yearly figures',
    dividendAllowance: (year: number, amount: string, now: number, current: string) =>
      `You are using the ${year} dividend allowance (gränsbelopp), ${amount}\u00a0kr. For ${now} it is ${current}\u00a0kr.`,
    propertyFeeCap: (year: number, amount: string, now: number, current: string) =>
      `You are using the ${year} property fee (fastighetsavgift) cap, ${amount}\u00a0kr. For ${now} it is ${current}\u00a0kr.`,
    updateYear: (now: number) => `Update to ${now}`,
    rate: (old: string, from: string, to: string, current: string, since: string) =>
      `You are using the ${old}% interest rate, which applied ${from} to ${to}. The latest is ${current}% from ${since}.`,
    updateRate: (current: string) => `Update the rate to ${current}%`,
    threshold: (old: string, from: string, to: string, current: string, since: string) =>
      `You are using the £${old} threshold, which applied ${from} to ${to}. The latest is £${current} from ${since}. Check it against your latest letter from SLC. The amount there can differ.`,
    updateThreshold: (current: string) => `Update the threshold to £${current}`,
    startYear: (old: number, now: number) =>
      `The forecast starts in ${old}. It is now ${now}. Also check that the balance is right.`,
    updateStartYear: (now: number) => `Start from ${now}`,
    missingYear: (asked: number, used: number) => `The ${asked} amounts have not been added yet. We use the ${used} amounts.`,
    missingPlan1: 'New Plan 1 figures have not been added yet. We use the latest known ones.',
  },
})
