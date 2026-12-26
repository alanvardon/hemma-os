// Tests for scripts/update-yearly-figures.mjs (plan 207). No network: the script
// runs for real, against trimmed copies of the official pages from 2026-12-26.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error — plain ESM script, no type declarations
import * as updater from '../../../scripts/update-yearly-figures.mjs'

const {
  checkNotOverdue, checkTaxTables, createGet, formatFigures, parseGrundbelopp, parseNewestThresholds, parsePlan1Rate,
  parseShortVersion, parseShortVersionLink, parseTaxTable, regulationSearchUrl, regulationUrl, run, taxTableUrl, yearPageUrl,
} = updater

const saved = (name: string) => readFileSync(resolve(__dirname, '__fixtures__/yearly-figures', name), 'utf8')

const SKATTEVERKET = 'https://www.skatteverket.se'
const GOVUK = 'https://www.gov.uk/api'
const ANNOUNCEMENT = '/government/news/student-loans-interest-rates-and-repayment-threshold-announcement'
const OVERSEAS = '/government/publications/overseas-earnings-thresholds-for-plan-1-student-loans'

/** What each address answers with. Tests name a page by its file. */
const PAGES: Record<string, string> = {
  [yearPageUrl(2026)]: 'skatteverket-2026.html',
  [yearPageUrl(2027)]: 'skatteverket-2027.html',
  [`${SKATTEVERKET}/privat/skatter/beloppochprocent/2026/beloppochprocent2026kortversion.4.1522bf3f19aea8075ba89.html`]: 'skatteverket-2026-kortversion.html',
  [`${SKATTEVERKET}/privat/skatter/beloppochprocent/2027/beloppochprocent2027kortversion.4.259bdaed1a2157281e3728.html`]: 'skatteverket-2027-kortversion.html',
  [`${SKATTEVERKET}/foretag/drivaforetag/foretagsformer/famansforetag/beloppochprocentsatser.4.34f3b0b713e2cf5455b7288.html`]: 'skatteverket-k10.html',
  [regulationSearchUrl('prisbasbelopp')]: 'riksdagen-prisbasbelopp.json',
  [regulationSearchUrl('inkomstbasbelopp')]: 'riksdagen-inkomstbasbelopp.json',
  [regulationSearchUrl('skiktgrans')]: 'riksdagen-skiktgrans.json',
  [regulationUrl('2025:872')]: 'riksdagen-sfs-2025-872.txt',
  [regulationUrl('2025:1002')]: 'riksdagen-sfs-2025-1002.txt',
  [regulationUrl('2025:1050')]: 'riksdagen-sfs-2025-1050.txt',
  [regulationUrl('2026:1779')]: 'riksdagen-sfs-2026-1779.txt',
  [regulationUrl('2026:1870')]: 'riksdagen-sfs-2026-1870.txt',
  [regulationUrl('2026:1919')]: 'riksdagen-sfs-2026-1919.txt',
  [`${GOVUK}/search.json?q=student%20loans%20interest%20rates%20repayment%20threshold%20announcement&count=20`]: 'govuk-search.json',
  [`${GOVUK}/content${ANNOUNCEMENT}--7`]: 'govuk-announcement-2026.json',
  [`${GOVUK}/content${OVERSEAS}`]: 'govuk-thresholds.json',
  // The address of the 2025-26 table really says 2024-25.
  [`${GOVUK}/content${OVERSEAS}/overseas-earnings-thresholds-for-plan-1-student-loans-2024-25`]: 'govuk-thresholds-2025.json',
  [`${GOVUK}/content${OVERSEAS}/overseas-earnings-thresholds-for-plan-1-student-loans-2026-27`]: 'govuk-thresholds-2026.json',
}

interface TaxRow { 'inkomst fr.o.m.': string; 'inkomst t.o.m.': string; 'kolumn 1': string }
type TaxTables = Record<string, TaxRow[]>
const TAX_TABLES: TaxTables = JSON.parse(saved('skatteverket-tax-tables.json'))
const taxTableBody = (rows: TaxRow[] = []) => JSON.stringify({ resultCount: rows.length, results: rows })

