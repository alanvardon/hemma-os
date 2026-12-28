import { Money, Percent } from '../../components/AnimatedNumber'
import { STREAM } from '../../lib/budget-flow'
import { money, type Category } from '../../lib/hushallsbudget'

/** Whole kronor, kept on one line. For the texts and the streams. */
export const kr = (amount: number) => money(amount).replace('-', '−').replace(/ /g, '\u00a0')
/** The same, rolling to its new value. */
export const M = (value: number) => <Money value={value} />
export const Pct = (value: number) => <Percent value={value * 100} decimals={1} space locale="sv-SE" />

/** A group keeps its colour whatever else is in the budget. */
export function colorOf(id: string, categories: readonly Category[]): string {
  switch (id) {
    case STREAM.a: return 'var(--accent)'
    case STREAM.b: return 'var(--accent-light)'
    case STREAM.joint: return 'var(--cat-7)'
    case STREAM.missing: return 'var(--warn)'
    case STREAM.own: return 'var(--ink-soft)'
    case STREAM.savings: return 'var(--copper)'
    case STREAM.left: return 'var(--cat-5)'
    case '_bolan': return 'var(--cat-1)'
  }
  // The first of the eight is the mortgage's, and the fifth is what is left.
  const own = [2, 3, 4, 6, 7, 8][categories.findIndex((one) => one.id === id)]
  return own ? `var(--cat-${own})` : 'var(--ink-faint)'
}
