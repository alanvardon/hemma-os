// @vitest-environment jsdom
// Plan 129: Bolånekoll's payment import must tell the owner what happened to a
// dropped file (rejected, unreadable, or read from which sheet/row), and a
// saved column preset must apply to an .xlsx exactly as it does to the CSV.
// The real reader (lib/tabular.ts) runs; only the store is mocked.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Bolanekoll from './Bolanekoll'
import { ConfirmProvider } from '../components/useConfirm'
import * as Store from '../lib/mortgage-store'
import { autoMapColumns, defaultSettings, headerSignature, parseCsv } from '../lib/mortgage'
import type { Bank, LoanPart, Mortgage, Payment, RatePeriod } from '../lib/mortgage'
import { PersistenceError } from '../lib/persistence-error'
import { readTabular } from '../lib/tabular'

vi.mock('../lib/mortgage-store')
vi.mock('../lib/hushallsbudget-store', () => ({ loadBudget: vi.fn(async () => null) }))
vi.mock('@number-flow/react', () => ({ default: ({ value }: { value: number }) => <span>{value}</span> }))
vi.mock('../lib/riksbank', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/riksbank')>(),
  fetchPolicyRate: vi.fn().mockRejectedValue(new Error('no network in tests')),
}))

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const FIXTURES = resolve(__dirname, '../lib/__fixtures__')

// Same content as statement-clean.xlsx (see tabular.test.ts CLEAN_CSV).
const CLEAN_CSV = [
  'Datum;Beskrivning;Belopp',
  '2026-01-05;ICA Maxi;1234.5',
  '2026-01-12; Pressbyrån ;0',
  '',
  '2026-01-31;Återbetalning SJ;-250',
  '2026-02-01;Hyrbil;1234.565',
].join('\r\n')

// See Manadsavslut.import.test.tsx: copy bytes into this realm's ArrayBuffer.
function fileFromBytes(bytes: Uint8Array, name: string, type: string): File {
  const ab = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(ab).set(bytes)
  const file = new File([ab], name, { type })
  Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(ab) })
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(new TextDecoder().decode(bytes)) })
  return file
}
const fixture = (name: string) => fileFromBytes(readFileSync(resolve(FIXTURES, name)), name, XLSX_MIME)
const csvFile = (name: string) => fileFromBytes(new TextEncoder().encode(CLEAN_CSV), name, 'text/csv')

const bank: Bank = { id: 'b1', created_at: '2026-01-01', label: 'Danske', year_basis: null, year_basis_source: null, billing: null, billing_source: null, catalog_id: null }
const agreement: Mortgage = { id: 'm1', created_at: '2026-01-01', bank_id: 'b1', label: 'Vårt bolån', start_date: '2024-03-01', archived: false, end_date: null }
const part: LoanPart = {
  id: 'p1', created_at: '2026-01-01', label: 'Rörlig del', loan_number: '9021',
  start_balance: 1_000_000, original_balance: 1_000_000, start_date: '2024-03-01', archived: false, mortgage_id: 'm1',
}
const covering: RatePeriod = { id: 'r1', created_at: '2026-01-01', loan_part_id: 'p1', start_date: '2024-03-01', end_date: null, rate: 3.5, rate_type: 'rörlig' }

function seedStore(settings = defaultSettings()) {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  vi.mocked(Store.cachedSnapshot).mockReturnValue({
    version: 6, banks: [bank], mortgages: [agreement], loan_parts: [part], payments: [], valuations: [], rate_periods: [covering], contributions: [], settings,
  })
  vi.mocked(Store.listLoanParts).mockResolvedValue([part])
  vi.mocked(Store.listPayments).mockResolvedValue([])
  vi.mocked(Store.listValuations).mockResolvedValue([])
  vi.mocked(Store.listRatePeriods).mockResolvedValue([covering])
  vi.mocked(Store.listContributions).mockResolvedValue([])
  vi.mocked(Store.getSettings).mockResolvedValue(settings)
  vi.mocked(Store.listBanks).mockResolvedValue([bank])
  vi.mocked(Store.listMortgages).mockResolvedValue([agreement])
  vi.mocked(Store.listCatalogBanks).mockResolvedValue([])
}

