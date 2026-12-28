// Display labels for Bostadskalkyl's default running-cost categories (plan 158).
//
// The panel for running costs starts with five categories. Once one is changed their
// labels are persisted verbatim — historically a mix of English and Swedish
// ("Electricity", "Vatten / avlopp"). Persisted data is never rewritten: this
// maps a stored label to the current language at DISPLAY time, and only when it
// is exactly one of the known default labels (legacy, Swedish or English
// form). Anything else is the user's own text and passes through unchanged.
import type { Lang } from './lang'

interface DefaultDriftLabel {
  /** The label DEFAULT_DRIFT in ItemsPanels has persisted since Phase 7. */
  legacy: string
  sv: string
  en: string
}

export const DEFAULT_DRIFT_LABELS: readonly DefaultDriftLabel[] = [
  { legacy: 'Electricity', sv: 'El', en: 'Electricity' },
  { legacy: 'Vatten / avlopp', sv: 'Vatten / avlopp', en: 'Water / sewage' },
  { legacy: 'Renhållning', sv: 'Renhållning', en: 'Waste collection' },
  { legacy: 'Home insurance', sv: 'Hemförsäkring', en: 'Home insurance' },
  { legacy: 'Internet', sv: 'Internet', en: 'Internet' },
]

/** The label to show for a stored running-cost category in `lang`. */
export function driftLabelFor(stored: unknown, lang: Lang): string {
  if (typeof stored !== 'string') return ''
  const known = DEFAULT_DRIFT_LABELS.find(
    (d) => d.legacy === stored || d.sv === stored || d.en === stored,
  )
  return known ? known[lang] : stored
}
