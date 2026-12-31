// Read the burial fee of every kommun and the church fee of every parish from
// Skatteverket's open data, check them, and update web/src/lib/municipal-fees.json.
//
// Run by .github/workflows/yearly-figures.yml every Monday, after
// update-municipal-tax.mjs and from the same rows. Nothing is written unless everything
// is right. The names of parishes are the only text taken from the source, and only when
// they hold nothing but letters and the signs a name can have.

import { realpathSync } from 'node:fs'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { taxPageUrl } from './update-municipal-tax.mjs'
import { createGet } from './update-yearly-figures.mjs'

const LIB = resolve(dirname(fileURLToPath(import.meta.url)), '../web/src/lib')
export const FEES_PATH = resolve(LIB, 'municipal-fees.json')
const TAX_PATH = resolve(LIB, 'municipal-tax.json')
const PAGE = 500
const BURIAL = { min: 0.05, max: 0.4, change: 0.1 }
const CHURCH = { min: 0.5, max: 2.5, change: 0.5 }
// From this day (MM-DD) a next year that is not there is a failure and not a "not yet".
const NEXT_YEAR_DUE = '12-22'

/**
 * The source cuts names at 36 letters. The rest is taken from an earlier year in the file.
 * For a new parish with a long name there is none: write its whole name here, under the
 * code of its kommun. Example: { '0180': ['Hedvig Eleonora och Oscars församling'] }
 */
const FULL_NAMES = {}
const CUT_AT = 36

/** Every reason to stop. The message is shown to a person, so it holds only our own words. */
class Refused extends Error {}
const refuse = (message) => { throw new Refused(message) }

const json = (value) => (typeof value === 'object' ? `{${Object.entries(value).map(([key, one]) => `${JSON.stringify(key)}: ${json(one)}`).join(', ')}}` : JSON.stringify(value))
/** One line for each kommun, so that a pull request shows what changed. */
export function formatFees({ _comment, burial, kommuner }) {
  const lines = Object.keys(kommuner).sort().map((code) => `    "${code}": ${json(kommuner[code])}`)
  return `{\n  "_comment": ${JSON.stringify(_comment)},\n  "burial": ${json(burial)},\n  "kommuner": {\n${lines.join(',\n')}\n  }\n}\n`
}

const SMALL = new Set(['FÖRSAMLING', 'FÖRSAMLINGEN', 'LANDSFÖRSAMLING', 'STADSFÖRSAMLING', 'DOMKYRKOFÖRSAMLING', 'STADS-', 'PASTORAT', 'OCH', 'MED', 'I'])
const upper = (name) => name.toLocaleUpperCase('sv')
/** "BROMMA FÖRSAMLING" → "Bromma församling". */
export const parishName = (name) => name.split(' ').map((word, n) => (n && SMALL.has(word)
  ? word.toLocaleLowerCase('sv')
  : word.split('-').map((part) => part.slice(0, 1) + part.slice(1).toLocaleLowerCase('sv')).join('-'))).join(' ')

/** The name as the app has it. A saved parish is found by its name, so a known one never changes its spelling. */
function nameOf(source, known, where) {
  const same = known.find((name) => upper(name) === source)
  if (same) return same
  // A space at the end is not sent, so a cut name can be one letter shorter.
  if (source.length !== CUT_AT && source.length !== CUT_AT - 1) return parishName(source)
  const whole = known.filter((name) => upper(name).startsWith(source))
  if (whole.length !== 1) refuse(`${where}: the name of a parish is cut off, and ${whole.length ? 'more than one known name begins like it' : 'its whole name is not known'}. Write it in FULL_NAMES in scripts/update-municipal-fees.mjs.`)
  return whole[0]
}

