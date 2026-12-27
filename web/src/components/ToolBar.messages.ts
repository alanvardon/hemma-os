// UI copy for ToolBar and its display menu. Not in messages.ts, which the home
// page loads: only tools have a ToolBar.
import { defineMessages } from '../lib/i18n/lang'

export const m = defineMessages({
  sv: {
    toolBar: {
      switchTool: 'Byt verktyg',
      tabs: 'Vyer',
      add: 'Lägg till',
      more: 'Mer',
    },
    displayMenu: {
      dark: 'Mörka färger',
      light: 'Ljusa färger',
      otherLanguage: 'English',
    },
  },
  en: {
    toolBar: {
      switchTool: 'Switch tool',
      tabs: 'Views',
      add: 'Add',
      more: 'More',
    },
    displayMenu: {
      dark: 'Dark colours',
      light: 'Light colours',
      otherLanguage: 'Svenska',
    },
  },
})
