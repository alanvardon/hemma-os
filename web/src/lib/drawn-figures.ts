/* drawn-figures.ts — how amounts are laid out in drawings that several tools share:
   steps that each begin where the one above ended, and where a slider ends. Pure,
   and only for showing: the amounts come from the tool's own calculation. */

/** `total`: where things stand after the steps above. The others change it. */
export interface StepRow<Key extends string = string> { key: Key; amount: number; total?: true }
export interface Step<Key extends string = string> extends StepRow<Key> { from: number; to: number }

/** Where each step begins and ends. */
export function layOut<Key extends string>(rows: readonly StepRow<Key>[]): Step<Key>[] {
  let at = 0
  return rows.map((row) => {
    const from = row.total ? 0 : at
    at = from + row.amount
    return { ...row, from, to: at }
  })
}

/** The span the steps are drawn on: always with 0 in it. */
export function stepSpan(steps: readonly Step[]): { low: number; high: number } {
  const ends = steps.flatMap((step) => [step.from, step.to])
  const low = Math.min(0, ...ends)
  return { low, high: Math.max(low + 1, ...ends) }
}

/** A slider's end: round, well above the value, and at least `least`. */
export function sliderEnd(value: number, least: number, round: number): number {
  return Number.isFinite(value) ? Math.max(least, Math.ceil(value * 1.5 / round) * round) : least
}
