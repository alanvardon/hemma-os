import { describe, expect, it } from 'vitest'
import { safeCvHref, type CvDocument, type CvRichText, type CvRun } from './cv'
import { createExampleCv } from './cv-example'
import { CV_RICHTEXT_ERRORS, formatCvRichText, normalizeCvRichText, parseCvRichText } from './cv-richtext'

const X = 'https://x.se'

function expectRoundTrip(runs: CvRichText) {
  expect(parseCvRichText(formatCvRichText(runs))).toStrictEqual({ ok: true, runs: normalizeCvRichText(runs) })
}

function richTexts(cv: CvDocument): CvRichText[] {
  const texts: CvRichText[] = []
  for (const section of cv.sections) {
    switch (section.kind) {
      case 'profile':
        texts.push(...section.paragraphs.map((paragraph) => paragraph.text))
        break
      case 'skills':
      case 'education':
      case 'earlier':
        texts.push(...section.entries.map((entry) => entry.text))
        break
      case 'experience':
        for (const employer of section.employers) {
          for (const role of employer.roles) texts.push(...role.bullets.map((bullet) => bullet.text))
        }
        break
      case 'contacts':
        break
    }
  }
  return texts
}

describe('cv rich text golden cases (plan 166 table)', () => {
  const cases: [string, CvRichText][] = [
    ['plain', [{ text: 'plain' }]],
    ['**bold**', [{ text: 'bold', bold: true }]],
    [`[label](${X})`, [{ text: 'label', href: X }]],
    [`[**label**](${X})`, [{ text: 'label', bold: true, href: X }]],
    ['\\*', [{ text: '*' }]],
    ['\\[', [{ text: '[' }]],
    ['\\]', [{ text: ']' }]],
    ['\\\\', [{ text: '\\' }]],
    [
      'Ledde **X** för [Y](https://y.se)',
      [{ text: 'Ledde ' }, { text: 'X', bold: true }, { text: ' för ' }, { text: 'Y', href: 'https://y.se' }],
    ],
    [`[a **b**](${X})`, [{ text: 'a ', href: X }, { text: 'b', bold: true, href: X }]],
    ['rad ett\nrad **två\ntre**', [{ text: 'rad ett\nrad ' }, { text: 'två\ntre', bold: true }]],
    [`[rad\nett](${X})`, [{ text: 'rad\nett', href: X }]],
    ['**a**[**b**](https://b.se)[**c**](https://c.se)', [
      { text: 'a', bold: true },
      { text: 'b', bold: true, href: 'https://b.se' },
      { text: 'c', bold: true, href: 'https://c.se' },
    ]],
    ['[a](https://x.se/a\\)b)', [{ text: 'a', href: 'https://x.se/a)b' }]],
    ['[a](https://x.se/a\\(b)', [{ text: 'a', href: 'https://x.se/a(b' }]],
    ['[a](https://x.se/a\\\\b)', [{ text: 'a', href: 'https://x.se/a\\b' }]],
    ['[m](mailto:a@b.se) [t](tel:+46701234567)', [
      { text: 'm', href: 'mailto:a@b.se' }, { text: ' ' }, { text: 't', href: 'tel:+46701234567' },
    ]],
    ['**  spaced  **', [{ text: '  spaced  ', bold: true }]],
  ]

  it.each(cases)('parses and formats %j', (markup, runs) => {
    expect(parseCvRichText(markup)).toStrictEqual({ ok: true, runs })
    expect(formatCvRichText(runs)).toBe(markup)
  })

  it('handles the empty document both ways', () => {
    expect(formatCvRichText([])).toBe('')
    expect(parseCvRichText('')).toStrictEqual({ ok: true, runs: [] })
    expectRoundTrip([])
  })
})

