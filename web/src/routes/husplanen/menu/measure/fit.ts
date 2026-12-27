// Making a drawing fit: how large, how wide a word is, and keeping marks from
// lying on top of each other. Pure, in drawing units (pixels at full size).

/** Units per metre that fit `w` × `h` metres into a box, and never more than `max`. */
export const fitScale = (w: number, h: number, boxW: number, boxH: number, max: number): number =>
  Math.min(max, boxW / Math.max(w, 0.01), boxH / Math.max(h, 0.01))

/** About how wide a text is, in the interface's font. Errs on the wide side. */
export function textWidth(text: string, size: number): number {
  let em = 0
  for (const c of text) {
    if (/^(\p{M}|\p{Cf})$/u.test(c)) continue
    if (/[ilIjtfr.,:;'’|!()[\] ]/.test(c)) em += 0.34
    else if (/[mwMW@%✓≈…]/.test(c)) em += 0.95
    else if (/[a-zà-öø-ÿ0-9–-]/.test(c)) em += 0.61
    else if (/[A-ZÀ-ÖØ-Þ]/.test(c)) em += 0.74
    else em += 1.35
  }
  return em * size
}

/** The text, or as much of it as fits in `room` with an ellipsis; '' when not even a letter does. */
export function fitLabel(text: string, room: number, size: number): string {
  if (textWidth(text, size) <= room) return text
  const chars = [...text]
  for (let n = chars.length - 1; n > 0; n--) {
    // no half of a joined emoji, and no space before the ellipsis
    const cut = chars.slice(0, n).join('').replace(/[\s\u200d]+$/u, '')
    if (cut && textWidth(cut + '…', size) <= room) return cut + '…'
  }
  return ''
}

/** How wide the pill around a mark's text is. */
export const chipWidth = (text: string, h = 18): number => Math.max(h, textWidth(text, 11) + 11)

/**
 * Moves marks in a row apart, no more than needed, between `lo` and `hi`.
 * They keep their order. `at` is the middle of each; the new middles come back
 * in the same order. A row that is too short for them all fills from `lo`.
 */
export function spread(row: readonly { at: number; w: number }[], lo: number, hi: number, gap = 3): number[] {
  const order = row.map((_, i) => i).sort((a, b) => row[a].at - row[b].at || a - b)
  const out = row.map((r) => Math.min(hi - r.w / 2, Math.max(lo + r.w / 2, r.at)))
  const need = (a: number, b: number) => (row[a].w + row[b].w) / 2 + gap
  for (let i = 1; i < order.length; i++) out[order[i]] = Math.max(out[order[i]], out[order[i - 1]] + need(order[i - 1], order[i]))
  const last = order.at(-1)
  if (last !== undefined) out[last] = Math.min(out[last], hi - row[last].w / 2)
  for (let i = order.length - 2; i >= 0; i--) out[order[i]] = Math.min(out[order[i]], out[order[i + 1]] - need(order[i], order[i + 1]))
  const first = order[0]
  if (first !== undefined && out[first] < lo + row[first].w / 2) {
    out[first] = lo + row[first].w / 2
    for (let i = 1; i < order.length; i++) out[order[i]] = Math.max(out[order[i]], out[order[i - 1]] + need(order[i - 1], order[i]))
  }
  return out
}

/** What is left of a wall from `a` to `b` when its openings are taken away. */
export function wallRuns(a: number, b: number, holes: readonly (readonly [number, number])[]): [number, number][] {
  const runs: [number, number][] = []
  let at = a
  for (const [u, v] of [...holes].sort((m, n) => m[0] - n[0])) {
    if (Math.min(u, b) > at) runs.push([at, Math.min(u, b)])
    at = Math.max(at, v)
  }
  if (at < b) runs.push([at, b])
  return runs
}