interface Site {
  /** Page file → another body, a change to the real one, or null for a 404. */
  pages?: Record<string, string | null | ((body: string) => string)>
  taxTables?: TaxTables
}

/** A stand-in for fetch. The pages are changed here and not when they are asked for:
 *  the script would take an error in a test for a network error. */
function site({ pages = {}, taxTables = TAX_TABLES }: Site) {
  const bodies: Record<string, string | null> = {}
  for (const year of [2024, 2025, 2026, 2027, 2028]) {
    for (const table of [32, 34]) bodies[taxTableUrl(year, table)] = taxTableBody(taxTables[`${year}/${table}`])
  }
  for (const [url, file] of Object.entries(PAGES)) {
    const change = pages[file]
    bodies[url] = typeof change === 'function' ? change(saved(file)) : change === undefined ? saved(file) : change
  }
  return async (url: string) => (bodies[url] ? new Response(bodies[url]) : new Response('Sidan kan inte hittas', { status: 404 }))
}

/** Replaces text that must be on the page, so that a test cannot pass by missing it. */
const swap = (from: string, to: string) => (body: string) => {
  const text = body.replaceAll('\u00a0', ' ') // GOV.UK has a few non-breaking spaces
  expect(text).toContain(from)
  return text.replaceAll(from, to)
}

interface Figures { _comment: string; sweden: Record<string, Record<string, number>>; ukPlan1Rate: object[]; ukPlan1Sweden: object[] }
/** The file as committed 2026-12-25, frozen here so that later figures change no test. */
const COMMITTED = saved('committed-2026-12-25.json')
const committed = (): Figures => JSON.parse(COMMITTED)
const without = (change: (data: Figures) => void) => {
  const data = committed()
  change(data)
  return formatFigures(data) as string
}
const WITHOUT_2027 = without((data) => { delete data.sweden[2027] })

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'yearly-figures-')) })
afterEach(() => { rmSync(dir, { recursive: true }) })

async function attempt({ file = COMMITTED, today = '2026-12-26', ...changes }: Site & { file?: string; today?: string } = {}) {
  const figuresPath = join(dir, 'figures.json')
  const prTextPath = join(dir, 'pr.md')
  writeFileSync(figuresPath, file)
  rmSync(prTextPath, { force: true })
  const lines: string[] = []
  const get = createGet({ fetch: site(changes), sleep: async () => {} })
  let error: string | null = null
  try {
    await run({ figuresPath, prTextPath, today, get, log: (line: string) => lines.push(line) })
  } catch (err) {
    error = (err as Error).message
  }
  return {
    error,
    log: lines.join('\n'),
    written: readFileSync(figuresPath, 'utf8'),
    prText: existsSync(prTextPath) ? readFileSync(prTextPath, 'utf8') : null,
  }
}

/** Runs, expects a refusal that wrote nothing, and gives the reason. */
async function refusal(options: Parameters<typeof attempt>[0]) {
  const { error, written, prText } = await attempt(options)
  expect(error).not.toBeNull()
  expect(written).toBe(options?.file ?? COMMITTED)
  expect(prText).toBeNull()
  return error
}

/** Runs, expects success without any change, and gives the log. */
async function noChange(options?: Parameters<typeof attempt>[0]) {
  const { error, written, prText, log } = await attempt(options)
  expect(error).toBeNull()
  expect(written).toBe(options?.file ?? COMMITTED)
  expect(prText).toBeNull()
  expect(log).toContain('No change')
  return log
}

