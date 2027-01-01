// @vitest-environment jsdom
// Plan 172 — the public `#/overforing/<token>` page. `fetch` is mocked (the
// page never touches Supabase). The load-bearing rules: opening the page only
// calls `context` (never `confirm`); "confirmed" appears only after the server
// says so; a network/500 failure re-enables the button with an error line.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TransferConfirmPage from './TransferConfirmPage'
import { LanguageProvider } from '../components/LanguageProvider'
import type { Lang } from '../lib/i18n/lang'
import { matchLinkToken, TRANSFER_LINK } from './linkToken'

const TOKEN = 'b'.repeat(43)

function renderPage(lang: Lang = 'sv') {
  return render(<LanguageProvider initial={lang} enabled><TransferConfirmPage token={TOKEN} /></LanguageProvider>)
}

interface MockResponse { status: number; body: unknown }

function mockFetch(responses: (MockResponse | Error)[]): ReturnType<typeof vi.fn> {
  let i = 0
  const fn = vi.fn(async () => {
    const next = responses[Math.min(i, responses.length - 1)]
    i++
    if (next instanceof Error) throw next
    return { status: next.status, json: async () => next.body } as unknown as Response
  })
  vi.stubGlobal('fetch', fn)
  return fn
}
const sentActions = (fn: ReturnType<typeof vi.fn>) =>
  fn.mock.calls.map((call) => JSON.parse((call[1] as { body: string }).body).action)

const AWAITING: MockResponse = {
  status: 200,
  body: { month: '2026-11', payerName: 'Anna', payeeName: 'Bo', amount: 4250, status: 'awaiting' },
}

