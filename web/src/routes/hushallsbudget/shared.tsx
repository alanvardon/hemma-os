import { Money, Percent } from '../../components/AnimatedNumber'
import { money, type Category } from '../../lib/hushallsbudget'

/** Whole kronor, kept on one line. For the texts and the streams. */
export const kr = (amount: number) => money(amount).replace('-', '−').replace(/ /g, '\u00a0')
/** The same, rolling to its new value. */
export const M = (value: number) => <Money value={value} />
export const Pct = (value: number) => <Percent value={value * 100} decimals={1} space locale="sv-SE" />

/** Whose it is, in the streams and in "Each of you": green is the signed-in person and
 *  copper the other, as on their badges. Green is the first one when nobody is known. */
export const personColor = (slot: 'a' | 'b', selfSlot: 'a' | 'b' | null) => (slot === (selfSlot ?? 'a') ? 'var(--accent)' : 'var(--copper)')
export const SHARED_COLOR = 'var(--ink-soft)'

/** A group keeps its colour whatever else is in the budget. */
export function colorOf(id: string, categories: readonly Category[]): string {
  if (id === '_bolan') return 'var(--cat-1)'
  // The first of the eight is the mortgage's.
  const own = [2, 3, 4, 6, 7, 8][categories.findIndex((one) => one.id === id)]
  return own ? `var(--cat-${own})` : 'var(--ink-faint)'
}
