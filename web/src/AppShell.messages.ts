// Copy for the app shell's Suspense fallbacks (plan 157).
import { defineMessages } from './lib/i18n/lang'
import { toolNames } from './lib/i18n/terms'

export const m = defineMessages({
  sv: { openingCv: 'Öppnar CV-redigeraren…' },
  en: { openingCv: `Opening the ${toolNames['CV-redigerare']}…` },
})