/** Kommun code → { burial, parishes: [name in the source, rate][] }, or null when there is nothing for the year yet. */
async function readYear(year, get) {
  const kommuner = {}
  let count = 0
  for (let offset = 0; offset === 0 || offset < count; offset += PAGE) {
    let page
    try {
      page = JSON.parse(await get(taxPageUrl(year, offset)))
    } catch (err) {
      if (err instanceof SyntaxError) refuse(`Municipal fees ${year}: the answer is not JSON.`)
      throw err
    }
    if (!Number.isInteger(page?.resultCount) || !Array.isArray(page.results)) refuse(`Municipal fees ${year}: the answer has another form than expected.`)
    count = page.resultCount
    if (page.results.length !== Math.min(PAGE, Math.max(0, count - offset))) refuse(`Municipal fees ${year}: rows are missing.`)
    for (const row of page.results) {
      const code = /^(\d{2}) (\d{2})(?!\d)/.exec(row['församlings-kod'])?.slice(1).join('')
      const rates = [row['begravnings-avgift'], row.kyrkoavgift]
      const parish = row['församling']
      if (!code || row['år'] !== String(year) || !rates.every((rate) => /^\d(\.\d{1,3})?$/.test(rate)) || typeof parish !== 'string' || !/^[A-ZÅÄÖÉÜ][A-ZÅÄÖÉÜ ,.:-]{1,79}$/.test(parish)) refuse(`Municipal fees ${year}: a row can't be read.`)
      const [burial, church] = rates.map(Number)
      const kommun = kommuner[code] ??= { burial, parishes: [] }
      if (kommun.burial !== burial) refuse(`Municipal fees ${year}: kommun ${code} has two different burial fees.`)
      if (kommun.parishes.some(([name]) => name === parish)) refuse(`Municipal fees ${year}: kommun ${code} has the same parish twice.`)
      kommun.parishes.push([parish, church])
    }
  }
  return count ? kommuner : null
}

function check(value, before, { min, max, change }, what) {
  if (!(value >= min && value <= max)) refuse(`${what} is ${value} %. Expected ${min}–${max} %.`)
  if (before !== undefined && Math.abs(value - before) > change + 1e-9) refuse(`${what} goes from ${before} to ${value} %. At most ${change} points are expected.`)
}
const isList = (church) => typeof church === 'object'
/** What a parish pays, whether the kommun has one rate or a list. */
const rateOf = (church, name) => (isList(church) ? church[name] : church)
const sameFees = (a, b) => (isList(a) && isList(b)
  ? Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((name) => a[name] === b[name])
  : a === b)
const mostCommon = (values) => {
  const counts = new Map()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0][0]
}

