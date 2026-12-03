/**
 * Editor markup for CV rich text (plan 166). The stored model stays `CvRun[]`;
 * this markup only exists inside the editor's textarea.
 *
 * Grammar
 * - Plain text is literal. Newlines, tabs and any other characters are kept,
 *   including inside bold and inside link text.
 * - `**` toggles bold. A single `*` is literal (`***a**` is bold "*a").
 * - A `[` starts a link only when its first unescaped `]` is immediately
 *   followed by `(`, i.e. `[label](`. Any other `[` is literal and parsing
 *   continues normally after it, so `Språk [svenska, engelska]`, `[draft`,
 *   `[a] (b)` and `[**x**]` (bold x in literal brackets) are plain text.
 *   Stray `]`, `(` and `)` are literal too.
 * - Label end rule: the label is everything up to that first unescaped `]`.
 *   An unescaped `[` inside a label would share that `]` and so also form
 *   `[x](`; it is reported as a nested link. Literal brackets in a label must
 *   be escaped (`\[`, `\]`), which `formatCvRichText` always does.
 * - The label may contain `**` toggles, but they must balance inside the
 *   label; bold opened before `[` carries into the label (`**a [b](u) c**`
 *   makes all three bold). Newlines are allowed in a label.
 * - Inside a target, `**`, `[`, `]` and `*` have no meaning. The target ends at
 *   the first unescaped `)` that is not balanced by an earlier unescaped `(`,
 *   so pasted URLs like `.../Foo_(bar)` work. The unescaped target must pass
 *   `safeCvHref`, which trims surrounding whitespace; the stored href is
 *   exactly what `safeCvHref` returns. An empty label is an error, since the
 *   link would otherwise vanish silently.
 * - Escapes (any context): `\` followed by one of `\ * [ ] ( )` yields that
 *   character. Any other backslash, including one at the very end, is literal.
 *
 * Output from `formatCvRichText` is canonical: it formats the normalised runs,
 * escapes `\ * [ ]` in text and `\ ( )` in link targets, closes bold before
 * every link, and groups adjacent runs that share an href into one link. So
 * `parseCvRichText(formatCvRichText(x))` equals `normalizeCvRichText(x)` for
 * every stored document whose hrefs `safeCvHref` accepts unchanged.
 *
 * Errors exist only once link intent is clear (`[label](` was seen) or bold is
 * unbalanced. `at` is a 0-based index into the source: an unclosed `**` points
 * at its opening delimiter; an unbalanced `**` inside a label points at the
 * label's last `**`; a nested `[` points at the inner `[`; every other link
 * error points at the link's `[`.
 */
import { safeCvHref, type CvRichText, type CvRun } from './cv'

export const CV_RICHTEXT_ERRORS = {
  unclosedBold: 'Fetstil saknar avslutande **.',
  boldAcrossLink: 'Fetstil måste börja och sluta inom samma länktext.',
  nestedLink: 'En länk kan inte ligga i en annan länk.',
  unclosedTarget: 'Länken saknar avslutande ).',
  invalidHref: 'Länken måste börja med https://, http://, mailto: eller tel:.',
  emptyLabel: 'Länken saknar text.',
} as const

export type CvRichTextParse = { ok: true; runs: CvRichText } | { ok: false; error: string; at: number }
type ParseError = Extract<CvRichTextParse, { ok: false }>

const ESCAPABLE = new Set(['\\', '*', '[', ']', '(', ')'])

function makeRun(text: string, bold: boolean, href: string | undefined): CvRun {
  const run: CvRun = { text }
  if (bold) run.bold = true
  if (href) run.href = href
  return run
}

/** Drop empty runs, merge same-style neighbours, keep only `bold: true` and set hrefs. */
export function normalizeCvRichText(runs: CvRichText): CvRichText {
  const result: CvRun[] = []
  for (const run of runs) {
    if (!run.text) continue
    const bold = run.bold === true
    const href = run.href || undefined
    const last = result.at(-1)
    if (last && (last.bold === true) === bold && last.href === href) last.text += run.text
    else result.push(makeRun(run.text, bold, href))
  }
  return result
}

const escapeText = (text: string) => text.replace(/[\\*[\]]/g, '\\$&')
const escapeTarget = (href: string) => href.replace(/[\\()]/g, '\\$&')
const styled = (run: CvRun) => (run.bold ? `**${escapeText(run.text)}**` : escapeText(run.text))