function renderBolanekoll() {
  const router = createMemoryRouter([{ path: '/', element: <Bolanekoll /> }], { initialEntries: ['/'] })
  return render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
}

async function drop(container: HTMLElement, files: File[]) {
  await screen.findByRole('heading', { name: /Importera betalningar/ })
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } })
}

const XLS_TOAST = '.xls stöds inte. Öppna filen i Excel och spara om den som .xlsx eller .csv.'

beforeEach(() => {
  vi.clearAllMocks()
  seedStore()
})

describe('Bolånekoll payment import — formats', () => {
  it('advertises .xlsx on the dropzone input', async () => {
    const { container } = renderBolanekoll()
    await screen.findByRole('heading', { name: /Importera betalningar/ })
    expect(container.querySelector('input[type="file"]')!.getAttribute('accept')).toContain('.xlsx')
  })

  it('toasts instead of silently ignoring a file that is neither .csv nor .xlsx', async () => {
    const { container } = renderBolanekoll()
    await drop(container, [fileFromBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46]), 'utdrag.pdf', 'application/pdf')])

    expect(await screen.findByText('Bara .csv och .xlsx kan importeras.')).toBeInTheDocument()
    expect(container.querySelector('.import-config')).not.toBeInTheDocument()
  })

  it('rejects a lone legacy .xls with the specific Swedish toast', async () => {
    const { container } = renderBolanekoll()
    await drop(container, [fileFromBytes(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), 'lan.xls', 'application/vnd.ms-excel')])

    expect(await screen.findByText(XLS_TOAST)).toBeInTheDocument()
    expect(container.querySelector('.import-config')).not.toBeInTheDocument()
    expect(container.querySelector('.dropzone')).toBeInTheDocument()
  })

  it('shows "Kunde inte läsa filen" for a corrupt .xlsx and opens no config panel', async () => {
    const { container } = renderBolanekoll()
    await drop(container, [fileFromBytes(new TextEncoder().encode('inte en zip-fil'), 'trasig.xlsx', XLSX_MIME)])

    expect(await screen.findByText(/^Kunde inte läsa filen/)).toBeInTheDocument()
    expect(container.querySelector('.import-config')).not.toBeInTheDocument()
    expect(container.querySelector('.dropzone')).toBeInTheDocument()
  })

  it('opens the import config for an .xlsx with columns mapped and a sheet-aware file pill', async () => {
    const { container } = renderBolanekoll()
    await drop(container, [fixture('statement-preamble.xlsx')])

    await waitFor(() => expect(container.querySelector('.import-config')).toBeInTheDocument())
    expect(container.querySelector('.file-pill')!.textContent).toBe('statement-preamble.xlsx · 4 rader · Kontoutdrag · rubrik på rad 4')
    expect(screen.getByLabelText('Datumkolumn')).toHaveDisplayValue('Bokföringsdatum')
    expect(screen.getByLabelText('Typkolumn (Specifikation)')).toHaveDisplayValue('Text')
    expect(screen.getByLabelText('Beloppskolumn (Belopp)')).toHaveDisplayValue('Belopp')
    expect(screen.queryByLabelText('Vilket blad?')).not.toBeInTheDocument()
  })

  it('offers a sheet picker for a two-sheet book and re-reads on Blad2', async () => {
    const { container } = renderBolanekoll()
    await drop(container, [fixture('statement-two-sheets.xlsx')])

    const picker = await screen.findByLabelText('Vilket blad?')
    expect(within(picker).getAllByRole('option').map(o => o.textContent)).toEqual(['Blad1', 'Blad2'])
    expect(container.querySelector('.file-pill')!.textContent).toBe('statement-two-sheets.xlsx · 2 rader · Blad1')

    fireEvent.change(picker, { target: { value: 'Blad2' } })
    await waitFor(() => expect(container.querySelector('.file-pill')!.textContent).toBe('statement-two-sheets.xlsx · 1 rad · Blad2'))
    expect(screen.getByLabelText('Vilket blad?')).toHaveDisplayValue('Blad2')
  })

  it('still reads a CSV as before: delimiter pill, and the queue of further files is kept', async () => {
    const { container } = renderBolanekoll()
    await drop(container, [csvFile('lan.csv'), csvFile('lan2.csv')])

    await waitFor(() => expect(container.querySelector('.import-config')).toBeInTheDocument())
    expect(container.querySelector('.file-pill')!.textContent).toBe('lan.csv · 4 rader · “;”-avgränsad')
    expect(container.querySelector('.queue-info')!.textContent).toBe('+1 fil i kö')
  })
})

