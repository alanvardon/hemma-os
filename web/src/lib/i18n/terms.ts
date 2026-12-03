// Financial / statutory / housing glossary (plan 155). One table so the same
// Swedish term is never translated two ways across tools. English renders the
// Swedish statutory term in brackets — "Amortisation (amortering)" — so the
// owner can still match it to bank statements and Skatteverket. Every term the
// per-tool translation sweeps (plans 156–159) meet is added HERE, not inline.
//
// Wording is semantic (AGENTS.md): the observed / estimate / forecast /
// hypothetical / synced labels get explicit entries so the distinction between
// them survives translation.

export interface Term { sv: string; en: string }

export const TERMS = {
  // Mortgages and housing
  amortering: { sv: 'Amortering', en: 'Amortisation (amortering)' },
  amorteringskrav: { sv: 'Amorteringskrav', en: 'Amortisation requirement (amorteringskrav)' },
  ranteavdrag: { sv: 'Ränteavdrag', en: 'Interest deduction (ränteavdrag)' },
  kontantinsats: { sv: 'Kontantinsats', en: 'Down payment (kontantinsats)' },
  bolanetak: { sv: 'Bolånetak', en: 'Mortgage cap (bolånetak)' },
  lagfart: { sv: 'Lagfart', en: 'Stamp duty (lagfart)' },
  pantbrev: { sv: 'Pantbrev', en: 'Mortgage deed (pantbrev)' },
  fastighetsavgift: { sv: 'Fastighetsavgift', en: 'Property fee (fastighetsavgift)' },
  driftkostnad: { sv: 'Driftkostnad', en: 'Running costs (driftkostnad)' },
  smahus: { sv: 'Småhus', en: 'Detached house (småhus)' },
  belaningsgrad: { sv: 'Belåningsgrad', en: 'Loan-to-value (belåningsgrad)' },
  styrranta: { sv: 'Styrränta', en: 'Policy rate (styrränta)' },
  // Tax and savings
  isk: { sv: 'ISK', en: 'Investment savings account (ISK)' },
  skatteverket: { sv: 'Skatteverket', en: 'Swedish Tax Agency (Skatteverket)' },
  // Value provenance — keep these distinct in every language.
  observed: { sv: 'Observerat', en: 'Observed' },
  estimate: { sv: 'Uppskattning', en: 'Estimate' },
  forecast: { sv: 'Prognos', en: 'Forecast' },
  hypothetical: { sv: 'Hypotetiskt', en: 'Hypothetical' },
  syncedFrom: { sv: 'Synkat från', en: 'Synced from' },
} satisfies Record<string, Term>

export type TermKey = keyof typeof TERMS

/** Swedish tool name → English tool name (for plan 157's hub and headers). */
export const toolNames = {
  Bostadskalkyl: 'Home purchase calculator',
  Konsultkalkyl: 'Contractor calculator',
  Löneväxling: 'Salary sacrifice',
  Studielån: 'Student loan',
  Bolånekoll: 'Mortgage tracker',
  Månadsavslut: 'Month-end settlement',
  Hushållsbudget: 'Household budget',
  Löner: 'Salaries',
  Huskalendern: 'House calendar',
  Husplanen: 'House plan',
  'CV-redigerare': 'CV editor',
} satisfies Record<string, string>
