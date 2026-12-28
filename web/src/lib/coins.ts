/* coins.ts — coins in piles, when the amounts change: which coins go where. Pure. */

export type Coins<Pile extends string> = Record<Pile, readonly number[]>

export const noCoins = <Pile extends string>(piles: readonly Pile[]) =>
  Object.fromEntries(piles.map((pile) => [pile, []])) as unknown as Coins<Pile>

/** The same coins in new piles: those on top of a pile that shrinks move to one that
 *  grows, and the others stay where they are. */
export function dealCoins<Pile extends string>(piles: readonly Pile[], before: Coins<Pile>, counts: Record<Pile, number>): Coins<Pile> {
  const spare = piles.flatMap((pile) => before[pile].slice(counts[pile]))
  let next = Math.max(-1, ...piles.flatMap((pile) => before[pile])) + 1
  const after = noCoins(piles) as Record<Pile, readonly number[]>
  for (const pile of piles) {
    const coins = before[pile].slice(0, counts[pile])
    while (coins.length < counts[pile]) coins.push(spare.shift() ?? next++)
    after[pile] = coins
  }
  return after
}