describe('Bolånekoll — an import that stops half-way', () => {
  const OFFLINE = 'Ingen anslutning. Ändringen sparades inte i molnet.'
  const queued = () => new PersistenceError('offline', { queued: true })
  const waiting: Payment = {
    id: 'pay1', created_at: '2026-01-31', loan_part_id: 'p1', date: '2026-01-31', kind: 'payment', description: '', amount: 4321,
    balance_after: null, paid_by: 'joint', source: '', is_insats: false, paid_split: null, mortgage_id: null,
  }
  const button = () => screen.getByRole('button', { name: /^Lägg till \d+ rad/ })
  const payments = (container: HTMLElement) => container.textContent!.match(/Betalning(?=ränta saknas)/g) ?? []
  /** From now on this device has the payment, though the cloud doesn't. */
  const keptOnDevice = () => vi.mocked(Store.listPayments).mockResolvedValue([waiting])
  async function openStatement(container: HTMLElement) {
    vi.mocked(Store.saveSettings).mockResolvedValue(defaultSettings())
    await drop(container, [csvFile('lan.csv')])
    await waitFor(() => expect(container.querySelector('.import-config')).toBeInTheDocument())
  }

  it('a backup: shows the rows that wait on this device and the save error', async () => {
    const { container } = renderBolanekoll()
    await screen.findByRole('heading', { name: /Importera betalningar/ })
    expect(payments(container)).toHaveLength(0)
    vi.mocked(Store.importJSON).mockImplementation(async () => { keptOnDevice(); throw queued() })
    const backup = fileFromBytes(new TextEncoder().encode('{}'), 'backup.json', 'application/json')
    fireEvent.change(container.querySelector('dialog input[type="file"]')!, { target: { files: [backup] } })
    expect(await screen.findByText(OFFLINE)).toBeInTheDocument()
    await waitFor(() => expect(payments(container)).toHaveLength(1))
  })

  it('a statement whose payments are queued: shows them, and goes on so they can\'t be added twice', async () => {
    vi.mocked(Store.saveSettings).mockResolvedValue(defaultSettings())
    const { container } = renderBolanekoll()
    await drop(container, [csvFile('lan.csv'), csvFile('lan2.csv')])
    await waitFor(() => expect(container.querySelector('.file-pill')?.textContent).toContain('lan.csv'))
    vi.mocked(Store.addPayments).mockImplementation(async () => { keptOnDevice(); throw queued() })
    fireEvent.click(button())
    expect(await screen.findByText(OFFLINE)).toBeInTheDocument()
    await waitFor(() => expect(container.querySelector('.file-pill')?.textContent).toContain('lan2.csv'))
    await waitFor(() => expect(payments(container)).toHaveLength(1))
    fireEvent.click(button())
    await waitFor(() => expect(container.querySelector('.import-config')).not.toBeInTheDocument())
    expect(Store.addPayments).toHaveBeenCalledTimes(2)
  })

  it('a statement whose payments are queued closes at once, though the page is slow to read them', async () => {
    const { container } = renderBolanekoll()
    await openStatement(container)
    vi.mocked(Store.addPayments).mockRejectedValue(queued())
    vi.mocked(Store.listBanks).mockReturnValue(new Promise(() => {}))
    fireEvent.click(button())
    await waitFor(() => expect(container.querySelector('.import-config')).not.toBeInTheDocument())
  })

  it.each([
    ['the settings before them failed', () => vi.mocked(Store.saveSettings).mockRejectedValue(queued())],
    ['the device could not queue them', () => vi.mocked(Store.addPayments).mockRejectedValue(new PersistenceError('unknown'))],
  ])('a statement whose payments are not queued stays open: %s', async (_name, fail) => {
    const { container } = renderBolanekoll()
    await openStatement(container)
    fail()
    const reads = vi.mocked(Store.listPayments).mock.calls.length
    fireEvent.click(button())
    await waitFor(() => expect(vi.mocked(Store.listPayments).mock.calls.length).toBeGreaterThan(reads))
    expect(screen.getByText(/^(Ingen anslutning|Kunde inte spara)/)).toBeInTheDocument()
    expect(container.querySelector('.import-config')).toBeInTheDocument()
  })
})

