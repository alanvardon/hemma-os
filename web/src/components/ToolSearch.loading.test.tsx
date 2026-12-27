// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installNativeDialog } from '../test/nativeDialog'

let restore: () => void
beforeEach(() => { restore = installNativeDialog(); vi.resetModules() })
afterEach(() => {
  restore()
  vi.doUnmock('./ToolSearchDialog')
  Reflect.deleteProperty(navigator, 'connection')
})

/** The app as it is before the search's own file has been downloaded. */
async function show(file: () => Promise<unknown>) {
  const requested = vi.fn(file)
  vi.doMock('./ToolSearchDialog', requested)
  Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } })
  const [{ default: ToolSearch }, { LanguageProvider }, store, { isWaitingForCode }] = await Promise.all([
    import('./ToolSearch'), import('./LanguageProvider'), import('../lib/tool-search'), import('../lib/route-pages'),
  ])
  render(<LanguageProvider initial="sv"><MemoryRouter><ToolSearch /></MemoryRouter></LanguageProvider>)
  return { requested, store, isWaitingForCode }
}

it('fetches the search when it is asked for, says that it is waiting, and then opens', async () => {
  let arrive = (_: unknown) => {}
  const { requested, isWaitingForCode } = await show(() => new Promise((resolve) => { arrive = resolve }))
  expect(requested).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })).toBe(false)
  await waitFor(() => expect(requested).toHaveBeenCalled())
  expect(isWaitingForCode()).toBe(true)
  expect(screen.queryByText('Öppen')).toBeNull()

  await act(async () => arrive({ default: ({ open }: { open: boolean }) => <p>{open ? 'Öppen' : 'Stängd'}</p> }))
  expect(await screen.findByText('Öppen')).toBeInTheDocument()
  await waitFor(() => expect(isWaitingForCode()).toBe(false))
})

it('is not left half open when the download fails', async () => {
  const { store, isWaitingForCode } = await show(() => Promise.reject(new Error('offline')))
  act(store.openToolSearch)
  await waitFor(() => expect(store.isToolSearchOpen()).toBe(false))
  await waitFor(() => expect(isWaitingForCode()).toBe(false))
  expect(screen.queryByRole('dialog')).toBeNull()
})