describe('cv rich text lenient parsing', () => {
  it.each<[string, CvRichText]>([
    ['a * b', [{ text: 'a * b' }]],
    ['***a**', [{ text: '*a', bold: true }]],
    ['a ] b ) ( c', [{ text: 'a ] b ) ( c' }]],
    ['Språk [svenska, engelska]', [{ text: 'Språk [svenska, engelska]' }]],
    ['[draft', [{ text: '[draft' }]],
    ['x [label', [{ text: 'x [label' }]],
    ['[a] (b)', [{ text: '[a] (b)' }]],
    ['[label] (https://x.se)', [{ text: '[label] (https://x.se)' }]],
    ['a [b] c', [{ text: 'a [b] c' }]],
    ['[**x**]', [{ text: '[' }, { text: 'x', bold: true }, { text: ']' }]],
    ['\\[[a](https://x.se)', [{ text: '[' }, { text: 'a', href: X }]],
    ['[a [b] c](https://x.se) [d', [{ text: '[a [b] c](https://x.se) [d' }]],
    ['[a [b]](https://x.se)', [{ text: '[a [b]](https://x.se)' }]],
    ['[a \\[b\\]](https://x.se)', [{ text: 'a [b]', href: X }]],
    ['[a\\](b)', [{ text: '[a](b)' }]],
    ['**[a] b**', [{ text: '[a] b', bold: true }]],
    ['['.repeat(2000), [{ text: '['.repeat(2000) }]],
    ['ends with \\', [{ text: 'ends with \\' }]],
    ['C:\\temp', [{ text: 'C:\\temp' }]],
    ['\\(\\)', [{ text: '()' }]],
    ['****', []],
    ['**a****b**', [{ text: 'ab', bold: true }]],
    ['**a [b](https://x.se) c**', [
      { text: 'a ', bold: true }, { text: 'b', bold: true, href: X }, { text: ' c', bold: true },
    ]],
    ['[a]( https://x.se )', [{ text: 'a', href: X }]],
    ['[w](https://en.wikipedia.org/wiki/Foo_(bar))', [{ text: 'w', href: 'https://en.wikipedia.org/wiki/Foo_(bar)' }]],
    ['[a](https://x.se)(b)', [{ text: 'a', href: X }, { text: '(b)' }]],
    ['[a](https://x.se/[1]*)', [{ text: 'a', href: 'https://x.se/[1]*' }]],
  ])('parses %j', (markup, runs) => {
    expect(parseCvRichText(markup)).toStrictEqual({ ok: true, runs })
  })

  it('escapes every special character in text and link targets', () => {
    expect(formatCvRichText([{ text: '\\*[]()' }])).toBe('\\\\\\*\\[\\]()')
    expect(formatCvRichText([{ text: '**' }])).toBe('\\*\\*')
    expect(formatCvRichText([{ text: 'x', href: 'https://x.se/\\()*[]' }])).toBe('[x](https://x.se/\\\\\\(\\)*[])')
  })
})

describe('cv rich text errors', () => {
  const E = CV_RICHTEXT_ERRORS
  it.each<[string, string, number]>([
    ['a **bold', E.unclosedBold, 2],
    ['**a** and **b', E.unclosedBold, 10],
    ['[a](', E.unclosedTarget, 0],
    ['[x] then [a](https://x.se', E.unclosedTarget, 9],
    ['x [**a](https://x.se)', E.boldAcrossLink, 3],
    ['[[a](https://x.se)', E.nestedLink, 1],
    ['Språk [se [docs](https://x.se)', E.nestedLink, 10],
    ['ab [label](https://x.se', E.unclosedTarget, 3],
    ['[a](https://x.se/(b)', E.unclosedTarget, 0],
    ['x [a](javascript:alert(1))', E.invalidHref, 2],
    ['[a](ftp://x.se)', E.invalidHref, 0],
    ['[a]()', E.invalidHref, 0],
    ['[a](https://x.se/\nb)', E.invalidHref, 0],
    ['[a](mailto:)', E.invalidHref, 0],
    ['[](https://x.se)', E.emptyLabel, 0],
    ['[****](https://x.se)', E.emptyLabel, 0],
    ['[a [b](https://x.se)](https://x.se)', E.nestedLink, 3],
    ['[**a](https://x.se)', E.boldAcrossLink, 1],
    ['**a [b** c](https://x.se)', E.boldAcrossLink, 6],
  ])('rejects %j', (markup, error, at) => {
    expect(parseCvRichText(markup)).toStrictEqual({ ok: false, error, at })
  })

  it('uses short Swedish messages that name the accepted link schemes', () => {
    expect(E.unclosedBold).toBe('Fetstil saknar avslutande **.')
    expect(E.unclosedTarget).toBe('Länken saknar avslutande ).')
    expect(E.invalidHref).toBe('Länken måste börja med https://, http://, mailto: eller tel:.')
  })
})

describe('normalizeCvRichText', () => {
  it('merges same-style neighbours, drops empty runs and omits default keys', () => {
    const runs: CvRichText = [
      { text: '' },
      { text: 'a', bold: false },
      { text: 'b', href: undefined },
      { text: '', bold: true },
      { text: 'c' },
      { text: 'd', bold: true, href: X },
      { text: 'e', bold: true, href: X },
      { text: 'f', bold: true, href: 'https://y.se' },
    ]
    expect(normalizeCvRichText(runs)).toStrictEqual([
      { text: 'abc' },
      { text: 'de', bold: true, href: X },
      { text: 'f', bold: true, href: 'https://y.se' },
    ])
  })

  it('does not mutate its input', () => {
    const runs: CvRichText = [{ text: 'a' }, { text: 'b' }]
    normalizeCvRichText(runs)
    expect(runs).toStrictEqual([{ text: 'a' }, { text: 'b' }])
  })
})