describe('Bolånekoll payment import — saved column presets', () => {
  const opts = {
    parseCsvText: (t: string) => parseCsv(t),
    scoreHeaderRow: (h: string[]) => Object.values(autoMapColumns(h)).filter(v => v != null).length,
  }

  it('keys a preset on the same header signature for the .xlsx and its CSV equivalent', async () => {
    const csv = await readTabular(csvFile('lan.csv'), opts)
    const xlsx = await readTabular(fixture('statement-clean.xlsx'), opts)
    expect(xlsx.headers).toEqual(csv.headers)
    expect(headerSignature(xlsx.headers)).toBe(headerSignature(csv.headers))
  })

  it('applies a preset saved for the CSV headers when the equivalent .xlsx is dropped', async () => {
    // Deliberately differs from autoMapColumns (which picks Beskrivning for the
    // type): the preset maps the type column to Belopp.
    const settings = defaultSettings()
    settings.import_presets = {
      [headerSignature(['Datum', 'Beskrivning', 'Belopp'])]: { date: 'Datum', specification: 'Belopp', amount: 'Belopp', balance: null, loan_number: null },
    }
    seedStore(settings)
    const { container } = renderBolanekoll()
    await drop(container, [fixture('statement-clean.xlsx')])

    await waitFor(() => expect(container.querySelector('.import-config')).toBeInTheDocument())
    expect(screen.getByLabelText('Typkolumn (Specifikation)')).toHaveDisplayValue('Belopp')
  })
})