describe('a run against the real pages', () => {
  it('changes nothing when the file is up to date', async () => {
    const log = await noChange()
    expect(log).toContain('Tax table check for 2027: passed. The largest shift against 2026 is 15 kr a month')
  })

  it('recreates the committed file byte for byte when 2027 is removed', async () => {
    const { error, written, prText } = await attempt({ file: WITHOUT_2027 })
    expect(error).toBeNull()
    expect(written).toBe(COMMITTED)
    expect(prText).toContain('| Price base amount (prisbasbelopp) | 2027 | none | 59 600 kr |')
    expect(prText).toContain('| Dividend allowance (grundbelopp) | 2027 | none | 333 600 kr |')
    expect(prText).toContain('Tax table check for 2027: passed.')
    expect(prText).toContain(`(${yearPageUrl(2027)})`)
    expect(prText).toContain('Press **Update branch**, or close this pull request and open it again.')
  })

  it('recreates the committed file byte for byte when the newest UK periods are removed', async () => {
    const file = without((data) => { data.ukPlan1Rate.pop(); data.ukPlan1Sweden.pop() })
    const { error, written, prText } = await attempt({ file })
    expect(error).toBeNull()
    expect(written).toBe(COMMITTED)
    expect(prText).toContain('| UK Plan 1 interest rate | 2026-09-01 to 2027-08-31 | none | 4.1 % |')
    expect(prText).toContain('| UK Plan 1 threshold, Sweden | 2026-04-06 to 2027-04-05 | none | £26 900 |')
    expect(prText).toContain('| UK Plan 1 fixed monthly amount, Sweden | 2026-04-06 to 2027-04-05 | none | £428 |')
  })

  it('never removes a stored year', async () => {
    const year2025 = { prisbasbelopp: 58_800, inkomstbasbelopp: 80_600, skiktgrans: 625_800, fastighetsavgiftCap: 10_075, grundbelopp: 304_800 }
    const older = without((data) => { data.sweden[2025] = year2025 })
    const file = without((data) => { data.sweden[2025] = year2025; delete data.sweden[2027] })
    const { error, written, prText } = await attempt({ file })
    expect(error).toBeNull()
    expect(written).toBe(older)
    expect(prText).toContain("Tax table check for 2026: did not run. Skatteverket's open data has no tax tables for 2025.")
  })

  // The one test here that reads the live file: new figures must not break it.
  it('writes the format the committed file has today', () => {
    const live = readFileSync(resolve(__dirname, 'yearly-figures.json'), 'utf8')
    expect(formatFigures(JSON.parse(live))).toBe(live)
  })

  it('refuses a file in another format, because an update would change more than the figures', async () => {
    expect(await refusal({ file: JSON.stringify(committed(), null, 2) })).toContain('not in the format')
  })
})