export function formatCvRichText(runs: CvRichText): string {
  const normal = normalizeCvRichText(runs)
  let out = ''
  for (let i = 0; i < normal.length;) {
    const href = normal[i].href
    if (!href) {
      out += styled(normal[i++])
      continue
    }
    let label = ''
    while (i < normal.length && normal[i].href === href) label += styled(normal[i++])
    out += `[${label}](${escapeTarget(href)})`
  }
  return out
}

interface Segment {
  ok: true
  runs: CvRun[]
  end: number
  bold: boolean
  boldAt: number
}

interface Context {
  source: string
  /** Ascending indices of every unescaped `]`, found in one pass. */
  closers: number[]
}

const fail = (error: string, at: number): ParseError => ({ ok: false, error, at })

/**
 * Escapes pair up the same way from any token boundary, so one left-to-right
 * pass finds every unescaped `]` that a scan starting after a `[` would meet.
 */
function findClosers(source: string): number[] {
  const closers: number[] = []
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\\' && ESCAPABLE.has(source[i + 1] ?? '')) i++
    else if (source[i] === ']') closers.push(i)
  }
  return closers
}

/**
 * The index of the label's closing `]` when the `[` at `open` starts a link
 * (its first unescaped `]` is directly followed by `(`), otherwise -1. Binary
 * search keeps many literal `[` cheap while typing.
 */
function linkClose({ source, closers }: Context, open: number): number {
  let low = 0
  let high = closers.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (closers[mid] > open) high = mid
    else low = mid + 1
  }
  const close = low < closers.length ? closers[low] : -1
  return close >= 0 && source[close + 1] === '(' ? close : -1
}

/**
 * Scan text from `start` until the end of the source, or, when `close` is set,
 * up to a link label's closing `]` at that index. A `[` that does not start a
 * link is literal and scanning simply continues.
 */
function scanText(context: Context, start: number, close: number, bold: boolean, boldAt: number): Segment | ParseError {
  const { source } = context
  const runs: CvRun[] = []
  let buffer = ''
  const flush = () => {
    if (buffer) runs.push(makeRun(buffer, bold, undefined))
    buffer = ''
  }

  const end = close >= 0 ? close : source.length
  let i = start
  while (i < end) {
    const char = source[i]
    if (char === '\\') {
      const next = source[i + 1]
      if (next !== undefined && ESCAPABLE.has(next)) {
        buffer += next
        i += 2
      } else {
        buffer += char
        i++
      }
    } else if (char === '*' && source[i + 1] === '*') {
      flush()
      bold = !bold
      boldAt = i
      i += 2
    } else if (char === '[' && linkClose(context, i) >= 0) {
      // Inside a label this `[` shares the label's `]`, so it would form a link too.
      if (close >= 0) return fail(CV_RICHTEXT_ERRORS.nestedLink, i)
      flush()
      const link = scanLink(context, i, bold)
      if (!link.ok) return link
      runs.push(...link.runs)
      i = link.end
    } else {
      buffer += char
      i++
    }
  }
  flush()
  return { ok: true, runs, end, bold, boldAt }
}

/** Parse `[label](target)` at `open`, already known to have `](`; `end` is the index after `)`. */
function scanLink(context: Context, open: number, bold: boolean): Segment | ParseError {
  const { source } = context
  const close = linkClose(context, open)
  const label = scanText(context, open + 1, close, bold, -1)
  if (!label.ok) return label
  if (label.bold !== bold) return fail(CV_RICHTEXT_ERRORS.boldAcrossLink, label.boldAt)

  let i = close + 2
  let target = ''
  let depth = 0
  for (;; i++) {
    if (i >= source.length) return fail(CV_RICHTEXT_ERRORS.unclosedTarget, open)
    const char = source[i]
    if (char === '\\' && ESCAPABLE.has(source[i + 1] ?? '')) {
      target += source[++i]
    } else if (char === '(') {
      depth++
      target += char
    } else if (char === ')') {
      if (depth === 0) break
      depth--
      target += char
    } else {
      target += char
    }
  }

  const href = safeCvHref(target)
  if (!href) return fail(CV_RICHTEXT_ERRORS.invalidHref, open)
  if (!label.runs.some((run) => run.text)) return fail(CV_RICHTEXT_ERRORS.emptyLabel, open)
  return {
    ok: true,
    runs: label.runs.map((run) => makeRun(run.text, run.bold === true, href)),
    end: i + 1,
    bold,
    boldAt: -1,
  }
}

export function parseCvRichText(source: string): CvRichTextParse {
  const result = scanText({ source, closers: findClosers(source) }, 0, -1, false, -1)
  if (!result.ok) return result
  if (result.bold) return fail(CV_RICHTEXT_ERRORS.unclosedBold, result.boldAt)
  return { ok: true, runs: normalizeCvRichText(result.runs) }
}
