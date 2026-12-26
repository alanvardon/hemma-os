/** Where the arrow keys, Home and End go from place `i` of `n` in a row; null for any other key. */
export function arrowKey(key: string, i: number, n: number): number | null {
  if (!n) return null
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (i + 1) % n
    case 'ArrowLeft':
    case 'ArrowUp':
      return (i - 1 + n) % n
    case 'Home':
      return 0
    case 'End':
      return n - 1
    default:
      return null
  }
}
