// Tests for scripts/update-municipal-tax.mjs. No network: the answers are made here,
// in the form Skatteverket's open data had 2026-12-28.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
// @ts-expect-error — plain ESM script, no type declarations
import { formatTax, run, TAX_PATH } from '../../../scripts/update-municipal-tax.mjs'

const FILE = { _comment: 'Fictional.', kommuner: {
  '0114': { name: 'Norrby', tax: { 2026: 31.75, 2027: 31.7 } },
  '0180': { name: 'Söderby', tax: { 2026: 30.55, 2027: 30.5 } },
} }
type Rates = Record<string, [number, number]>
const ROWS: Record<number, Rates> = {
  2026: { '01 14': [19.42, 12.33], '01 80': [18.22, 12.33] },
  2027: { '01 14': [19.42, 12.28], '01 80': [18.22, 12.28] },
  2028: { '01 14': [19.5, 12.28], '01 80': [18.22, 12.28] },
}
/** Every kommun has `parishes` rows, so that there is more than one page. */
const get = (years: Record<number, Rates>, { parishes = 300, change = (body: string) => body } = {}) => async (url: string) => {
  const query = new URL(url).searchParams, year = Number(query.get('år')), from = Number(query.get('_offset'))
  const rows = Object.entries(years[year] ?? {}).flatMap(([code, [kommun, region]]) => Array.from({ length: parishes }, () => ({
    'år': String(year), 'församlings-kod': code, 'kommunal-skatt': kommun.toFixed(2), 'landstings-skatt': String(region), kommun: '<b>EVIL</b>',
  })))
  return change(JSON.stringify({ resultCount: rows.length, results: rows.slice(from, from + 500) }))
}

let dir: string, taxPath: string, prTextPath: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'municipal-tax-'))
  taxPath = join(dir, 'tax.json'); prTextPath = join(dir, 'pr.md')
  writeFileSync(taxPath, formatTax(FILE))
})
afterEach(() => { rmSync(dir, { recursive: true }) })
const update = (today: string, years: Record<number, Rates>, options?: Parameters<typeof get>[1]) =>
  run({ taxPath, prTextPath, today, get: get(years, options), log: () => {} })
const file = () => JSON.parse(readFileSync(taxPath, 'utf8'))

it('writes the format the committed file has', () => {
  const raw = readFileSync(TAX_PATH, 'utf8')
  expect(formatTax(JSON.parse(raw))).toBe(raw)
})

it('writes nothing when nothing is new, also before next year is published', async () => {
  const before = readFileSync(taxPath, 'utf8')
  expect(await update('2027-03-01', ROWS_WITHOUT_2028)).toEqual([])
  expect(readFileSync(taxPath, 'utf8')).toBe(before)
  expect(existsSync(prTextPath)).toBe(false)
})
const ROWS_WITHOUT_2028 = { 2026: ROWS[2026], 2027: ROWS[2027] }

it('adds the next year, and keeps the ones before', async () => {
  writeFileSync(prTextPath, 'The other figures.\n')
  expect(await update('2027-12-16', ROWS)).toEqual(['2028: rates added for 2 kommuner'])
  expect(file().kommuner['0114']).toEqual({ name: 'Norrby', tax: { 2026: 31.75, 2027: 31.7, 2028: 31.78 } })
  const text = readFileSync(prTextPath, 'utf8')
  expect(text).toMatch(/^The other figures\.\n\n## Municipal tax\n/)
  expect(text + readFileSync(taxPath, 'utf8')).not.toContain('EVIL')
})

it('shows a corrected rate with its old and new value', async () => {
  expect(await update('2027-03-01', { ...ROWS_WITHOUT_2028, 2027: { ...ROWS[2027], '01 80': [18.3, 12.28] } })).toEqual(['Söderby 2027: 30.5 % → 30.58 %'])
})

it.each<[string, string, Record<number, Rates>, Parameters<typeof get>[1]?]>([
  ['next year is overdue', '2027-12-22', ROWS_WITHOUT_2028],
  ['this year is gone', '2027-03-01', { 2026: ROWS[2026] }],
  ['a kommun is missing', '2027-12-16', { ...ROWS, 2028: { '01 14': [19.5, 12.28] } }],
  ['there is a new kommun', '2027-12-16', { ...ROWS, 2028: { ...ROWS[2028], '01 99': [19.5, 12.28] } }],
  ['a rate rises more than 2 points', '2027-12-16', { ...ROWS, 2028: { ...ROWS[2028], '01 80': [20.23, 12.28] } }],
  ['a rate is impossible', '2027-12-16', { ...ROWS, 2028: { ...ROWS[2028], '01 80': [4, 12.28] } }],
  ['the answer is not JSON', '2027-12-16', ROWS, { change: () => '<html>' }],
  ['a rate is not a number', '2027-12-16', ROWS, { change: (body: string) => body.replace('19.42', 'x') }],
  ['a parish has another rate than the rest of its kommun', '2027-12-16', ROWS, { change: (body: string) => body.replace('19.42', '19.43') }],
  ['rows are missing', '2027-12-16', ROWS, { change: (body: string) => body.replace('"resultCount":600', '"resultCount":601') }],
])('writes nothing when %s', async (_, today, years, options) => {
  const before = readFileSync(taxPath, 'utf8')
  await expect(update(today, years, options)).rejects.toThrow(/^Municipal tax 20/)
  expect(readFileSync(taxPath, 'utf8')).toBe(before)
  expect(existsSync(prTextPath)).toBe(false)
})
