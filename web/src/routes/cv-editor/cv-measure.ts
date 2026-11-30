import { safeCvHref, type CvRichText } from '../../lib/cv'
import { sliceCvRichText, type CvPageMeasurements, type CvRichPageItem } from '../../lib/cv-pagination'

function fillRichText(target: HTMLElement, text: CvRichText) {
  const owner = target.ownerDocument
  const fragment = owner.createDocumentFragment()
  for (const run of text) {
    let node: Node = owner.createTextNode(run.text)
    if (run.bold) {
      const strong = owner.createElement('strong')
      strong.append(node)
      node = strong
    }
    const href = safeCvHref(run.href)
    const wrapper = href ? owner.createElement('a') : owner.createElement('span')
    if (href) wrapper.setAttribute('href', href)
    wrapper.append(node)
    fragment.append(wrapper)
  }
  target.replaceChildren(fragment)
}

function readProbe(probe: Element) {
  const rows = Array.from(probe.querySelectorAll<HTMLElement>('[data-cv-item-id]'))
  return {
    rows: new Map(rows.map(row => [row.dataset.cvItemId!, {
      node: row,
      height: row.getBoundingClientRect().height,
    }])),
    sidebar: probe.querySelector('[data-cv-column="sidebar"]')!.getBoundingClientRect().height,
    main: probe.querySelector('[data-cv-column="main"]')!.getBoundingClientRect().height,
  }
}

function withRichProbe<T>(source: HTMLElement, row: CvRichPageItem, read: (measure: (text: CvRichText) => number) => T): T {
  const scratch = source.cloneNode(true) as HTMLElement
  if (row.continued) {
    scratch.querySelector('.cv-page-bullet-mark, .cv-page-entry-detail')?.remove()
  }
  const rich = scratch.querySelector<HTMLElement>('.cv-page-rich')!
  source.parentElement!.append(scratch)
  try {
    return read(text => {
      fillRichText(rich, text)
      return scratch.getBoundingClientRect().height
    })
  } finally {
    scratch.remove()
  }
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : undefined

function findSplit(row: CvRichPageItem, available: number, measure: (text: CvRichText) => number) {
  const text = row.text.map(run => run.text).join('')
  let start = 1
  let end = text.length - 1
  let best = 0
  while (start <= end) {
    const middle = Math.floor((start + end) / 2)
    if (measure(sliceCvRichText(row.text, 0, middle)) <= available) {
      best = middle
      start = middle + 1
    } else {
      end = middle - 1
    }
  }
  if (!best) return 0

  // Prefer wrapping between words, but also support a word longer than a page.
  const beforeWord = /\s\S*$/u.exec(text.slice(0, best))
  if (beforeWord && beforeWord.index + 1 >= best * 0.8) return beforeWord.index + 1
  const beforeGrapheme = graphemes?.segment(text).containing(best)?.index
  return beforeGrapheme ?? (/^[\uDC00-\uDFFF]/u.test(text.slice(best)) ? best - 1 : best)
}

export function browserCvMeasurements(firstPage: Element, compactPage: Element): CvPageMeasurements {
  const first = readProbe(firstPage)
  const compact = readProbe(compactPage)
  const readPage = (page: number) => page === 1 ? first : compact
  return {
    capacity: (column, page) => readPage(page)[column],
    height(item, page) {
      const { node, height } = readPage(page).rows.get(item.key)!
      if (!('continued' in item && item.continued)) return height
      return withRichProbe(node, item, measure => measure(item.text))
    },
    split(item, page, available) {
      const { node } = readPage(page).rows.get(item.key)!
      const breakpoint = withRichProbe(node, item, measure => findSplit(item, available, measure))
      if (!breakpoint) return null
      return [
        { ...item, text: sliceCvRichText(item.text, 0, breakpoint) },
        { ...item, text: sliceCvRichText(item.text, breakpoint), continued: true },
      ]
    },
  }
}