describe('the two Swedish sources', () => {
  it.each([
    ['riksdagen-sfs-2026-1779.txt', '59 600', '59 700', 'Price base amount (prisbasbelopp) 2027: Skatteverket says 59 600 kr, regulation 2026:1779 says 59 700 kr.'],
    ['riksdagen-sfs-2026-1870.txt', '86 600', '86 500', 'Income base amount (inkomstbasbelopp) 2027: Skatteverket says 86 600 kr, regulation 2026:1870 says 86 500 kr.'],
    ['riksdagen-sfs-2026-1919.txt', '660 300', '660 400', 'State tax threshold (skiktgräns) 2027: Skatteverket says 660 300 kr, regulation 2026:1919 says 660 400 kr.'],
    ['riksdagen-sfs-2025-872.txt', '59 200', '59 201', 'Price base amount (prisbasbelopp) 2026: Skatteverket says 59 200 kr, regulation 2025:872 says 59 201 kr.'],
  ])('must agree to the krona: %s', async (page, from, to, reason) => {
    expect(await refusal({ file: WITHOUT_2027, pages: { [page]: swap(from, to) } })).toContain(reason)
  })

  it('refuses a disagreement also while next year is incomplete', async () => {
    const pages = {
      'riksdagen-sfs-2026-1779.txt': swap('59 600', '59 700'),
      'skatteverket-k10.html': swap('333 600 kronor', 'Kommer senare'),
    }
    expect(await refusal({ file: WITHOUT_2027, today: '2026-12-01', pages })).toContain('They must agree.')
  })

  it('allows the fastighetsavgift cap to be 5 kr off the arithmetic, and not 6', async () => {
    const cap = (amount: string) => ({ file: WITHOUT_2027, pages: { 'skatteverket-2027-kortversion.html': swap('10 824', amount) } })
    expect((await attempt(cap('10 830'))).error).toBeNull() // 86 600 ÷ 8 = 10 825
    expect(await refusal(cap('10 831'))).toContain('Skatteverket says 10 831 kr. Expected 10 825 kr')
  })

  it("requires a grundbelopp of exactly four times last year's inkomstbasbelopp", async () => {
    const pages = { 'skatteverket-k10.html': swap('333 600', '333 700') }
    expect(await refusal({ file: WITHOUT_2027, pages })).toContain('Skatteverket says 333 700 kr. Expected 4 × the 2026 income base amount, 333 600 kr.')
  })

  const prisbasbelopp2027 = (amount: string) => ({
    file: WITHOUT_2027,
    pages: { 'skatteverket-2027-kortversion.html': swap('59 600', amount), 'riksdagen-sfs-2026-1779.txt': swap('59 600', amount) },
    // The formulas follow the prisbasbelopp, so real tables would not fit a made-up one.
    taxTables: { '2026/32': TAX_TABLES['2026/32'], '2026/34': TAX_TABLES['2026/34'] },
  })

  it.each(['65 121', '65 712', '59 199'])('refuses a prisbasbelopp of %s kr after 59 200 kr', async (amount) => { // +10.002 %, +11 %, lower
    expect(await refusal(prisbasbelopp2027(amount))).toContain(`(prisbasbelopp) 2027 is ${amount} kr. Expected 0–10 % above the one before, 59 200 kr.`)
  })

  it.each(['59 200', '65 120'])('accepts a prisbasbelopp of %s kr after 59 200 kr', async (amount) => { // unchanged, exactly +10 %
    const { error, written } = await attempt(prisbasbelopp2027(amount))
    expect(error).toBeNull()
    expect(JSON.parse(written).sweden[2027].prisbasbelopp).toBe(Number(amount.replace(' ', '')))
  })

  it('refuses a page that gives two different amounts for one figure', async () => {
    const pages = { 'skatteverket-2027-kortversion.html': swap('Förhöjt prisbasbelopp', 'Prisbasbelopp') }
    expect(await refusal({ file: WITHOUT_2027, pages })).toContain('different amounts, 59 600 and 60 900')
  })

  it('shows a changed amount for a stored year with its old and new value', async () => {
    const pages = { 'skatteverket-2027-kortversion.html': swap('10 824', '10 825') }
    const { error, written, prText } = await attempt({ pages })
    expect(error).toBeNull()
    expect(prText).toContain('| Property fee cap (fastighetsavgift) | 2027 | 10 824 kr | 10 825 kr |')
    expect(prText!.match(/^\| .* kr \|$/gm)).toHaveLength(1)
    expect(written).toBe(COMMITTED.replace('10824', '10825'))
  })
})

describe('the year of a Swedish page', () => {
  it('comes from the address, because the 2027 page is titled 2026', () => {
    const page = saved('skatteverket-2027.html')
    expect(page).toContain('<title>Belopp och procent inkomstår 2026')
    expect(parseShortVersionLink(page, 2027)).toContain('/2027/beloppochprocent2027kortversion')
    expect(saved('skatteverket-2027-kortversion.html')).toContain('<title>Belopp och procent 2026')
    expect(parseShortVersion(saved('skatteverket-2027-kortversion.html'), 2027))
      .toEqual({ prisbasbelopp: 59_600, inkomstbasbelopp: 86_600, skiktgrans: 660_300, fastighetsavgiftCap: 10_824 })
  })

  it('does not follow a link to another year', () => {
    expect(parseShortVersionLink(saved('skatteverket-2026.html'), 2027)).toBeNull()
  })

  it('reads the grundbelopp table and not the others with the same years', () => {
    const page = saved('skatteverket-k10.html')
    expect(parseGrundbelopp(page, 2026)).toBe(322_400) // the last table says 7 506 000 for 2026
    expect(parseGrundbelopp(page, 2028)).toBeNull()
  })

  it('reads amounts with non-breaking spaces', () => {
    const page = saved('skatteverket-2027-kortversion.html').replace('59 600', '59\u00a0600').replace('86 600', '86&nbsp;600')
    expect(parseShortVersion(page, 2027)).toMatchObject({ prisbasbelopp: 59_600, inkomstbasbelopp: 86_600 })
  })
})

