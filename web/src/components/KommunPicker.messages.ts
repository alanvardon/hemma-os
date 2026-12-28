import { defineMessages } from '../lib/i18n/lang'

export const m = defineMessages({
  sv: {
    label: 'Din kommun',
    placeholder: 'Sök kommun',
    none: 'Ingen kommun heter så.',
    found: (count: number) => (count === 1 ? '1 kommun' : `${count} kommuner`),
    intro: 'Välj din kommun, så hämtas skatten och byts varje år.',
    follows: (rate: string, year: number) => `${rate} för ${year}. Byts av sig själv varje år.`,
    missing: (asked: number, used: number, rate: string) => `Skatten för ${asked} är inte inlagd än. Vi räknar med ${rate} från ${used}.`,
    next: (rate: string, year: number) => `Från 1 januari ${year} blir den ${rate}.`,
    before: (rate: string, year: number) => `${year} var den ${rate}.`,
    lowest: 'Lägst', highest: 'Högst',
  },
  en: {
    label: 'Your municipality (kommun)',
    placeholder: 'Search for a municipality',
    none: 'No municipality has that name.',
    found: (count: number) => (count === 1 ? '1 municipality' : `${count} municipalities`),
    intro: 'Choose your municipality, and the tax is filled in and changes every year.',
    follows: (rate: string, year: number) => `${rate} for ${year}. Changes by itself every year.`,
    missing: (asked: number, used: number, rate: string) => `The tax for ${asked} has not been added yet. We use ${rate} from ${used}.`,
    next: (rate: string, year: number) => `From 1 January ${year} it is ${rate}.`,
    before: (rate: string, year: number) => `In ${year} it was ${rate}.`,
    lowest: 'Lowest', highest: 'Highest',
  },
})
