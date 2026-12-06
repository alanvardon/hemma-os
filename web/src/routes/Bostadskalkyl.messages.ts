// UI copy for the Bostadskalkyl editor and the scenarios dashboard (plan 158).
// Both routes were English before this layer, so `en` is the original copy
// byte-for-byte and `sv` is new Swedish that reuses the wording of the shared
// components (components/messages.ts, lib/i18n/terms.ts): the mobile bar's
// figure is the same one SummaryColumn labels "Kontantöverskott / underskott".
import { defineMessages } from '../lib/i18n/lang'
import { TERMS, toolNames } from '../lib/i18n/terms'

const T = TERMS

export const bostadMessages = defineMessages({
  sv: {
    documentTitle: 'Bostadskalkyl — Hemma·OS',
    back: ' Scenarier',
    scenarioName: 'Scenarionamn',
    untitledPlaceholder: 'Namnlöst scenario',
    newScenario: 'Nytt scenario',
    allSaved: '✓ Alla ändringar sparade',
    unsavedDraft: 'Osparat utkast — spara det för att behålla det',
    settings: 'Beräkningsinställningar',
    duplicate: 'Duplicera',
    save: 'Spara',
    saveSuffix: ' scenario',
    settingsBound: 'Gäller detta scenario',
    settingsDraft: 'Gäller detta utkast',
    mobileMonthly: 'Månadskostnad',
    mobileBalance: T.kontantoverskott.sv,
  },
  en: {
    documentTitle: `${toolNames.Bostadskalkyl} — Hemma·OS`,
    back: ' Scenarios',
    scenarioName: 'Scenario name',
    untitledPlaceholder: 'Untitled scenario',
    newScenario: 'New scenario',
    allSaved: '✓ All changes saved',
    unsavedDraft: 'Unsaved draft — save it to keep it',
    settings: 'Calculation settings',
    duplicate: 'Duplicate',
    save: 'Save',
    saveSuffix: ' scenario',
    settingsBound: 'Applies to this scenario',
    settingsDraft: 'Applies to this draft',
    mobileMonthly: 'Monthly',
    mobileBalance: 'Surplus / shortfall',
  },
})

export const dashboardMessages = defineMessages({
  sv: {
    documentTitle: 'Bostadskalkyl — Hemma·OS',
    title: 'Bostadskalkyl',
    tagline: 'Dina sparade scenarier — öppna ett för att redigera, eller starta en ny beräkning',
    defaultSettings: 'Standardinställningar för beräkning',
    defaultSettingsSubtitle: 'Används som startvärden för nya scenarier — befintliga behåller sina egna värden',
    newPrefix: '+ Nytt',
    newSuffix: ' scenario',
    newScenario: 'Nytt scenario',
    searchPlaceholder: 'Sök scenarier…',
    searchAria: 'Sök scenarier efter namn',
    sort: 'Sortera',
    sortAria: 'Sortera scenarier',
    sortLabels: {
      recent: 'Senast sparad',
      name: 'Namn',
      price: 'Pris',
      monthly: 'Månadskostnad',
    },
    noMatches: 'Inga träffar',
    count: (n: number) => `${n} ${n === 1 ? 'scenario' : 'scenarier'}`,
    emptyTitle: 'Modellera ditt första bostadsköp',
    emptyText: 'Ett scenario samlar bostadens pris, ditt bolån och din ränta, driftkostnaderna och kontanterna du sätter in — och visar sedan den verkliga månadskostnaden och vad som krävs för att gå runt. Spara hur många du vill och jämför dem sida vid sida.',
    addNew: '+ Nytt scenario',
    unsavedDraft: 'Osparat utkast',
    notSaved: 'Inte sparat än',
    saved: (date: string) => `Sparat ${date}`,
    deleted: (name: string) => `Tog bort “${name}”`,
    noScenariosMatch: (q: string) => `Inga scenarier matchar “${q}”.`,
  },
  en: {
    documentTitle: `${toolNames.Bostadskalkyl} — Hemma·OS`,
    title: toolNames.Bostadskalkyl,
    tagline: 'Your saved scenarios — open one to edit, or start a new calculation',
    defaultSettings: 'Default calculation settings',
    defaultSettingsSubtitle: 'Seeds new scenarios — existing ones keep their own values',
    newPrefix: '+ New',
    newSuffix: ' scenario',
    newScenario: 'New scenario',
    searchPlaceholder: 'Search scenarios…',
    searchAria: 'Search scenarios by name',
    sort: 'Sort',
    sortAria: 'Sort scenarios',
    sortLabels: {
      recent: 'Recently saved',
      name: 'Name',
      price: 'Price',
      monthly: 'Monthly cost',
    },
    noMatches: 'No matches',
    count: (n: number) => `${n} ${n === 1 ? 'scenario' : 'scenarios'}`,
    emptyTitle: 'Model your first home purchase',
    emptyText: 'A scenario captures a property’s price, your mortgage and interest, the running costs and the cash you put in — then shows the true monthly cost and what it takes to break even. Save as many as you like to compare side by side.',
    addNew: '+ New scenario',
    unsavedDraft: 'Unsaved draft',
    notSaved: 'Not saved yet',
    saved: (date: string) => `Saved ${date}`,
    deleted: (name: string) => `Deleted “${name}”`,
    noScenariosMatch: (q: string) => `No scenarios match “${q}”.`,
  },
})