describe('next year not there yet', () => {
  it.each(['2026-11-30', '2026-12-31'])('is fine on %s when the page answers 404', async (today) => {
    const log = await noChange({ file: WITHOUT_2027, today, pages: { 'skatteverket-2027.html': null } })
    expect(log).toContain('Skatteverket has not published 2027 yet (404). Left out for now.')
  })

  it('refuses a 404 for the current year', async () => {
    expect(await refusal({ pages: { 'skatteverket-2026.html': null } })).toBe(`HTTP 404 from ${yearPageUrl(2026)}`)
  })

  const incomplete: [string, Record<string, (body: string) => string>, string[]][] = [
    ['an amount', { 'skatteverket-2027-kortversion.html': swap('660 300 kronor', 'Kommer senare') }, ['State tax threshold (skiktgräns) at Skatteverket']],
    ['the grundbelopp', { 'skatteverket-k10.html': swap('333 600 kronor', 'Kommer senare') }, ['Dividend allowance (grundbelopp) at Skatteverket']],
    ['a regulation', { 'riksdagen-inkomstbasbelopp.json': swap('inkomstbasbelopp för år 2027', 'något annat') }, ['the regulation for Income base amount (inkomstbasbelopp) at Riksdagen']],
    ['the short version, with a link to the old one', { 'skatteverket-2027.html': swap('/2027/', '/2026/') }, ['prisbasbelopp', 'inkomstbasbelopp', 'skiktgräns', 'fastighetsavgift']],
  ]

  it.each(incomplete)('leaves the year out until 21 December, and refuses from the 22nd: without %s', async (_, pages, missing) => {
    const log = await noChange({ file: WITHOUT_2027, today: '2026-12-21', pages })
    expect(log).toContain('2027 is not complete.')
    expect(log).toContain('Left out for now.')
    const reason = await refusal({ file: WITHOUT_2027, today: '2026-12-22', pages })
    for (const what of missing) {
      expect(log).toContain(what)
      expect(reason).toContain(what)
    }
  })

  it('always refuses an incomplete current year', async () => {
    const amount = { 'skatteverket-2026-kortversion.html': swap('643 000 kronor', 'Kommer senare') }
    expect(await refusal({ today: '2026-03-02', pages: amount }))
      .toBe('2026 is not complete. Missing or not readable: State tax threshold (skiktgräns) at Skatteverket.')
    const regulation = { 'riksdagen-skiktgrans.json': swap('beskattningsåret 2027', 'något annat') }
    expect(await refusal({ file: WITHOUT_2027, today: '2027-03-01', pages: regulation }))
      .toBe('2027 is not complete. Missing or not readable: the regulation for State tax threshold (skiktgräns) at Riksdagen.')
  })
})

describe('a year without one of the regulations, like the skiktgräns of 2024', () => {
  const pages = { 'riksdagen-skiktgrans.json': swap('beskattningsåret 2026', 'något annat') }

  it('is accepted when a person has put the year in the file and Skatteverket has the same amounts', async () => {
    const log = await noChange({ pages })
    expect(log).toContain('2026: Skatteverket has the same amounts as the file. Not found: the regulation for State tax threshold (skiktgräns) at Riksdagen.')
  })

  it('does not hold back the next year', async () => {
    const { error, written } = await attempt({ file: WITHOUT_2027, pages })
    expect(error).toBeNull()
    expect(written).toBe(COMMITTED)
  })

  it('is refused when Skatteverket has another amount than the file', async () => {
    const file = without((data) => { data.sweden[2026].skiktgrans = 642_000 })
    expect(await refusal({ file, pages })).toContain('2026 is not complete.')
  })
})

