// Tests for scripts/update-municipal-fees.mjs. No network: the answers are made here,
// in the form Skatteverket's open data had 2026-12-31.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
// @ts-expect-error — plain ESM script, no type declarations
import { FEES_PATH, formatFees, parishName, run } from '../../../scripts/update-municipal-fees.mjs'

const LONG = 'Fiktiva Eleonora och Oskars församling' // 38 letters: the source has 36 of them
const FILE = { _comment: 'Fictional.', burial: { 2026: 0.292, 2027: 0.293 }, kommuner: {
  '0114': { burial: { 2026: 0.292, 2027: 0.293 }, church: { 2026: 0.9, 2027: 0.95 } },
  '0115': { burial: { 2026: 0.292, 2027: 0.293 }, church: { 2026: 1, 2027: 1 } },
  '0180': { burial: { 2026: 0.07, 2027: 0.08 }, church: { 2026: 0.8, 2027: { 'Östra församling': 0.8, [LONG]: 0.7 } } },
} }
const NAMES = { kommuner: { '0114': { name: 'Norrby' }, '0115': { name: 'Västby' }, '0180': { name: 'Söderby' } } }
type Row = [code: string, parish: string, burial: string, church: string]
const cut = (name: string) => name.toLocaleUpperCase('sv').slice(0, 36).trim()
const Y2027: Row[] = [
  ['01 14', 'NORRBY FÖRSAMLING', '0.293', '0.95'], ['01 15', 'VÄSTBY FÖRSAMLING', '0.293', '1'],
  ['01 80', cut(LONG), '0.08', '0.7'], ['01 80', 'ÖSTRA FÖRSAMLING', '0.08', '0.8'],
]
const Y2028: Row[] = [
  ['01 14', 'NORRBY FÖRSAMLING', '0.294', '0.95'], ['01 15', 'VÄSTBY FÖRSAMLING', '0.294', '1'],
  ['01 80', cut(LONG), '0.08', '0.75'], ['01 80', 'SANKT GÖRANS-ÅS FÖRSAMLING', '0.08', '0.9'],
]
const swap = (rows: Row[], n: number, row: Partial<Record<0 | 1 | 2 | 3, string>>) => rows.map((one, i) => (i === n ? Object.assign([...one], row) as Row : one))
const get = (years: Record<number, Row[]>, change = (body: string) => body) => async (url: string) => {
  const query = new URL(url).searchParams, year = Number(query.get('år')), from = Number(query.get('_offset'))
  const rows = (years[year] ?? []).map(([code, parish, burial, church]) => ({ 'år': String(year), 'församlings-kod': code, 'församling': parish, 'begravnings-avgift': burial, kyrkoavgift: church, kommun: '<b>EVIL</b>' }))
  return change(JSON.stringify({ resultCount: rows.length, results: rows.slice(from, from + 500) }))
}

let dir: string, feesPath: string, taxPath: string, prTextPath: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'municipal-fees-'))
  feesPath = join(dir, 'fees.json'); taxPath = join(dir, 'tax.json'); prTextPath = join(dir, 'pr.md')
  writeFileSync(feesPath, formatFees(FILE)); writeFileSync(taxPath, JSON.stringify(NAMES))
})
afterEach(() => { rmSync(dir, { recursive: true }) })
const update = (today: string, years: Record<number, Row[]>, options: { change?: (body: string) => string; fullNames?: Record<string, string[]> } = {}) =>
  run({ feesPath, taxPath, prTextPath, today, get: get(years, options.change), fullNames: options.fullNames, log: () => {} })
const file = () => JSON.parse(readFileSync(feesPath, 'utf8'))

it('writes the format the committed file has', () => {
  const raw = readFileSync(FEES_PATH, 'utf8')
  expect(formatFees(JSON.parse(raw))).toBe(raw)
})

it('spells the names as the app does', () => {
  expect(['BROMMA FÖRSAMLING', 'STRÄNGNÄS DOMKYRKOFÖRSAMLING MED ASPÖ', 'GUSTAVSBERG-INGARÖ FÖRSAMLING'].map(parishName)).toEqual(['Bromma församling', 'Strängnäs domkyrkoförsamling med Aspö', 'Gustavsberg-Ingarö församling'])
})

it('writes nothing when nothing is new, in whatever order the parishes come', async () => {
  const before = readFileSync(feesPath, 'utf8')
  expect(await update('2027-03-01', { 2027: Y2027 })).toEqual([])
  expect(readFileSync(feesPath, 'utf8')).toBe(before)
  expect(existsSync(prTextPath)).toBe(false)
})

