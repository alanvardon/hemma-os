// Numbers as they are typed and shown in the menus' boxes: decimal comma, cm
// to one decimal. Pure.

const nf = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1, useGrouping: false })

/** What was typed: "82,5", "82.5", "1 250", "82 cm". NaN for anything that is not a number. */
export function parseNumber(text: string): number {
  const t = text.replace(/\s/g, '').replace(/cm$/i, '').replace(/^[−–]/, '-').replace(',', '.')
  return /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : NaN
}

/** Metres as centimetres, to one decimal. */
export const toCm = (metres: number): number => Math.round(metres * 1000) / 10 || 0

/** A number with a decimal comma, at most one decimal. */
export const numText = (v: number): string => nf.format(v || 0)

/** Metres as centimetres, written out: "82,5". */
export const cmText = (metres: number): string => numText(toCm(metres))

/** One step up or down among a stair's allowed numbers of steps, from the one it has now (perhaps worked out, perhaps outside them). */
export const nextRisers = (now: number, by: 1 | -1, min: number, max: number): number => Math.min(max, Math.max(min, now + by))