describe('the tax table check', () => {
  const figures = committed().sweden
  const read = (year: number, table: number, rows = TAX_TABLES[`${year}/${table}`]) => parseTaxTable(taxTableBody(rows), year, table)
  const both = (year: number) => ({ 32: read(year, 32), 34: read(year, 34) })
  const raised = (key: string, salaryRow: number, kr: number): TaxTables => ({
    ...TAX_TABLES,
    [key]: TAX_TABLES[key].map((row, i) => (i === salaryRow ? { ...row, 'kolumn 1': String(Number(row['kolumn 1']) + kr) } : row)),
  })

  it('allows a shift of 30 kr a month and refuses 31', () => {
    // The same year twice moves nothing, so the shift is exactly what is added.
    const shiftedBy = (kr: number) => ({ ...both(2027), 34: read(2027, 34, raised('2027/34', 6, kr)['2027/34']) })
    const check = (kr: number) => checkTaxTables(2027, shiftedBy(kr), figures[2027], both(2027), figures[2027])
    expect(check(0)).toBe(0)
    expect(check(30)).toBe(30)
    expect(check(-30)).toBe(30)
    expect(() => check(31)).toThrow('The tax formula may have changed: check swedish-tax.ts. At 50 000 kr a month, the gap between tax table 34 and our formula moved 31 kr')
    expect(() => check(-31)).toThrow('swedish-tax.ts')
  })

  it('runs also when no figure has changed', async () => {
    expect(await refusal({ taxTables: raised('2027/32', 0, 40) })).toContain('check swedish-tax.ts')
  })

  it('does not hold the figures back when the tables are not published yet, and says so', async () => {
    const taxTables = { ...TAX_TABLES, '2027/32': [], '2027/34': [] }
    const { error, written, prText, log } = await attempt({ file: WITHOUT_2027, taxTables })
    const said = "Tax table check for 2027: did not run. Skatteverket's open data has no tax tables for 2027."
    expect(error).toBeNull()
    expect(written).toBe(COMMITTED)
    expect(prText).toContain(said)
    expect(log).toContain(said)
  })

  it('refuses a table without one of the salaries, or with only a part of the rows', () => {
    const rows = TAX_TABLES['2027/32']
    expect(() => read(2027, 32, rows.slice(1))).toThrow('Tax table 32 for 2027: no tax for a salary of 15 000 kr a month.')
    expect(() => parseTaxTable(JSON.stringify({ resultCount: 480, results: rows }), 2027, 32)).toThrow('incomplete')
  })
})