/** Reads this year and the next, and returns the new content. Throws on the first thing that is wrong. */
export async function updateFees({ existing, names, today, get, fullNames = FULL_NAMES, log = () => {} }) {
  const thisYear = Number(today.slice(0, 4))
  const data = structuredClone(existing), { kommuner } = data
  const codes = Object.keys(kommuner)
  const changes = []
  for (const year of [thisYear, thisYear + 1]) {
    const read = await readYear(year, get)
    if (!read) {
      if (year === thisYear || today >= `${thisYear}-${NEXT_YEAR_DUE}`) refuse(`Municipal fees ${year}: Skatteverket has no fees. They should be there${year === thisYear ? '' : ` from ${thisYear}-${NEXT_YEAR_DUE}`}.`)
      log(`Municipal fees ${year}: not there yet. Left out for now.`)
      continue
    }
    const missing = codes.filter((code) => !read[code]), unknown = Object.keys(read).filter((code) => !kommuner[code])
    if (missing.length || unknown.length) refuse(`Municipal fees ${year}: other kommuner than in the file. Missing: ${missing.join(', ') || 'none'}. New: ${unknown.join(', ') || 'none'}.`)
    let added = 0
    for (const code of codes) {
      const { burial, church } = kommuner[code], where = `${names[code]} ${year}`
      const was = church[year], previous = church[year - 1]
      check(read[code].burial, burial[year - 1], BURIAL, `${where}: the burial fee`)

      let now
      const rates = read[code].parishes.map(([, rate]) => rate)
      if (new Set(rates).size === 1) {
        // One rate for all: then nobody chooses a parish, and no names are needed.
        now = rates[0]
        check(now, isList(previous) ? undefined : previous, CHURCH, `${where}: the church fee`)
      } else {
        const known = [...new Set([...Object.values(church).filter(isList).flatMap(Object.keys), ...(fullNames[code] ?? [])])]
        now = {}
        for (const [source, rate] of read[code].parishes) {
          const name = nameOf(source, known, where)
          if (now[name] !== undefined) refuse(`${where}: two parishes get the same name.`)
          check(rate, previous === undefined ? undefined : rateOf(previous, name), CHURCH, `${where}: the church fee of ${name}`)
          now[name] = rate
        }
      }

      if (was === undefined) {
        added++
        // Those who saved one of these have to choose again.
        const gone = isList(previous) && isList(now) ? Object.keys(previous).filter((name) => now[name] === undefined) : []
        if (gone.length) changes.push(`${where}: no longer in the list, so members there choose again: ${gone.join('; ')}`)
      } else {
        if (burial[year] !== read[code].burial) changes.push(`${where}: burial fee ${burial[year]} % → ${read[code].burial} %`)
        if (!sameFees(was, now)) changes.push(`${where}: church fee corrected`)
      }
      burial[year] = read[code].burial
      // The order in the file is kept when the fees are the same.
      if (was === undefined || !sameFees(was, now)) church[year] = now
    }
    const everywhere = mostCommon(codes.map((code) => kommuner[code].burial[year]))
    if (data.burial[year] !== everywhere) {
      if (!added) changes.push(`${year}: the usual burial fee ${data.burial[year]} % → ${everywhere} %`)
      data.burial[year] = everywhere
    }
    if (added) changes.push(`${year}: burial and church fees added for ${added} kommuner`)
    log(`Municipal fees ${year}: ${codes.length} kommuner read and checked.`)
  }
  return { data, changes }
}

const START = 'Start the required checks: press **Update branch**, or close this pull request and open it again.'

/** Updates the file, and adds to the pull request text, only when a fee changed. */
export async function run({ feesPath = FEES_PATH, taxPath = TAX_PATH, prTextPath, today, get, fullNames, log = console.log }) {
  const raw = await readFile(feesPath, 'utf8')
  const existing = JSON.parse(raw)
  if (formatFees(existing) !== raw) refuse('municipal-fees.json is not in the format this script writes, so an update would change more than the fees.')
  const names = Object.fromEntries(Object.entries(JSON.parse(await readFile(taxPath, 'utf8')).kommuner).map(([code, one]) => [code, one.name]))
  const { data, changes } = await updateFees({ existing, names, today, get, fullNames, log })
  if (!changes.length) {
    log('No change: the file already has these fees. Nothing written.')
    return changes
  }
  if (prTextPath) {
    const before = await readFile(prTextPath, 'utf8').catch(() => '')
    await appendFile(prTextPath, `\n## Burial and church fees\n\n${changes.map((change) => `- ${change}`).join('\n')}\n\nSource: the same open data as the municipal tax. The burial fee is between ${BURIAL.min} and ${BURIAL.max} %, and the church fee between ${CHURCH.min} and ${CHURCH.max} %, everywhere.\n${before.includes(START) ? '' : `\n${START}\n`}`, 'utf8')
  }
  await writeFile(feesPath, formatFees(data), 'utf8')
  for (const change of changes) log(`Changed: ${change}`)
  return changes
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format()
  run({ today, get: createGet(), prTextPath: process.env.PR_TEXT_PATH }).catch((err) => {
    // Network refusals come from createGet, whose words are also our own.
    console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}Municipal fees not updated, nothing written. ${err.message}`)
    process.exitCode = 1
  })
}
