// Read what every kommun and region takes in tax from Skatteverket's open data, check
// it, and update web/src/lib/municipal-tax.json.
//
// Run by .github/workflows/yearly-figures.yml every Monday, after
// update-yearly-figures.mjs and with the same two rules: nothing is written unless
// everything is right, and no text from the source is passed on. Names of kommuner
// come from the file, and never from the answer.

import { realpathSync } from 'node:fs'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createGet } from './update-yearly-figures.mjs'

export const TAX_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../web/src/lib/municipal-tax.json')
const DATASET = 'https://skatteverket.entryscape.net/rowstore/dataset/c67b320b-ffee-4876-b073-dd9236cd2a99'
const PAGE = 500
const MIN_PCT = 25
const MAX_PCT = 40
const MAX_CHANGE = 2 // percentage points in a year; the largest for 2027 was 1.00
// From this day (MM-DD) a next year that is not there is a failure and not a "not yet".
const NEXT_YEAR_DUE = '12-22'

export const taxPageUrl = (year, offset) => `${DATASET}?${new URLSearchParams({ år: year, _limit: PAGE, _offset: offset })}`

/** Every reason to stop. The message is shown to a person, so it holds only our own words. */
class Refused extends Error {}
const refuse = (message) => { throw new Refused(message) }

/** One line for each kommun, so that a pull request shows what changed. */
export function formatTax({ _comment, kommuner }) {
  const lines = Object.keys(kommuner).sort().map((code) => {
    const { name, tax } = kommuner[code]
    const years = Object.keys(tax).sort().map((year) => `"${year}": ${tax[year]}`).join(', ')
    return `    "${code}": { "name": ${JSON.stringify(name)}, "tax": { ${years} } }`
  })
  return `{\n  "_comment": ${JSON.stringify(_comment)},\n  "kommuner": {\n${lines.join(',\n')}\n  }\n}\n`
}

/** Kommun code → rate for `year`, or null when the source has nothing for it yet. */
async function readYear(year, get) {
  const rates = {}
  let count = 0
  for (let offset = 0; offset === 0 || offset < count; offset += PAGE) {
    let page
    try {
      page = JSON.parse(await get(taxPageUrl(year, offset)))
    } catch (err) {
      if (err instanceof SyntaxError) refuse(`Municipal tax ${year}: the answer is not JSON.`)
      throw err
    }
    if (!Number.isInteger(page?.resultCount) || !Array.isArray(page.results)) refuse(`Municipal tax ${year}: the answer has another form than expected.`)
    count = page.resultCount
    if (page.results.length !== Math.min(PAGE, Math.max(0, count - offset))) refuse(`Municipal tax ${year}: rows are missing.`)
    for (const row of page.results) {
      // "01 14", or with the parish after it in older years.
      const code = /^(\d{2}) (\d{2})(?!\d)/.exec(row['församlings-kod'])?.slice(1).join('')
      const parts = [row['kommunal-skatt'], row['landstings-skatt']]
      if (!code || row['år'] !== String(year) || !parts.every((part) => /^\d{1,2}(\.\d{1,3})?$/.test(part))) refuse(`Municipal tax ${year}: a row can't be read.`)
      const rate = Math.round((Number(parts[0]) + Number(parts[1])) * 100) / 100
      if (rates[code] !== undefined && rates[code] !== rate) refuse(`Municipal tax ${year}: kommun ${code} has two different rates.`)
      rates[code] = rate
    }
  }
  return count ? rates : null
}

/** Reads this year and the next, and returns the new content. Throws on the first thing that is wrong. */
export async function updateTax({ existing, today, get, log = () => {} }) {
  const thisYear = Number(today.slice(0, 4))
  const kommuner = Object.fromEntries(Object.entries(existing.kommuner).map(([code, one]) => [code, { name: one.name, tax: { ...one.tax } }]))
  const codes = Object.keys(kommuner)
  const changes = []
  for (const year of [thisYear, thisYear + 1]) {
    const rates = await readYear(year, get)
    if (!rates) {
      if (year === thisYear || today >= `${thisYear}-${NEXT_YEAR_DUE}`) refuse(`Municipal tax ${year}: Skatteverket has no rates. They should be there${year === thisYear ? '' : ` from ${thisYear}-${NEXT_YEAR_DUE}`}.`)
      log(`Municipal tax ${year}: not there yet. Left out for now.`)
      continue
    }
    // A new, merged or renumbered kommun: a person has to decide what a saved one becomes.
    const missing = codes.filter((code) => rates[code] === undefined), unknown = Object.keys(rates).filter((code) => !kommuner[code])
    if (missing.length || unknown.length) refuse(`Municipal tax ${year}: other kommuner than in the file. Missing: ${missing.join(', ') || 'none'}. New: ${unknown.join(', ') || 'none'}.`)
    let added = 0
    for (const code of codes) {
      const { name, tax } = kommuner[code], rate = rates[code], before = tax[year], previous = tax[year - 1]
      if (!(rate >= MIN_PCT && rate <= MAX_PCT)) refuse(`Municipal tax ${year}: ${name} has ${rate} %. Expected ${MIN_PCT}–${MAX_PCT} %.`)
      if (previous !== undefined && Math.abs(rate - previous) > MAX_CHANGE) refuse(`Municipal tax ${year}: ${name} goes from ${previous} to ${rate} %. At most ${MAX_CHANGE} points are expected.`)
      if (before === rate) continue
      tax[year] = rate
      if (before === undefined) added++
      else changes.push(`${name} ${year}: ${before} % → ${rate} %`)
    }
    if (added) changes.push(`${year}: rates added for ${added} kommuner`)
    log(`Municipal tax ${year}: ${codes.length} kommuner read and checked.`)
  }
  return { data: { ...existing, kommuner }, changes }
}

/** Updates the file, and adds to the pull request text, only when a rate changed. */
export async function run({ taxPath = TAX_PATH, prTextPath, today, get, log = console.log }) {
  const raw = await readFile(taxPath, 'utf8')
  const existing = JSON.parse(raw)
  if (formatTax(existing) !== raw) refuse('municipal-tax.json is not in the format this script writes, so an update would change more than the rates.')
  const { data, changes } = await updateTax({ existing, today, get, log })
  if (!changes.length) {
    log('No change: the file already has these rates. Nothing written.')
    return changes
  }
  if (prTextPath) {
    await appendFile(prTextPath, `\n## Municipal tax\n\n${changes.map((change) => `- ${change}`).join('\n')}\n\nSource: [Skatteverket, open data](${DATASET}). Every kommun is there, with one rate each between ${MIN_PCT} and ${MAX_PCT} %, and at most ${MAX_CHANGE} points from the year before.\n\nStart the required checks: press **Update branch**, or close this pull request and open it again.\n`, 'utf8')
  }
  await writeFile(taxPath, formatTax(data), 'utf8')
  for (const change of changes) log(`Changed: ${change}`)
  return changes
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format()
  run({ today, get: createGet(), prTextPath: process.env.PR_TEXT_PATH }).catch((err) => {
    // Network refusals come from createGet, whose words are also our own.
    console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}Municipal tax not updated, nothing written. ${err.message}`)
    process.exitCode = 1
  })
}