describe('the UK figures', () => {
  const RATE_PAGE = 'govuk-announcement-2026.json'
  const TABLE_PAGE = 'govuk-thresholds-2026.json'

  it('shows a changed rate for the stored period with its old and new value', async () => {
    const { error, written, prText } = await attempt({ pages: { [RATE_PAGE]: swap('4.1%', '3.75%') } })
    expect(error).toBeNull()
    expect(prText).toContain('| UK Plan 1 interest rate | 2026-09-01 to 2027-08-31 | 4.1 % | 3.75 % |')
    expect(written).toBe(COMMITTED.replace('4.1', '3.75'))
  })

  it('adds the next period after the stored one', async () => {
    const pages = {
      [RATE_PAGE]: (body: string) => body.replaceAll('2027', '2028').replaceAll('September 2026', 'September 2027').replaceAll('4.1%', '3.6%'),
    }
    const { error, written } = await attempt({ today: '2027-04-12', pages })
    expect(error).toBeNull()
    expect(JSON.parse(written).ukPlan1Rate).toEqual([...committed().ukPlan1Rate, { from: '2027-09-01', to: '2028-08-31', pct: 3.6 }])
  })

  it('refuses a period that leaves a gap, is shorter, or is older than the stored one', async () => {
    const period = (from: string, to: string) => ({
      [RATE_PAGE]: (body: string) => body.replaceAll('1 September 2026', from).replaceAll('31 August 2027', to),
    })
    const expected = 'Expected 2026-09-01 to 2027-08-31, or 2027-09-01 to 2028-08-31.'
    expect(await refusal({ pages: period('1 October 2027', '30 September 2028') })).toContain(expected)
    expect(await refusal({ pages: period('1 January 2027', '31 August 2027') })).toContain(expected)
    expect(await refusal({ pages: period('1 September 2025', '31 August 2026') })).toContain(expected)
  })

  it('allows 13 % and refuses more', async () => {
    expect((await attempt({ pages: { [RATE_PAGE]: swap('4.1%', '13%') } })).error).toBeNull()
    expect(await refusal({ pages: { [RATE_PAGE]: swap('4.1%', '13.1%') } })).toBe('UK Plan 1 interest rate is 13.1 %. Expected 0–13 %.')
  })

  // The wording of August 2023, when the Bank of England's rate decided.
  const capped = swap('the interest rate will be set at RPI 4.1%', 'the low interest rate cap is in effect, therefore the interest rate is currently 6%')

  it('refuses a page that says the rate in two ways, or in words it does not know, when the file has no rate for today', async () => {
    const file = without((data) => { data.ukPlan1Rate.pop() })
    expect(await refusal({ file, pages: { [RATE_PAGE]: swap('set at RPI 4.1%', 'set at RPI 3.9%') } })).toContain('gives both 4.1% and 3.9%')
    expect(await refusal({ file, pages: { [RATE_PAGE]: capped } })).toContain('Read the page and set the rate by hand.')
  })

  it('keeps the rate in the file on such a page, up to its last day, and still updates the rest', async () => {
    const log = await noChange({ pages: { [RATE_PAGE]: capped } })
    expect(log).toContain('The rate in the file is kept. It applies to 2027-08-31.')
    const { error, written } = await attempt({ file: WITHOUT_2027, pages: { [RATE_PAGE]: capped } })
    expect(error).toBeNull()
    expect(written).toBe(COMMITTED)

    const endsToday = without((data) => { data.ukPlan1Rate.pop() })
    expect((await attempt({ file: endsToday, today: '2026-08-31', pages: { [RATE_PAGE]: capped } })).error).toBeNull()
    expect(await refusal({ file: endsToday, today: '2026-09-01', pages: { [RATE_PAGE]: capped } })).toContain('set the rate by hand')
  })

  it('does not take a rate from the section about another plan', () => {
    const page = JSON.parse(saved(RATE_PAGE))
    page.details.body = page.details.body.replace('Plan 1 (1998-2012)', 'Plan 4')
    expect(() => parsePlan1Rate(JSON.stringify(page))).toThrow('no Plan 1 heading')
  })

  it('refuses a table without a row for Sweden, or with two', async () => {
    expect(await refusal({ pages: { [TABLE_PAGE]: swap('<td>Sweden</td>', '<td>Sverige</td>') } })).toContain('expected one row for Sweden, found 0')
    expect(await refusal({ pages: { [TABLE_PAGE]: swap('<td>Spain</td>', '<td>Sweden</td>') } })).toContain('found 2')
  })

  it('refuses a threshold or fixed amount that rises more than 10 % or falls', async () => {
    const table = (from: string, to: string) => ({ pages: { [TABLE_PAGE]: swap(from, to) } })
    expect((await attempt(table('£26,900.00', '£28,671.50'))).error).toBeNull() // exactly +10 % on £26 065
    expect(await refusal(table('£26,900.00', '£28,671.51'))).toContain('Expected 0–10 % above the one before, £26 065.')
    expect(await refusal(table('£26,900.00', '£26,064.00'))).toContain('is £26 064.')
    expect(await refusal(table('£428.00', '£448.44'))).toContain('fixed monthly amount, Sweden, is £448.44.') // +11 % on £404
  })

  it('goes by the title of a table, because its address can name the wrong year', async () => {
    const attachments = JSON.parse(saved('govuk-thresholds.json')).details.attachments
    const only2025 = JSON.stringify({ details: { attachments: attachments.slice(0, 2) } })
    expect(parseNewestThresholds(only2025)).toEqual({ year: 2025, path: expect.stringMatching(/-2024-25$/) })
    // And the page at that address must be for the same year.
    expect(await refusal({ pages: { [TABLE_PAGE]: saved('govuk-thresholds-2025.json') } })).toContain('not the one for 2026-2027')
  })

  it('waits 30 days for a new period after the last one ended, and not 31', async () => {
    const log = await noChange({ today: '2027-05-05' })
    expect(log).toContain('from 2026-04-06 to 2027-04-05')
    expect(await refusal({ today: '2027-05-06' })).toContain('the last known period ended 2027-04-05, more than 30 days ago')

    const rates = committed().ukPlan1Rate
    expect(() => checkNotOverdue(rates, 'Rate', '2027-09-30')).not.toThrow()
    expect(() => checkNotOverdue(rates, 'Rate', '2027-10-01')).toThrow('ended 2027-08-31')
  })
})

