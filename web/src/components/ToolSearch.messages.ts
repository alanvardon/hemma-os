// UI copy for the tool search. Not in messages.ts, which the home page waits for.
import { defineMessages } from '../lib/i18n/lang'

export const m = defineMessages({
  sv: {
    label: 'Gå till ett verktyg',
    current: 'Öppet nu',
    none: 'Inget verktyg heter så.',
  },
  en: {
    label: 'Go to a tool',
    current: 'Open now',
    none: 'No tool with that name.',
  },
})
