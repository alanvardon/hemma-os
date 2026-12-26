// Read the yearly Swedish tax amounts and UK Plan 1 student loan figures from the
// official sites, check them, and update web/src/lib/yearly-figures.json.
//
// Run by .github/workflows/yearly-figures.yml every Monday, which opens a pull
// request when the file changed. Plan 207.
//
// Two rules hold for the whole file:
//  1. Nothing is written unless every source answered and every check passed.
//     Anything else ends with exit code 1, so that a person looks.
//  2. Free text from a page is never passed on. A page can only give us numbers,
//     dates and addresses on its own site, each matched against a strict pattern.
//     Everything else in the JSON, the log and the pull request text is our words.
//
// Node 22 ESM, no npm packages. The network is passed in as `get`, so everything
// but main() can be tested without it.

import { realpathSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
// The app's own formulas, so that the tax table check tests what the app uses.
import { grundavdrag, jobbskatteavdrag, STATE_TAX_RATE } from '../web/src/lib/swedish-tax.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
export const FIGURES_PATH = resolve(HERE, '../web/src/lib/yearly-figures.json')

// Skatteverket refuses a faked browser name and accepts a plain one.
const USER_AGENT = 'hemma-os-yearly-figures/1.0'
const TIMEOUT_MS = 20_000
const RETRY_WAITS_MS = [1_000, 3_000]
const SAME_HOST_PAUSE_MS = 300

const MAX_GROWTH_PCT = 10 // per year, for every amount in kronor or pounds
const MAX_CAP_DIFF_KR = 5 // fastighetsavgift cap against inkomstbasbelopp ÷ 8
const MAX_RATE_PCT = 13
const MAX_TABLE_SHIFT_KR = 30 // per month, between two income years
const MAX_DAYS_AFTER_UK_PERIOD = 30
// From this day (MM-DD) an incomplete next year is a failure and not a "not yet".
// Skatteverket published the pages for 2026 and 2027 on 16 and 17 December.
const NEXT_YEAR_DUE = '12-22'

const SKATTEVERKET = 'https://www.skatteverket.se'
const K10_URL = `${SKATTEVERKET}/foretag/drivaforetag/foretagsformer/famansforetag/beloppochprocentsatser.4.34f3b0b713e2cf5455b7288.html`
const RIKSDAGEN = 'https://data.riksdagen.se'
const GOVUK = 'https://www.gov.uk'
const ANNOUNCEMENT = '/government/news/student-loans-interest-rates-and-repayment-threshold-announcement'
const ANNOUNCEMENT_SEARCH_URL = `${GOVUK}/api/search.json?q=student%20loans%20interest%20rates%20repayment%20threshold%20announcement&count=20`
const OVERSEAS = '/government/publications/overseas-earnings-thresholds-for-plan-1-student-loans'
const TAX_TABLES_URL = 'https://skatteverket.entryscape.net/rowstore/dataset/88320397-5c32-4c16-ae79-d36d95b17b95'

export const yearPageUrl = (year) => `${SKATTEVERKET}/privat/skatter/beloppochprocent/${year}`
export const regulationSearchUrl = (figure) =>
  `${RIKSDAGEN}/dokumentlista/?sok=${encodeURIComponent(REGULATIONS[figure].search)}&doktyp=sfs&sort=datum&sortorder=desc&utformat=json&sz=60`
export const regulationUrl = (number) => `${RIKSDAGEN}/dokument/sfs-${number.replace(':', '-')}.text`
export const taxTableUrl = (year, table) =>
  `${TAX_TABLES_URL}?${new URLSearchParams({ år: year, tabellnr: table, 'antal dgr': '30B', _limit: 500 })}`

/** Every reason to stop. The message is shown to a person, so it holds only our own words. */
class Refused extends Error {}
const refuse = (message) => { throw new Refused(message) }

// --- Reading a page ---------------------------------------------------------

const KRONOR = '(\\d{1,3}(?: \\d{3})+) kronor'
const PERCENT = '(\\d{1,2}(?:\\.\\d{1,2})?)%'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAY = `(\\d{1,2} (?:${MONTHS.join('|')}) \\d{4})`

/** Visible text on one line. `\s` also covers the non-breaking spaces both sites use. */
const visibleText = (html) => html
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;|&#160;|&#xa0;/gi, ' ')
  .replace(/\s+/g, ' ')
  .trim()

/** Every table row as a list of cell texts. */
const tableRows = (html) => [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
  .map((row) => [...row[1].matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((cell) => visibleText(cell[2])))

/** The one number that `pattern` finds, or null. Two different ones are never guessed between. */
function onlyNumber(text, pattern, what) {
  const found = new Set([...text.matchAll(pattern)].map((m) => Number(m[1].replace(/[ ,]/g, ''))))
  if (found.size > 1) refuse(`${what}: the page gives different amounts, ${[...found].map(spaced).join(' and ')}.`)
  return found.size ? [...found][0] : null
}

function parseJson(body, what) {
  try {
    return JSON.parse(body.replace(/^\uFEFF/, ''))
  } catch {
    return refuse(`${what}: the answer is not JSON.`) // the parser's own message quotes the page
  }
}

// --- Skatteverket: the amounts ----------------------------------------------

/**
 * The address of the short version for `year`, or null. The year is read from the
 * address and never from the title: the 2027 page is called "inkomstår 2026".
 */
export function parseShortVersionLink(html, year) {
  const link = new RegExp(`href="(/privat/skatter/beloppochprocent/${year}/[a-z0-9.]*kortversion[a-z0-9.]*\\.html)"`, 'i')
  return html.match(link)?.[1] ?? null
}

/** Four amounts from the short version. An amount that is not there, or not a number, is null. */
export function parseShortVersion(html, year) {
  const rows = tableRows(html)
  const inRow = (label) => {
    const cells = rows.filter((row) => row[0] === label).map((row) => row[1] ?? '')
    return onlyNumber(cells.join('\n'), new RegExp(`^${KRONOR}$`, 'gm'), `Skatteverket ${year}, ${label}`)
  }
  return {
    prisbasbelopp: inRow('Prisbasbelopp'),
    inkomstbasbelopp: inRow('Inkomstbasbelopp'),
    skiktgrans: inRow('Skiktgräns (20 %)'),
    fastighetsavgiftCap: onlyNumber(
      visibleText(html),
      new RegExp(`Den kommunala fastighetsavgiften för småhus är ${KRONOR} eller högst 0,75 %`, 'g'),
      `Skatteverket ${year}, fastighetsavgift`,
    ),
  }
}

/** Grundbelopp for `year` from the K10 page, or null. The page has more tables with the same years. */
export function parseGrundbelopp(html, year) {
  const amounts = [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)]
    .map((table) => tableRows(table[0]))
    .filter((rows) => rows[0]?.[1] === 'Grundbelopp (4 inkomstbasbelopp)')
    .flatMap((rows) => rows.filter((row) => row[0] === `Inkomstår ${year}`).map((row) => row[1] ?? ''))
  return onlyNumber(amounts.join('\n'), new RegExp(`^${KRONOR}$`, 'gm'), `Skatteverket K10 ${year}, grundbelopp`)
}

// --- Riksdagen: the regulations that set three of the amounts ---------------

const REGULATIONS = {
  prisbasbelopp: {
    search: 'prisbasbelopp',
    title: 'om prisbasbelopp och förhöjt prisbasbelopp för år',
    sentence: `Prisbasbeloppet och det förhöjda prisbasbeloppet enligt [^.]{0,30}\\. [^.]{0,60} ska vara ${KRONOR} respektive [\\d ]+ kronor för år`,
  },
  inkomstbasbelopp: {
    search: 'inkomstbasbelopp',
    title: 'om inkomstbasbelopp för år',
    sentence: `Inkomstbasbeloppet enligt [^.]{0,30}\\. [^.]{0,60} ska vara ${KRONOR} för år`,
  },
  skiktgrans: {
    search: 'skiktgräns',
    title: 'om skiktgräns för statlig inkomstskatt för beskattningsåret',
    sentence: `skiktgränsen till ${KRONOR} för beskattningsåret`,
  },
}

/** The number of the regulation for `year`, for example "2026:1779", or null. */
export function parseRegulationNumber(body, figure, year) {
  const list = parseJson(body, `Riksdagen, ${figure}`).dokumentlista
  if (!list) refuse(`Riksdagen, ${figure}: the search answer has a new format.`)
  const title = new RegExp(`^Förordning \\((\\d{4}:\\d{1,5})\\) ${REGULATIONS[figure].title} ${year}$`)
  const numbers = [...new Set([list.dokument ?? []].flat()
    .map((doc) => String(doc?.titel).replace(/\s+/g, ' ').trim().match(title)?.[1])
    .filter(Boolean))]
  if (numbers.length > 1) refuse(`Riksdagen, ${figure} ${year}: more than one regulation, ${numbers.join(' and ')}.`)
  return numbers[0] ?? null
}

/** The amount the regulation sets for `year`, or null. */
export function parseRegulationAmount(body, figure, year) {
  return onlyNumber(visibleText(body), new RegExp(`${REGULATIONS[figure].sentence} ${year}\\.`, 'g'), `Riksdagen, ${figure} ${year}`)
}

// --- GOV.UK: Plan 1 ---------------------------------------------------------

/** The path of the newest yearly announcement. Its address ends in a counter. */
export function parseAnnouncementPath(body) {
  const results = parseJson(body, 'GOV.UK search').results
  const address = new RegExp(`^${ANNOUNCEMENT}(?:--\\d{1,3})?$`)
  const newest = (Array.isArray(results) ? results : [])
    .filter((r) => address.test(r?.link) && /^\d{4}-\d{2}-\d{2}T/.test(r.public_timestamp))
    .sort((a, b) => b.public_timestamp.localeCompare(a.public_timestamp))[0]
  return newest?.link ?? refuse('GOV.UK search: no yearly student loan announcement found.')
}

function isoDate(words) {
  const [day, month, year] = words.split(' ')
  return new Date(Date.UTC(Number(year), MONTHS.indexOf(month), Number(day))).toISOString().slice(0, 10)
}

/**
 * The Plan 1 rate and its period. The page must say the rate twice, as the maximum
 * and as the rate that is set. When the Bank of England's rate makes Plan 1 cheaper
 * than RPI, the page is written in another way: then a person has to read it.
 */
export function parsePlan1Rate(body) {
  const html = parseJson(body, 'GOV.UK Plan 1 rate').details?.body
  if (typeof html !== 'string') refuse('GOV.UK Plan 1 rate: the answer has a new format.')
  const headings = [...html.matchAll(/<h[2-4]\b[^>]*>([\s\S]*?)<\/h[2-4]>/gi)]
    .map((h) => ({ at: h.index, plan: visibleText(h[1]).match(/\bPlan (\d)\b/)?.[1] }))
  const start = headings.find((h) => h.plan === '1')
  if (!start) refuse('GOV.UK Plan 1 rate: no Plan 1 heading on the page.')
  const end = headings.find((h) => h.at > start.at && h.plan && h.plan !== '1')
  const text = visibleText(html.slice(start.at, end?.at))

  const maximum = text.match(new RegExp(
    `maximum interest rate on Plan 1 Income Contingent Repayment Loans during the period ${DAY} (?:until|to) ${DAY} will be ${PERCENT}`))
  const set = text.match(new RegExp(`the interest rate will be set at RPI \\(?${PERCENT}`))
  if (!maximum || !set || /\bcap\b/i.test(text)) {
    refuse('GOV.UK Plan 1 rate: the text is written in a new way. A lower rate than RPI may apply. Read the page and set the rate by hand.')
  }
  if (Number(maximum[3]) !== Number(set[1])) {
    refuse(`GOV.UK Plan 1 rate: the page gives both ${Number(maximum[3])}% and ${Number(set[1])}%.`)
  }
  return { from: isoDate(maximum[1]), to: isoDate(maximum[2]), pct: Number(set[1]) }
}

const THRESHOLDS_TITLE = /^Overseas earnings thresholds for Plan 1 student loans, (\d{4})-(\d{2})$/
/** 2026 for a title that ends in "2026-27", else null. */
function thresholdsYear(title) {
  const m = String(title).trim().match(THRESHOLDS_TITLE)
  return m && (Number(m[1]) + 1) % 100 === Number(m[2]) ? Number(m[1]) : null
}

/** The newest English table: its first year from the TITLE, because the address can name another year. */
export function parseNewestThresholds(body) {
  const attachments = parseJson(body, 'GOV.UK thresholds').details?.attachments
  const address = new RegExp(`^${OVERSEAS}/[a-z0-9-]+$`)
  const newest = (Array.isArray(attachments) ? attachments : [])
    .filter((a) => a?.locale === 'en' && address.test(a.url))
    .map((a) => ({ year: thresholdsYear(a.title), path: a.url }))
    .filter((a) => a.year)
    .sort((a, b) => b.year - a.year)[0]
  return newest ?? refuse('GOV.UK thresholds: no English table with a year in its title.')
}

/** The row for Sweden in the table that starts in April `year`. */
export function parseSwedenThreshold(body, year) {
  const page = parseJson(body, 'GOV.UK thresholds')
  if (thresholdsYear(page.title) !== year) refuse(`GOV.UK thresholds: the table is not the one for ${year}-${year + 1}.`)
  const rows = tableRows(String(page.details?.body))
  const threshold = rows[0]?.indexOf('Earnings threshold (GBP)') ?? -1
  const fixed = rows[0]?.indexOf('Fixed monthly repayment (GBP)') ?? -1
  if (threshold < 0 || fixed < 0) refuse('GOV.UK thresholds: the table has other columns than before.')
  const sweden = rows.filter((row) => row[0] === 'Sweden')
  if (sweden.length !== 1) refuse(`GOV.UK thresholds: expected one row for Sweden, found ${sweden.length}.`)
  const pounds = (cell) => cell?.match(/^£(\d{1,3}(?:,\d{3})*(?:\.\d{2})?)$/)?.[1].replaceAll(',', '')
    ?? refuse('GOV.UK thresholds: an amount for Sweden is not a number in pounds.')
  return {
    from: `${year}-04-06`,
    to: `${year + 1}-04-05`,
    thresholdGbp: Number(pounds(sweden[0][threshold])),
    fixedMonthlyGbp: Number(pounds(sweden[0][fixed])),
  }
}

// --- Checks -----------------------------------------------------------------

/** Spaces between thousands. Amounts have at most two decimals, so those stay together. */
const spaced = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
const kr = (n) => `${spaced(n)} kr`
const gbp = (n) => `£${spaced(n)}`

const SWEDISH = {
  prisbasbelopp: 'Price base amount (prisbasbelopp)',
  inkomstbasbelopp: 'Income base amount (inkomstbasbelopp)',
  skiktgrans: 'State tax threshold (skiktgräns)',
  fastighetsavgiftCap: 'Property fee cap (fastighetsavgift)',
  grundbelopp: 'Dividend allowance (grundbelopp)',
}

/** Refuses an amount that is not 0–10 % above the one before it. Compared in öre or pence. */
function checkGrowth(what, value, before, unit) {
  const [now, last] = [Math.round(value * 100), Math.round(before * 100)]
  if (!(now >= last && now * 100 <= last * (100 + MAX_GROWTH_PCT))) {
    refuse(`${what} is ${unit(value)}. Expected 0–${MAX_GROWTH_PCT} % above the one before, ${unit(before)}.`)
  }
}

/**
 * Compares what the sources say about one year. Only amounts that both sides have
 * are compared, so it can run before a year is complete.
 */
export function checkSourcesAgree(year, skatteverket, regulations, previous) {
  for (const [figure, { number, amount }] of Object.entries(regulations)) {
    if (skatteverket[figure] !== null && amount !== null && skatteverket[figure] !== amount) {
      refuse(`${SWEDISH[figure]} ${year}: Skatteverket says ${kr(skatteverket[figure])}, regulation ${number} says ${kr(amount)}. They must agree.`)
    }
  }
  const { inkomstbasbelopp, fastighetsavgiftCap: cap, grundbelopp } = skatteverket
  // The cap was 6 000 kr in 2008, when the inkomstbasbelopp was 48 000, and follows it since.
  const expectedCap = (6_000 * inkomstbasbelopp) / 48_000
  if (cap !== null && inkomstbasbelopp !== null && Math.abs(cap - expectedCap) > MAX_CAP_DIFF_KR) {
    refuse(`${SWEDISH.fastighetsavgiftCap} ${year}: Skatteverket says ${kr(cap)}. Expected ${kr(Math.round(expectedCap))}, at most ${MAX_CAP_DIFF_KR} kr off.`)
  }
  if (previous && grundbelopp !== null && grundbelopp !== 4 * previous.inkomstbasbelopp) {
    refuse(`${SWEDISH.grundbelopp} ${year}: Skatteverket says ${kr(grundbelopp)}. Expected 4 × the ${year - 1} income base amount, ${kr(4 * previous.inkomstbasbelopp)}.`)
  }
}

const addDays = (iso, days) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10)
/** Last day of the year that starts on `from`. */
const yearFrom = (from) => addDays(`${Number(from.slice(0, 4)) + 1}${from.slice(4)}`, -1)

/**
 * The stored periods with `found` put in: as a new last period, or in place of the
 * last one when it has the same dates, because GOV.UK may correct a figure.
 *
 * Not covered: a rate that is lowered in the middle of a period. GOV.UK leaves the
 * yearly announcement as it is and lists such a change on another page, which lags
 * months behind (gov.uk/guidance/how-interest-is-calculated-plan-1).
 */
export function mergePeriod(periods, found, what) {
  const last = periods.at(-1)
  if (found.from === last.from && found.to === last.to) return [...periods.slice(0, -1), found]
  const next = addDays(last.to, 1)
  if (found.from !== next || found.to !== yearFrom(next)) {
    refuse(`${what}: GOV.UK's newest period is ${found.from} to ${found.to}. Expected ${last.from} to ${last.to}, or ${next} to ${yearFrom(next)}.`)
  }
  return [...periods, found]
}

/** GOV.UK publishes a new period before the old one ends. Some delay is normal, a long one is not. */
export function checkNotOverdue(periods, what, today) {
  const { to } = periods.at(-1)
  if (today > addDays(to, MAX_DAYS_AFTER_UK_PERIOD)) {
    refuse(`${what}: the last known period ended ${to}, more than ${MAX_DAYS_AFTER_UK_PERIOD} days ago, and GOV.UK shows no new one.`)
  }
}

// --- The tax tables: has a FORMULA changed? ---------------------------------

const TAX_TABLES = [32, 34]
const SALARIES = [15_000, 20_000, 25_000, 30_000, 35_000, 42_000, 50_000, 56_000, 60_000, 68_000, 76_000]

/** Income tax per month on a salary, from the app's formulas. The table number is the municipal rate. */
function monthlyTax(salary, table, { prisbasbelopp, skiktgrans }) {
  const income = salary * 12
  const allowance = grundavdrag(income, prisbasbelopp)
  const taxable = Math.floor(Math.max(0, income - allowance) / 100) * 100
  const tax = taxable * (table / 100) + Math.max(0, taxable - skiktgrans) * STATE_TAX_RATE
  return (tax - Math.min(tax, jobbskatteavdrag(income, allowance, table / 100, prisbasbelopp))) / 12
}

/** One of Skatteverket's monthly tables as numbers, or null when the year has none yet. */
export function parseTaxTable(body, year, table) {
  const what = `Tax table ${table} for ${year}`
  const { resultCount, results } = parseJson(body, what)
  if (resultCount === 0) return null
  if (!Array.isArray(results) || results.length !== resultCount) refuse(`${what}: the answer is incomplete.`)
  const whole = (value) => (/^\d{1,7}$/.test(value) ? Number(value) : NaN)
  return SALARIES.map((salary) => {
    const row = results.find((r) => whole(r['inkomst fr.o.m.']) <= salary && whole(r['inkomst t.o.m.']) >= salary)
    const tax = whole(row?.['kolumn 1'])
    if (Number.isNaN(tax)) refuse(`${what}: no tax for a salary of ${kr(salary)} a month.`)
    return { salary, middle: (whole(row['inkomst fr.o.m.']) + whole(row['inkomst t.o.m.'])) / 2, tax }
  })
}

/**
 * Our tax is always a little below the tables, because they include fees we leave
 * out. That gap barely moves between two years, unless the steps in the law did.
 * Returns the largest move in kr a month.
 */
export function checkTaxTables(year, tables, figures, previousTables, previousFigures) {
  let largest = 0
  for (const table of TAX_TABLES) {
    tables[table].forEach((row, i) => {
      const before = previousTables[table][i]
      const gap = row.tax - monthlyTax(row.middle, table, figures)
      const shift = Math.abs(gap - (before.tax - monthlyTax(before.middle, table, previousFigures)))
      if (shift > MAX_TABLE_SHIFT_KR) {
        refuse(`The tax formula may have changed: check swedish-tax.ts. At ${kr(row.salary)} a month, the gap between tax table ${table} and our formula moved ${Math.ceil(shift)} kr from ${year - 1} to ${year}. Expected at most ${MAX_TABLE_SHIFT_KR} kr.`)
      }
      largest = Math.max(largest, shift)
    })
  }
  return Math.round(largest)
}

// --- The file and the pull request text -------------------------------------

/** One line per year or period, so that a diff shows only what changed. */
export function formatFigures(data) {
  const line = (entry) => `{ ${Object.entries(entry).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(', ')} }`
  const list = (periods) => periods.map((p) => `    ${line(p)}`).join(',\n')
  return `{
  "_comment": ${JSON.stringify(data._comment)},
  "sweden": {
${Object.entries(data.sweden).map(([year, figures]) => `    ${JSON.stringify(year)}: ${line(figures)}`).join(',\n')}
  },
  "ukPlan1Rate": [
${list(data.ukPlan1Rate)}
  ],
  "ukPlan1Sweden": [
${list(data.ukPlan1Sweden)}
  ]
}
`
}

/** Every value that is new or differs, with the old one (undefined when new). */
export function listChanges(before, after) {
  const changes = []
  const compare = (label, period, was, is, unit) => {
    if (was !== is) changes.push({ label, period, before: was === undefined ? undefined : unit(was), after: unit(is) })
  }
  for (const [year, figures] of Object.entries(after.sweden)) {
    for (const [figure, label] of Object.entries(SWEDISH)) compare(label, year, before.sweden[year]?.[figure], figures[figure], kr)
  }
  const uk = [
    ['ukPlan1Rate', 'pct', 'UK Plan 1 interest rate', (n) => `${n} %`],
    ['ukPlan1Sweden', 'thresholdGbp', 'UK Plan 1 threshold, Sweden', gbp],
    ['ukPlan1Sweden', 'fixedMonthlyGbp', 'UK Plan 1 fixed monthly amount, Sweden', gbp],
  ]
  for (const [list, key, label, unit] of uk) {
    for (const p of after[list]) compare(label, `${p.from} to ${p.to}`, before[list].find((b) => b.from === p.from)?.[key], p[key], unit)
  }
  return changes
}

export function pullRequestText({ changes, notes, sources }) {
  return `The yearly figures on the official sites differ from the ones in the app. The job \`yearly-figures\` read them, checked them and wrote them to \`web/src/lib/yearly-figures.json\`. The tests that use the figures and the build passed before this pull request was opened.

## Figures

| Figure | Period | In the app now | New |
|---|---|---|---|
${changes.map((c) => `| ${c.label} | ${c.period} | ${c.before ?? 'none'} | ${c.after} |`).join('\n')}

## Checks

${notes.map((note) => `- ${note}`).join('\n')}

## Sources

${sources.map(({ name, url }) => `- [${name}](${url})`).join('\n')}

## Before you merge

1. Compare the new figures with the sources above.
2. Start the required checks. GitHub does not start them for a pull request that a job opened. Press **Update branch**, or close this pull request and open it again.
`
}

// --- One run ----------------------------------------------------------------

/** One Swedish year: its figures, or why it is left out for now. `stored` is what the file has for it. */
async function readSwedishYear({ year, required, previous, stored, get, k10, searches }) {
  const index = await get(yearPageUrl(year), { allow404: !required })
  if (index === null) return { skipped: `Skatteverket has not published ${year} yet (404).` }

  const link = parseShortVersionLink(index, year)
  const skatteverket = {
    ...parseShortVersion(link ? await get(SKATTEVERKET + link) : '', year),
    grundbelopp: parseGrundbelopp(k10, year),
  }
  const regulations = {}
  for (const figure of Object.keys(REGULATIONS)) {
    const number = parseRegulationNumber(searches[figure], figure, year)
    regulations[figure] = { number, amount: number && parseRegulationAmount(await get(regulationUrl(number)), figure, year) }
  }
  checkSourcesAgree(year, skatteverket, regulations, previous)

  const amounts = Object.keys(SWEDISH).filter((figure) => skatteverket[figure] === null).map((figure) => `${SWEDISH[figure]} at Skatteverket`)
  const unconfirmed = Object.keys(REGULATIONS).filter((figure) => regulations[figure].amount === null).map((figure) => `the regulation for ${SWEDISH[figure]} at Riksdagen`)
  // Some years have no regulation for an amount, like the skiktgräns of 2024. A person
  // then puts the year in the file, and Skatteverket alone is enough to confirm it.
  const inFile = stored && Object.keys(SWEDISH).every((figure) => skatteverket[figure] === stored[figure])
  if (amounts.length || (unconfirmed.length && !inFile)) return { missing: [...amounts, ...unconfirmed] }

  // In the order of the file, and nothing else from the page.
  const figures = Object.fromEntries(Object.keys(SWEDISH).map((figure) => [figure, skatteverket[figure]]))
  if (previous) {
    for (const [figure, label] of Object.entries(SWEDISH)) checkGrowth(`${label} ${year}`, figures[figure], previous[figure], kr)
  }
  return { figures, unconfirmed, numbers: Object.values(regulations).filter((r) => r.amount !== null).map((r) => r.number) }
}

/**
 * Reads every source and returns the new figures. Throws on the first thing that is
 * wrong. Touches nothing but the network, through `get`.
 */
export async function updateFigures({ existing, today, get, log = () => {} }) {
  const thisYear = Number(today.slice(0, 4))
  const sweden = { ...existing.sweden }
  const notes = []
  const sources = []
  const note = (text) => { notes.push(text); log(text) }

  // Sweden, this year and the next.
  const k10 = await get(K10_URL)
  const searches = {}
  for (const figure of Object.keys(REGULATIONS)) searches[figure] = await get(regulationSearchUrl(figure))
  for (const year of [thisYear, thisYear + 1]) {
    const previous = sweden[year - 1]
    const isOldest = Number(Object.keys(existing.sweden)[0]) === year
    if (!previous && !isOldest) refuse(`The file has no amounts for ${year - 1}, so those for ${year} cannot be checked.`)
    const required = year === thisYear
    const { figures, numbers, unconfirmed, skipped, missing } = await readSwedishYear({ year, required, previous, stored: existing.sweden[year], get, k10, searches })
    if (missing) {
      const what = `${year} is not complete. Missing or not readable: ${missing.join('; ')}.`
      if (required) refuse(what)
      if (today >= `${thisYear}-${NEXT_YEAR_DUE}`) refuse(`${what} It should be there from ${thisYear}-${NEXT_YEAR_DUE}.`)
      note(`${what} Left out for now.`)
    } else if (skipped) {
      note(`${skipped} Left out for now.`)
    } else {
      sweden[year] = figures
      note(unconfirmed.length
        ? `${year}: Skatteverket has the same amounts as the file. Not found: ${unconfirmed.join('; ')}.`
        : `${year}: Skatteverket and the regulations ${numbers.join(', ')} agree.`)
      log(`  ${Object.entries(figures).map(([figure, amount]) => `${figure} ${spaced(amount)}`).join(', ')}`)
      sources.push({ name: `Skatteverket, amounts for ${year}`, url: yearPageUrl(year) })
      for (const number of numbers) sources.push({ name: `Riksdagen, regulation ${number}`, url: regulationUrl(number) })
    }
  }
  sources.push({ name: 'Skatteverket, amounts for form K10', url: K10_URL })

  // Sweden, the formulas. Runs every time, also when no amount has changed.
  const tables = {}
  const readTables = async (year) => {
    tables[year] ??= {}
    for (const table of TAX_TABLES) {
      if (tables[year][table] === undefined) tables[year][table] = parseTaxTable(await get(taxTableUrl(year, table)), year, table)
    }
    return TAX_TABLES.every((table) => tables[year][table])
  }
  for (const year of [thisYear, thisYear + 1]) {
    if (!sweden[year]) continue
    if (!sweden[year - 1]) {
      note(`Tax table check for ${year}: did not run. The file has no amounts for ${year - 1} to compare with.`)
      continue
    }
    const absent = []
    for (const y of [year - 1, year]) if (!(await readTables(y))) absent.push(y)
    if (absent.length) {
      note(`Tax table check for ${year}: did not run. Skatteverket's open data has no tax tables for ${absent.join(' or ')}. The job tries again every week.`)
      continue
    }
    const shift = checkTaxTables(year, tables[year], sweden[year], tables[year - 1], sweden[year - 1])
    note(`Tax table check for ${year}: passed. The largest shift against ${year - 1} is ${shift} kr a month, and ${MAX_TABLE_SHIFT_KR} is allowed.`)
  }

  // The UK.
  const announcement = parseAnnouncementPath(await get(ANNOUNCEMENT_SEARCH_URL))
  const announcementPage = await get(`${GOVUK}/api/content${announcement}`)
  let { ukPlan1Rate } = existing
  let rate = null
  try {
    rate = parsePlan1Rate(announcementPage)
  } catch (err) {
    // The file has a rate for today, perhaps set by a person who has read the page. Then
    // the wording must not hold back the other figures. Without one, a person has to look.
    const { to } = ukPlan1Rate.at(-1)
    if (!(err instanceof Refused) || today > to) throw err
    note(`${err.message} The rate in the file is kept. It applies to ${to}.`)
  }
  if (rate) {
    if (!(rate.pct >= 0 && rate.pct <= MAX_RATE_PCT)) refuse(`UK Plan 1 interest rate is ${rate.pct} %. Expected 0–${MAX_RATE_PCT} %.`)
    ukPlan1Rate = mergePeriod(ukPlan1Rate, rate, 'UK Plan 1 interest rate')
    checkNotOverdue(ukPlan1Rate, 'UK Plan 1 interest rate', today)
    note(`UK Plan 1 interest rate: ${rate.pct} % from ${rate.from} to ${rate.to}. Only GOV.UK gives it, so it is checked against a range and not against a second source.`)
  }
  sources.push({ name: 'GOV.UK, student loan interest rates', url: GOVUK + announcement })

  const newest = parseNewestThresholds(await get(`${GOVUK}/api/content${OVERSEAS}`))
  const threshold = parseSwedenThreshold(await get(`${GOVUK}/api/content${newest.path}`), newest.year)
  const ukPlan1Sweden = mergePeriod(existing.ukPlan1Sweden, threshold, 'UK Plan 1 threshold, Sweden')
  const before = ukPlan1Sweden.at(-2)
  if (before) {
    checkGrowth('UK Plan 1 threshold, Sweden,', threshold.thresholdGbp, before.thresholdGbp, gbp)
    checkGrowth('UK Plan 1 fixed monthly amount, Sweden,', threshold.fixedMonthlyGbp, before.fixedMonthlyGbp, gbp)
  }
  checkNotOverdue(ukPlan1Sweden, 'UK Plan 1 threshold, Sweden', today)
  note(`UK Plan 1 in Sweden: threshold ${gbp(threshold.thresholdGbp)}, fixed monthly amount ${gbp(threshold.fixedMonthlyGbp)}, from ${threshold.from} to ${threshold.to}. Also only from GOV.UK.`)
  sources.push({ name: 'GOV.UK, overseas thresholds for Plan 1', url: GOVUK + OVERSEAS })

  return { data: { ...existing, sweden, ukPlan1Rate, ukPlan1Sweden }, notes, sources }
}

/** Reads the file, updates it, and writes it and the pull request text only when a figure changed. */
export async function run({ figuresPath = FIGURES_PATH, prTextPath, today, get, log = console.log }) {
  const raw = await readFile(figuresPath, 'utf8')
  const existing = parseJson(raw, 'yearly-figures.json')
  if (formatFigures(existing) !== raw) refuse('yearly-figures.json is not in the format this script writes, so an update would change more than the figures.')

  const { data, notes, sources } = await updateFigures({ existing, today, get, log })
  const changes = listChanges(existing, data)
  if (!changes.length) {
    log('No change: the file already has these figures. Nothing written.')
    return changes
  }
  for (const c of changes) log(`Changed: ${c.label}, ${c.period}: ${c.before ?? 'none'} -> ${c.after}`)
  const text = pullRequestText({ changes, notes, sources })
  if (prTextPath) await writeFile(prTextPath, text, 'utf8')
  await writeFile(figuresPath, formatFigures(data), 'utf8') // last, so that it only happens when all else worked
  log(`Wrote ${changes.length} change(s).`)
  return changes
}

// --- Network ----------------------------------------------------------------

const wait = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * A polite GET that returns the body. Tries again on a network error or a 5xx answer,
 * waits a little between requests to the same host, and refuses every other answer
 * than 200. With `allow404`, a 404 gives null.
 */
export function createGet({ fetch: send = fetch, sleep = wait } = {}) {
  const visited = new Set()
  return async (url, { allow404 = false } = {}) => {
    const { host } = new URL(url)
    if (visited.has(host)) await sleep(SAME_HOST_PAUSE_MS)
    visited.add(host)
    for (let attempt = 0; ; attempt++) {
      let status = 'no answer'
      try {
        const res = await send(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) })
        if (res.status === 200) return await res.text()
        status = `HTTP ${res.status}`
        if (res.status === 404 && allow404) return null
        if (res.status < 500) attempt = RETRY_WAITS_MS.length
      } catch {
        // No connection, or the time limit: the same as a 5xx answer.
      }
      if (attempt >= RETRY_WAITS_MS.length) refuse(`${status} from ${url}`)
      await sleep(RETRY_WAITS_MS[attempt])
    }
  }
}

// The real path: started through a symlink, the script would else do nothing and look green.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format()
  run({ today, get: createGet(), prTextPath: process.env.PR_TEXT_PATH }).catch((err) => {
    // `::error::` shows the reason at the top of the run's page on GitHub.
    const reason = err instanceof Refused ? err.message : `Unexpected ${err.name} in the script. ${err.stack}`
    console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}Yearly figures not updated, nothing written. ${reason}`)
    process.exitCode = 1
  })
}