describe('text from a page', () => {
  const HOSTILE = 'INJECTED $(touch x) `id` ::error::x [click](https://example.com) <b>|</b>'

  it('never reaches the JSON, the pull request text or the log', async () => {
    const inHtml = (body: string) => body
      .replace('<title>', `<title>${HOSTILE} `)
      .replaceAll('<h2>', `<p>${HOSTILE}</p><h2>`)
      .replaceAll('</tbody>', `<tr><td>${HOSTILE}</td><td>${HOSTILE}</td></tr></tbody>`)
      .replaceAll('kort version</a>', `${HOSTILE}</a>`)
    const inJson = (body: string) => JSON.stringify(JSON.parse(body, (key, value) => {
      if (key === 'titel') return /belopp för år|skiktgräns/.test(value) ? value : HOSTILE
      if (key === 'body') return value.replaceAll('</p>', ` ${HOSTILE}</p>`)
      return value
    }))
    const pages = Object.fromEntries(Object.values(PAGES).map((file) => [
      file,
      (body: string) => (file.endsWith('.html') ? inHtml(body) : file.endsWith('.json') ? inJson(body) : `${HOSTILE}\n${body}`),
    ]))
    const file = without((data) => { delete data.sweden[2027]; data.ukPlan1Rate.pop() })
    const { error, written, prText, log } = await attempt({ file, pages })
    expect(error).toBeNull()
    expect(written).toBe(COMMITTED)
    for (const text of [prText, log]) {
      expect(text).toContain('59 600')
      expect(text).not.toMatch(/INJECTED|touch|::error|example\.com/)
    }
  })

  it.each([
    ['an amount', { 'skatteverket-2026-kortversion.html': swap('59 200 kronor', HOSTILE) }],
    ['an answer that is not JSON', { 'govuk-search.json': HOSTILE }],
    ['an address', { 'govuk-thresholds.json': swap('student-loans-2026-27', 'student-loans-2026-27/../INJECTED') }],
    ['the pounds for Sweden', { 'govuk-thresholds-2026.json': swap('£26,900.00', 'INJECTED') }],
  ])('is not repeated in the reason for a refusal: %s', async (_, pages) => {
    expect(await refusal({ pages })).not.toMatch(/INJECTED|touch|::error|example\.com/)
  })
})

describe('createGet', () => {
  const url = 'https://www.example.com/page'
  const responses = (...list: (number | 'offline')[]) => vi.fn(async () => {
    const next = list.shift()
    if (next === 'offline') throw new TypeError('fetch failed')
    return new Response('body', { status: next })
  })

  it('tries again twice after a network error or a 5xx answer', async () => {
    const send = responses('offline', 503, 200)
    const sleep = vi.fn(async () => {})
    expect(await createGet({ fetch: send, sleep })(url)).toBe('body')
    expect(send).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
  })

  it('gives up after the third answer, and at once on a 403', async () => {
    const down = responses(500, 502, 'offline', 200)
    await expect(createGet({ fetch: down, sleep: async () => {} })(url)).rejects.toThrow(`no answer from ${url}`)
    expect(down).toHaveBeenCalledTimes(3)
    const closed = responses(403, 200)
    await expect(createGet({ fetch: closed, sleep: async () => {} })(url)).rejects.toThrow(`HTTP 403 from ${url}`)
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('gives null for a 404 only when that is allowed', async () => {
    expect(await createGet({ fetch: responses(404) })(url, { allow404: true })).toBeNull()
    await expect(createGet({ fetch: responses(404) })(url)).rejects.toThrow('HTTP 404')
  })

  it('says who it is, sets a time limit, and pauses before the same host again', async () => {
    const send = responses(200, 200, 200)
    const sleep = vi.fn(async () => {})
    const get = createGet({ fetch: send, sleep })
    await get(url)
    await get('https://www.example.org/')
    expect(sleep).not.toHaveBeenCalled()
    await get(url)
    expect(sleep).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith(url, {
      headers: { 'User-Agent': 'hemma-os-yearly-figures/1.0' },
      signal: expect.any(AbortSignal),
    })
  })
})