describe('cv rich text round trip', () => {
  it('round-trips every rich text in the example CV, unchanged', () => {
    const texts = richTexts(createExampleCv())
    expect(texts.length).toBeGreaterThan(10)
    for (const runs of texts) {
      expectRoundTrip(runs)
      // The example is already canonical, so an untouched item would not churn.
      expect(normalizeCvRichText(runs)).toStrictEqual(runs)
    }
  })

  it.each<[string, CvRichText]>([
    ['text that is only *', [{ text: '*' }]],
    ['literal ** stays literal', [{ text: '**' }]],
    ['bold text wrapped in *', [{ text: '*a*', bold: true }]],
    ['bold ending in a backslash', [{ text: 'a\\', bold: true }, { text: 'b' }]],
    ['plain ending in * before bold', [{ text: 'x*' }, { text: '*y', bold: true }]],
    ['bold, empty plain, bold', [{ text: 'a', bold: true }, { text: '' }, { text: 'b', bold: true }]],
    ['adjacent bold runs with different hrefs', [
      { text: 'a', bold: true }, { text: 'b', bold: true, href: X }, { text: 'c', bold: true, href: 'https://y.se' },
    ]],
    ['bold link label split by plain', [{ text: 'a', bold: true, href: X }, { text: ' b ', href: X }, { text: 'c', bold: true, href: X }]],
    ['link targets with every escape', [{ text: '](', href: 'https://x.se/a)(b\\c' }]],
    ['emoji and surrogate pairs', [{ text: '😀👩‍💻', bold: true }, { text: '😀' }]],
  ])('round-trips %s', (_name, runs) => expectRoundTrip(runs))

  // Deterministic mulberry32 PRNG so failures are reproducible.
  function prng(seed: number) {
    let state = seed >>> 0
    return () => {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  const PIECES = [
    'a', 'B', ' ', '  ', '*', '**', '***', '[', ']', '(', ')', '\\', '\\\\', '\n', '\t', '\r\n', '😀', 'é', 'å',
    '\\*', '](', ')[', '[x](y)', '**z**', 'https://', '\u00a0', '_', '`', '#',
  ]
  const HREFS = [
    'https://x.se',
    'https://y.se',
    'https://en.wikipedia.org/wiki/Foo_(bar)',
    'https://x.se/a)b',
    'https://x.se/(',
    'https://x.se/?q=a*b&c=[1]',
    'https://x.se/a\\b',
    'https://x.se/a b',
    'https://x.se/\\)',
    'https://x.se/#[x](y)',
    'https://x.se/**',
    'https://x.se/é😀',
    'http://x.se',
    'mailto:a@b.se',
    'mailto:a@b.se?subject=Hej (CV)',
    'tel:+46701234567',
  ]
  const SEED = 166
  const CASES = 5000

  it('uses only link targets that safeCvHref stores unchanged', () => {
    for (const href of HREFS) expect(safeCvHref(href)).toBe(href)
  })

  it(`round-trips ${CASES} generated documents (seed ${SEED})`, () => {
    const random = prng(SEED)
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]
    for (let n = 0; n < CASES; n++) {
      const runs: CvRun[] = []
      const count = Math.floor(random() * 7)
      for (let r = 0; r < count; r++) {
        let text = ''
        const length = Math.floor(random() * 6)
        for (let p = 0; p < length; p++) text += pick(PIECES)
        const run: CvRun = { text }
        const style = random()
        if (style < 0.4) run.bold = true
        else if (style < 0.5) run.bold = false
        if (random() < 0.45) run.href = pick(HREFS.slice(0, random() < 0.5 ? 2 : HREFS.length))
        runs.push(run)
      }
      const formatted = formatCvRichText(runs)
      const normal = normalizeCvRichText(runs)
      const parsed = parseCvRichText(formatted)
      if (!parsed.ok || JSON.stringify(parsed.runs) !== JSON.stringify(normal)) {
        expect({ case: n, runs, formatted, parsed }).toStrictEqual({ case: n, runs, formatted, parsed: { ok: true, runs: normal } })
      }
      expect(parsed).toStrictEqual({ ok: true, runs: normal })
      expect(formatCvRichText(normal)).toBe(formatted)
      expect(normalizeCvRichText(normal)).toStrictEqual(normal)
    }
  })
})
