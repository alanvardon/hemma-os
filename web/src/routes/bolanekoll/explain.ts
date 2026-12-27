/** Whether whole kronor can be shown: the rounded rows must add up to the rounded
 *  total. Otherwise the panel shows öre, so that its sum is right on screen too. */
export function roundsCleanly(rows: number[], total: number): boolean {
  return rows.reduce((sum, row) => sum + Math.round(row), 0) === Math.round(total)
}
