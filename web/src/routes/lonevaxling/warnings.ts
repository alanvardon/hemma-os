import type { LonevaxlingResult } from '../../lib/lonevaxling'
import type { m } from '../Lonevaxling.messages'
import { kr } from './shared'

export interface Note { id: string; kind: 'good' | 'warn' | 'info'; text: string }

/** What to think about before deciding, in the order it matters. */
export function notesFor(r: LonevaxlingResult, w: (typeof m)['sv']['warnings']): Note[] {
  const f = r.flags
  const whole = (rate: number) => `${Math.round(rate * 100)}\u00a0%`
  const notes: Note[] = [
    f.notEligible ? { id: 'ceiling', kind: 'warn', text: w.notEligible(kr(r.grossSalary / 12), kr(r.ceilingMonthly)) }
      : f.overSacrificed ? { id: 'ceiling', kind: 'warn', text: w.overSacrificed(kr(r.suggestedSacrifice)) }
      : { id: 'ceiling', kind: 'good', text: w.good(kr(r.ceilingMonthly)) },
  ]
  if (f.belowSgi) notes.push({ id: 'sgi', kind: 'warn', text: w.belowSgi(kr(r.sgiCeilingMonthly)) })
  if (f.withdrawalNotBelowMarginal) notes.push({ id: 'later', kind: 'warn', text: w.withdrawalNotBelowMarginal(whole(r.withdrawalRate), whole(r.marginalRateNow)) })
  if (f.belowBrytpunkt) notes.push({ id: 'state', kind: 'info', text: w.belowBrytpunkt(kr(r.brytpunktMonthly)) })
  return notes
}
