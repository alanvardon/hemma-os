import { Money } from '../../components/AnimatedNumber'
import { withDecimals } from '../../lib/format'

export { kr, pct } from '../../lib/format'
/** Kronor, rolling to their new value. Less than half a krona is 0, never "−0". */
export const M = (value: number) => <Money value={Math.abs(value) < 0.5 ? 0 : value} />
/** 1 600, or 37,5: no more decimals than it needs. */
export const num = (value: number) => {
  const [whole, part] = withDecimals(Math.round(value * 100) / 100, 2).split(',')
  const decimals = part.replace(/0+$/, '')
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (decimals && ',' + decimals)
}

/** The same thing has the same colour in all three views. */
export const COLOR = {
  billed: 'var(--ink-soft)', pocket: 'var(--accent)', dividend: 'var(--accent-light)', pension: 'var(--accent-light)',
  tax: 'var(--copper)', costs: 'var(--ink-soft)', kept: 'var(--cat-7)', missing: 'var(--warn)',
}