it('adds the next year with whole names, and tells whose parish is gone', async () => {
  writeFileSync(prTextPath, 'The tax.\n')
  expect(await update('2027-12-16', { 2027: Y2027, 2028: Y2028 })).toEqual([
    'Söderby 2028: no longer in the list, so members there choose again: Östra församling',
    '2028: burial and church fees added for 3 kommuner',
  ])
  expect(file().burial).toEqual({ 2026: 0.292, 2027: 0.293, 2028: 0.294 })
  expect(file().kommuner['0114'].church).toEqual({ 2026: 0.9, 2027: 0.95, 2028: 0.95 })
  expect(file().kommuner['0180']).toEqual({ burial: { 2026: 0.07, 2027: 0.08, 2028: 0.08 }, church: { ...FILE.kommuner['0180'].church, 2028: { [LONG]: 0.75, 'Sankt Görans-Ås församling': 0.9 } } })
  const text = readFileSync(prTextPath, 'utf8')
  expect(text).toMatch(/^The tax\.\n\n## Burial and church fees\n/)
  expect(text + readFileSync(feesPath, 'utf8')).not.toContain('EVIL')
})

it('shows what was corrected', async () => {
  expect(await update('2027-03-01', { 2027: swap(swap(Y2027, 2, { 2: '0.09' }), 3, { 2: '0.09', 3: '0.85' }) })).toEqual(['Söderby 2027: burial fee 0.08 % → 0.09 %', 'Söderby 2027: church fee corrected'])
  expect(file().kommuner['0180'].church[2027]).toEqual({ [LONG]: 0.7, 'Östra församling': 0.85 })
})

it('never guesses a name that is cut off, but takes one that a person wrote', async () => {
  const name = 'Helt Ny och Hittills Okänd Fiktiv församling'
  const years = { 2027: Y2027, 2028: swap(Y2028, 3, { 1: cut(name) }) }
  const before = readFileSync(feesPath, 'utf8')
  await expect(update('2027-12-16', years)).rejects.toThrow('Söderby 2028: the name of a parish is cut off, and its whole name is not known. Write it in FULL_NAMES')
  expect(readFileSync(feesPath, 'utf8')).toBe(before)
  await update('2027-12-16', years, { fullNames: { '0180': [name] } })
  expect(file().kommuner['0180'].church[2028]).toEqual({ [LONG]: 0.75, [name]: 0.9 })
})

it.each<[string, string, Record<number, Row[]>, ((body: string) => string)?]>([
  ['next year is overdue', '2027-12-22', { 2027: Y2027 }],
  ['this year is gone', '2027-03-01', {}],
  ['a kommun is missing', '2027-12-16', { 2027: Y2027, 2028: Y2028.slice(1) }],
  ['there is a new kommun', '2027-12-16', { 2027: Y2027, 2028: [...Y2028, ['01 99', 'NY FÖRSAMLING', '0.294', '1']] }],
  ['a burial fee is impossible', '2027-12-16', { 2027: Y2027, 2028: swap(Y2028, 0, { 2: '2.94' }) }],
  ['a burial fee jumps', '2027-12-16', { 2027: Y2027, 2028: Y2028.map((row) => (row[0] === '01 80' ? Object.assign([...row], { 2: '0.294' }) as Row : row)) }],
  ['a church fee is impossible', '2027-12-16', { 2027: Y2027, 2028: swap(Y2028, 0, { 3: '9.5' }) }],
  ['a church fee jumps', '2027-12-16', { 2027: Y2027, 2028: swap(Y2028, 0, { 3: '1.5' }) }],
  ['a kommun has two burial fees', '2027-12-16', { 2027: Y2027, 2028: swap(Y2028, 3, { 2: '0.09' }) }],
  ['a parish is there twice', '2027-12-16', { 2027: Y2027, 2028: [...Y2028, Y2028[3]] }],
  ['a name holds something else than a name', '2027-12-16', { 2027: Y2027, 2028: swap(Y2028, 3, { 1: '[A](HTTP://X)' }) }],
  ['a fee is not a number', '2027-12-16', { 2027: Y2027, 2028: swap(Y2028, 0, { 3: '-' }) }],
  ['the answer is not JSON', '2027-12-16', { 2027: Y2027 }, () => '<html>'],
  ['rows are missing', '2027-12-16', { 2027: Y2027 }, (body) => body.replace('"resultCount":4', '"resultCount":5')],
])('writes nothing when %s', async (_, today, years, change) => {
  const before = readFileSync(feesPath, 'utf8')
  await expect(update(today, years, { change })).rejects.toThrow(/20\d\d/)
  expect(readFileSync(feesPath, 'utf8')).toBe(before)
  expect(existsSync(prTextPath)).toBe(false)
})
