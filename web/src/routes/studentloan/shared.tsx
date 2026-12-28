import { Num } from '../../components/AnimatedNumber'
import { formatWithSpaces } from '../../lib/format'
import type { Cheapest } from '../../lib/studentloan-view'
import type { m } from '../StudentLoan.messages'

export { kr, pct } from '../../lib/format'

/** £20 000, on one line. Less than half a pound is £0, never "−£0". */
export const gbp = (amount: number): string => (amount <= -0.5 ? '−' : '') + '£' + formatWithSpaces(Math.abs(amount)).replace(/ /g, '\u00a0')
/** Pounds, rolling to their new value. */
export const P = (amount: number) => <Num value={Math.abs(amount) < 0.5 ? 0 : amount} prefix="£" />
/** "13,4 kr": an exchange rate, with the decimals that it has. */
export const rate = (value: number): string => String(value).replace('.', ',') + '\u00a0kr'

type Texts = (typeof m)['sv']['ways']
/** "let it run", "pay it all now": what comes after "cheapest is to". */
export const wayText = (ways: Texts, way: Cheapest['way'], year: number) => (way === 'later' ? ways.later(year) : ways[way])

/** The same thing has the same colour in every drawing. */
export const COLOR = { monthly: 'var(--accent)', lump: 'var(--copper)', writtenOff: 'var(--ink-soft)' }