describe('Bolånekoll payment import — rows that are already imported', () => {
  type Payment = Awaited<ReturnType<typeof Store.listPayments>>[number]
  const statement = (name: string, rows: string[]) =>
    fileFromBytes(new TextEncoder().encode(['Datum;Specifikation;Belopp;Saldo', ...rows].join('\r\n')), name, 'text/csv')
  const JANUARY = ['2026-01-31;Ränta;2900;', '2026-01-31;Amortering;1500;998500']
  const FEBRUARY = ['2026-02-28;Ränta;2700;', '2026-02-28;Amortering;1500;997000']
  const saved = (id: string, date: string, kind: Payment['kind'], amount: number, over: Partial<Payment> = {}): Payment => ({
    id, created_at: '2026-02-01', loan_part_id: 'p1', date, kind, description: '', amount, balance_after: null,
    paid_by: 'joint', source: 'csv: januari.csv', is_insats: false, ...over,
  })
  const january = [saved('i1', '2026-01-31', 'interest', 2900), saved('a1', '2026-01-31', 'amortization', 1500, { balance_after: 998500 })]

  function seedPayments(payments: Payment[]) {
    vi.mocked(Store.listPayments).mockResolvedValue(payments)
    vi.mocked(Store.cachedSnapshot).mockReturnValue({ ...vi.mocked(Store.cachedSnapshot)(), payments })
  }
  /** One text per row of the file: its kind, whether it is flagged, and what happens to it. */
  const rows = (container: HTMLElement) => [...container.querySelectorAll('.import-config tbody tr')].map((tr) => {
    const flagged = within(tr as HTMLElement).queryByText('möjlig dubblett') ? 'dubblett' : 'ny'
    return `${tr.querySelector('.col-date')!.textContent} ${flagged} ${tr.querySelector('[aria-pressed="true"], [aria-checked="true"], .is-active')!.textContent}`
  })
  const opened = (container: HTMLElement, file: string) =>
    waitFor(() => expect(container.querySelector('.file-pill')?.textContent).toContain(file))

  it('leaves them out, and adds only the new ones', async () => {
    seedPayments(january)
    vi.mocked(Store.addPayments).mockResolvedValue([])
    vi.mocked(Store.saveSettings).mockResolvedValue(defaultSettings())
    const { container } = renderBolanekoll()
    await drop(container, [statement('q1.csv', [...JANUARY, ...FEBRUARY])])
    await opened(container, 'q1.csv')

    expect(rows(container)).toEqual([
      '2026-01-31 dubblett Hoppa över', '2026-01-31 dubblett Hoppa över', '2026-02-28 ny Inkludera', '2026-02-28 ny Inkludera',
    ])
    expect(screen.getByText(/2 möjliga dubbletter/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Lägg till 2/ }))
    await waitFor(() => expect(Store.addPayments).toHaveBeenCalledTimes(1))
    expect(vi.mocked(Store.addPayments).mock.calls[0][0].map((row) => [row.date, row.kind, row.amount])).toEqual([
      ['2026-02-28', 'interest', 2700], ['2026-02-28', 'amortization', 1500],
    ])
  })

  it('has nothing to add from the same file, but lets the user include a row anyway', async () => {
    seedPayments(january)
    const { container } = renderBolanekoll()
    await drop(container, [statement('januari.csv', JANUARY)])
    await opened(container, 'januari.csv')

    expect(container.querySelector<HTMLButtonElement>('.import-actions .btn-primary')).toBeDisabled()
    fireEvent.click(within(container.querySelector<HTMLElement>('.import-config tbody tr')!).getByText('Inkludera'))
    expect(screen.getByRole('button', { name: /^Lägg till 1/ })).toBeEnabled()
  })

  it('takes one saved row for one row of the file', async () => {
    seedPayments([january[1]])
    const { container } = renderBolanekoll()
    await drop(container, [statement('tva.csv', [JANUARY[1], JANUARY[1]])])
    await opened(container, 'tva.csv')

    expect(rows(container)).toEqual(['2026-01-31 dubblett Hoppa över', '2026-01-31 ny Inkludera'])
  })

  it.each([
    ['another date', { date: '2026-01-30' }], ['another amount', { amount: 1500.01 }],
    ['another loan part', { loan_part_id: 'p2' }], ['another kind', { kind: 'fee' as const }],
  ])('keeps a row that differs: %s', async (_name, over) => {
    seedPayments([{ ...january[1], ...over }])
    const { container } = renderBolanekoll()
    await drop(container, [statement('en.csv', [JANUARY[1]])])
    await opened(container, 'en.csv')

    expect(rows(container)).toEqual(['2026-01-31 ny Inkludera'])
  })

  it('still replaces an approved forecast with the same date and amount', async () => {
    seedPayments([saved('f1', '2026-01-31', 'interest', 2900, { source: 'predicted' })])
    const { container } = renderBolanekoll()
    await drop(container, [statement('en.csv', [JANUARY[0]])])
    await opened(container, 'en.csv')

    expect(rows(container)).toEqual(['2026-01-31 ny Inkludera'])
    expect(screen.getByText('ersätter godkänd prognosrad')).toBeInTheDocument()
  })

  it('compares the next file in the queue with what the first one added', async () => {
    seedPayments([])
    vi.mocked(Store.saveSettings).mockResolvedValue(defaultSettings())
    vi.mocked(Store.addPayments).mockImplementation(async () => { seedPayments(january); return january })
    const { container } = renderBolanekoll()
    await drop(container, [statement('januari.csv', JANUARY), statement('q1.csv', [...JANUARY, ...FEBRUARY])])
    await opened(container, 'januari.csv')
    fireEvent.click(screen.getByRole('button', { name: /^Lägg till 2/ }))
    await opened(container, 'q1.csv')

    expect(rows(container).map((row) => row.split(' ')[1])).toEqual(['dubblett', 'dubblett', 'ny', 'ny'])
  })
})
