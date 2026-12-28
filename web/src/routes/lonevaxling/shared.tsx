import { Money } from '../../components/AnimatedNumber'

export { kr, pct } from '../../lib/format'
/** Kronor, rolling to their new value. */
export const M = (value: number) => <Money value={value} />

/** The same thing has the same colour in both views. */
export const COLOR = {
  salary: 'var(--ink-soft)', pocket: 'var(--copper)', pension: 'var(--accent)', added: 'var(--accent-light)', later: 'var(--cat-6)',
}
