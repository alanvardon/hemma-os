// Display labels for the SYSTEM-GENERATED budget defaults (plan 159): the
// example rows/categories from defaultState() and the two rows synced from
// Bolånekoll. Only an EXACT match against a known default is translated, so a
// value the user typed or edited is always shown verbatim. Display only — the
// persisted value is never rewritten.
//
// In Swedish the bilingual example labels ("Lön / Salary", "El / Electricity")
// show their Swedish half; every other Swedish default is already Swedish.
import type { Lang } from '../lib/i18n/lang'

const DEFAULTS: Record<string, { sv?: string; en: string }> = {
  // Categories
  'Boende': { en: 'Housing' },
  'Mat & hushåll': { en: 'Food & household' },
  'Transport': { en: 'Transport' },
  'Försäkring & barn': { en: 'Insurance & children' },
  'Övrigt': { en: 'Other' },
  // Income / joint costs
  'Lön / Salary': { sv: 'Lön', en: 'Salary' },
  'Bolån (ränta & amortering)': { en: 'Mortgage (interest & amortisation)' },
  'El / Electricity': { sv: 'El', en: 'Electricity' },
  'Vatten & avlopp': { en: 'Water & sewage' },
  'Fastighetsavgift': { en: 'Property fee (fastighetsavgift)' },
  'Matvaror & hushåll': { en: 'Groceries & household' },
  'Restaurang & takeaway': { en: 'Restaurants & takeaway' },
  'Bilkostnad / leasing': { en: 'Car costs / leasing' },
  'Bränsle, parkering & SL': { en: 'Fuel, parking & public transport (SL)' },
  'Försäkringar (hem, bil, barn, liv)': { en: 'Insurance (home, car, children, life)' },
  'Förskola, fritids & aktiviteter': { en: 'Preschool, after-school care & activities' },
  'Bredband & streaming': { en: 'Broadband & streaming' },
  'Kläder, hälsa & presenter': { en: 'Clothes, health & gifts' },
  'Diverse / oförutsett': { en: 'Miscellaneous / unforeseen' },
  // Individual costs
  'Mobil': { en: 'Mobile phone' },
  'Gym': { en: 'Gym' },
  'Hobby': { en: 'Hobby' },
  // Savings
  'Pension (eget)': { en: 'Pension (own)' },
  'ISK / fondsparande': { en: 'ISK (investeringssparkonto) / fund savings' },
  'Sparkonto / buffert': { en: 'Savings account / buffer' },
  // Rows synced from Bolånekoll (applyMortgageSync)
  'Bolån — ränta': { en: 'Mortgage — interest (ränta)' },
  'Bolån — amortering': { en: 'Mortgage — amortisation (amortering)' },
}

/** The label to show for a persisted row/category name. Exact known defaults
 *  translate; anything else (user-entered or edited) is returned verbatim. */
export function defaultLabel(value: string, lang: Lang): string {
  const hit = Object.hasOwn(DEFAULTS, value) ? DEFAULTS[value] : undefined
  if (!hit) return value
  return lang === 'en' ? hit.en : (hit.sv ?? value)
}