beforeEach(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:54321')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'anon-test-key')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('TransferConfirmPage', () => {
  it('opening the page only calls context — never confirm — and shows the figure', async () => {
    const fetchMock = mockFetch([AWAITING])
    renderPage()
    expect(await screen.findByText(/Anna, bekräfta att du har fört över 4\s250 kr till Bo för november 2026\./)).toBeInTheDocument()
    expect(sentActions(fetchMock)).toEqual(['context'])
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string>; body: string }]
    expect(url).toBe('http://localhost:54321/functions/v1/salary-transfer-confirm')
    expect(init.headers.apikey).toBe('anon-test-key')
    expect(JSON.parse(init.body)).toEqual({ action: 'context', token: TOKEN })
    expect(screen.getByRole('button', { name: 'Jag har fört över pengarna' })).toBeEnabled()
    expect(screen.queryByText(/överföringen är bekräftad/)).not.toBeInTheDocument()
  })

  it('loading shows no figure and no confirm button', () => {
    mockFetch([AWAITING])
    renderPage()
    expect(screen.queryByRole('button', { name: 'Jag har fört över pengarna' })).not.toBeInTheDocument()
    expect(screen.queryByText(/\d\skr/)).not.toBeInTheDocument()
  })

  it('pressing the button sends confirm and then shows the thank-you with the date', async () => {
    const fetchMock = mockFetch([AWAITING, { status: 200, body: { status: 'confirmed', confirmedAt: '2026-11-27T09:00:00.000Z' } }])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Jag har fört över pengarna' }))
    expect(await screen.findByText(/Tack — överföringen är bekräftad\. Bekräftad 27 november 2026\./)).toBeInTheDocument()
    expect(sentActions(fetchMock)).toEqual(['context', 'confirm'])
    expect(screen.queryByRole('button', { name: 'Jag har fört över pengarna' })).not.toBeInTheDocument()
  })

  it('already_confirmed on a second press reads the same', async () => {
    mockFetch([AWAITING, { status: 200, body: { status: 'already_confirmed', confirmedAt: '2026-11-27T09:00:00.000Z' } }])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Jag har fört över pengarna' }))
    await screen.findByText(/Tack — överföringen är bekräftad\./)
  })

  it('opens already confirmed: shows the thank-you without any button', async () => {
    mockFetch([{ status: 200, body: { month: '2026-11', payerName: 'Anna', payeeName: 'Bo', amount: 4250, status: 'confirmed', confirmedAt: '2026-11-27T09:00:00.000Z' } }])
    renderPage()
    await screen.findByText(/Tack — överföringen är bekräftad\. Bekräftad 27 november 2026\./)
    expect(screen.queryByRole('button', { name: 'Jag har fört över pengarna' })).not.toBeInTheDocument()
  })

  it('a network failure on confirm re-enables the button with an error and never shows confirmed', async () => {
    mockFetch([AWAITING, new Error('offline')])
    renderPage()
    const button = await screen.findByRole('button', { name: 'Jag har fört över pengarna' })
    fireEvent.click(button)
    expect(await screen.findByText('Det gick inte att bekräfta — kontrollera anslutningen och försök igen.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Jag har fört över pengarna' })).toBeEnabled())
    expect(screen.queryByText(/Tack — överföringen är bekräftad/)).not.toBeInTheDocument()
  })

  it('a 500 on confirm behaves the same, and a retry can still succeed', async () => {
    mockFetch([AWAITING, { status: 500, body: { error: 'server_error' } }, { status: 200, body: { status: 'confirmed', confirmedAt: '2026-11-27T09:00:00.000Z' } }])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Jag har fört över pengarna' }))
    await screen.findByText(/Det gick inte att bekräfta/)
    expect(screen.queryByText(/Tack — överföringen är bekräftad/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Jag har fört över pengarna' }))
    await screen.findByText(/Tack — överföringen är bekräftad/)
  })

  it('changed (context or confirm): explains and links to Löner', async () => {
    mockFetch([{ status: 200, body: { month: '2026-11', payerName: 'Anna', payeeName: 'Bo', amount: 4500, status: 'changed' } }])
    renderPage()
    await screen.findByText(/Beloppet för november 2026 har ändrats sedan mejlet skickades\./)
    expect(screen.getByRole('link', { name: 'Öppna Löner' })).toHaveAttribute('href', './#/loner')
    expect(screen.queryByRole('button', { name: 'Jag har fört över pengarna' })).not.toBeInTheDocument()
  })

  it('"Öppna Löner" sets the hash and reloads, because App picks the token page only at mount', async () => {
    mockFetch([{ status: 200, body: { month: '2026-11', payerName: 'Anna', payeeName: 'Bo', amount: 4500, status: 'changed' } }])
    const loc = { hash: '#/overforing/x', reload: vi.fn() }
    vi.stubGlobal('location', loc)
    try {
      renderPage()
      fireEvent.click(await screen.findByRole('link', { name: 'Öppna Löner' }))
      expect(loc.hash).toBe('#/loner')
      expect(loc.reload).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a settlement: to the öre, by its own name, and back to Månadsavslut', async () => {
    const settlement = { kind: 'monthend', label: 'November 2026', currency: 'SEK', payerName: 'Anna', payeeName: 'Bo', amount: 0.5 }
    const fetchMock = mockFetch([{ status: 200, body: { ...settlement, status: 'awaiting' } }, { status: 200, body: { status: 'changed' } }])
    renderPage()
    expect(await screen.findByText(/Anna, bekräfta att du har fört över 0,50\skr till Bo för November 2026\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Jag har fört över pengarna' }))
    expect(await screen.findByText(/Beloppet för November 2026 har ändrats/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Öppna Månadsavslut' })).toHaveAttribute('href', './#/manadsavslut')
    expect(sentActions(fetchMock)).toEqual(['context', 'confirm'])
  })

  it('a settlement without a name, in euro', async () => {
    mockFetch([{ status: 200, body: { kind: 'monthend', label: '', currency: 'EUR', payerName: 'Anna', payeeName: 'Bo', amount: 12, status: 'awaiting' } }])
    renderPage()
    expect(await screen.findByText(/har fört över 12\s€ till Bo\./)).toBeInTheDocument()
  })

  it('confirm answering {status:"changed"} moves to the changed state', async () => {
    mockFetch([AWAITING, { status: 200, body: { status: 'changed' } }])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Jag har fört över pengarna' }))
    await screen.findByText(/har ändrats sedan mejlet skickades/)
  })

  it('invalid link (404) shows the submit page invalid-link copy', async () => {
    mockFetch([{ status: 404, body: { error: 'invalid_link' } }])
    renderPage()
    await screen.findByText(/Länken har gått ut eller gäller inte längre/)
    expect(screen.getByRole('link', { name: /Hemma OS/ })).toHaveAttribute('href', './')
  })

  it('a 404 on confirm (the link died meanwhile) is also the invalid state', async () => {
    mockFetch([AWAITING, { status: 404, body: { error: 'invalid_link' } }])
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Jag har fört över pengarna' }))
    await screen.findByText(/Länken har gått ut eller gäller inte längre/)
  })

  it('a failing context load shows a retry, not a figure', async () => {
    mockFetch([{ status: 500, body: null }, AWAITING])
    renderPage()
    await screen.findByText(/Det gick inte att öppna länken/)
    fireEvent.click(screen.getByRole('button', { name: 'Försök igen' }))
    await screen.findByRole('button', { name: 'Jag har fört över pengarna' })
  })

  it('reads in English', async () => {
    mockFetch([AWAITING, { status: 200, body: { status: 'confirmed', confirmedAt: '2026-11-27T09:00:00.000Z' } }])
    renderPage('en')
    expect(await screen.findByText(/Anna, confirm that you have transferred 4\s250 kr to Bo for November 2026\./)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'I have transferred the money' }))
    await screen.findByText(/Thank you — the transfer is confirmed\. Confirmed 27 November 2026\./)
  })
})

describe('TransferConfirmPage — the token leaves the URL (review S12)', () => {
  // App.tsx resolves the token from the hash (or this tab's sessionStorage)
  // with matchLinkToken and passes it down; this mirrors that wiring.
  function renderFromLocation() {
    const link = matchLinkToken(TRANSFER_LINK, window.location.hash)
    return render(<LanguageProvider initial="sv" enabled><TransferConfirmPage token={link?.token ?? null} /></LanguageProvider>)
  }

  it('rewrites #/overforing/<token> to #/overforing on mount and keeps the token only in sessionStorage', async () => {
    mockFetch([AWAITING])
    window.history.replaceState(null, '', `/?x=1#/overforing/${TOKEN}`)
    renderFromLocation()
    await screen.findByText(/Anna, bekräfta att du har fört över/)
    expect(window.location.href).not.toContain(TOKEN)
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/?x=1#/overforing')
    expect(window.sessionStorage.getItem(TRANSFER_LINK.storageKey)).toBe(TOKEN)
  })

  it('a reload of the token-free hash still loads the context from sessionStorage', async () => {
    mockFetch([AWAITING])
    window.history.replaceState(null, '', `/#/overforing/${TOKEN}`)
    const first = renderFromLocation()
    await screen.findByText(/Anna, bekräfta att du har fört över/)
    first.unmount()

    // "Reload": same tab (sessionStorage kept), URL is now token-free.
    const fetchMock = mockFetch([AWAITING])
    expect(window.location.hash).toBe('#/overforing')
    renderFromLocation()
    await screen.findByText(/Anna, bekräfta att du har fört över/)
    const [, init] = fetchMock.mock.calls[0] as [string, { body: string }]
    expect(JSON.parse(init.body)).toEqual({ action: 'context', token: TOKEN })
    expect(window.location.href).not.toContain(TOKEN)
  })

  it('the token-free hash in a tab without a stored token shows the invalid-link state without calling the server', async () => {
    const fetchMock = mockFetch([AWAITING])
    window.history.replaceState(null, '', '/#/overforing')
    renderFromLocation()
    expect(await screen.findByText(/Länken har gått ut eller gäller inte längre/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
