// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lang } from '../lib/i18n/lang'
import { loadPageFor } from '../lib/route-pages'
import { isToolSearchOpen, loadToolSearchDialog, openToolSearch } from '../lib/tool-search'
import { tools } from '../lib/tools'
import { installNativeDialog } from '../test/nativeDialog'
import { LanguageProvider } from './LanguageProvider'
import ToolSearch from './ToolSearch'

vi.mock('../lib/route-pages', async (original) => ({
  ...await original<typeof import('../lib/route-pages')>(), loadPageFor: vi.fn(async () => {}),
}))

let restore: () => void
beforeAll(async () => { await loadToolSearchDialog() }) // as after a moment on the page
beforeEach(() => { restore = installNativeDialog(); vi.mocked(loadPageFor).mockClear() })
afterEach(() => {
  restore()
  localStorage.clear()
  delete document.documentElement.dataset.vtDir
  delete document.documentElement.dataset.vtTool
})

function show(at = '/bolanekoll', lang: Lang = 'sv') {
  const page = (<><button>På sidan</button><input aria-label="Fält" /></>)
  const router = createMemoryRouter(
    [{ element: <><Outlet /><ToolSearch /></>, children: [{ path: '*', element: page }] }],
    { initialEntries: [at] },
  )
  return { router, ...render(<LanguageProvider initial={lang}><RouterProvider router={router} /></LanguageProvider>) }
}
const field = () => screen.getByRole('textbox', { name: /Gå till ett verktyg|Go to a tool/ })
const names = () => within(screen.getByRole('dialog')).queryAllByRole('link').map((a) => a.querySelector('.tool-search-name')!.firstChild!.textContent)
/** Returns whether the browser's own shortcut was kept out. */
const shortcut = (init: KeyboardEventInit = { ctrlKey: true }, target: Element = document.body) =>
  !fireEvent.keyDown(target, { key: 'k', ...init })

describe('opening the tool search', () => {
  it.each([['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }]])('%s+K opens it with every tool, ready to type in', (_name, init) => {
    show()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(shortcut(init)).toBe(true)
    expect(screen.getByRole('dialog', { name: 'Gå till ett verktyg' })).toBeInTheDocument()
    expect(field()).toHaveFocus()
    expect(names()).toHaveLength(tools.length)
    expect(names()[0]).toBe('Bolånekoll')
  })

  it.each([['Shift', { ctrlKey: true, shiftKey: true }], ['Alt', { ctrlKey: true, altKey: true }], ['neither', {}]])(
    'ignores K with %s', (_name, init) => {
      show()
      expect(shortcut(init)).toBe(false)
      expect(isToolSearchOpen()).toBe(false)
    })

  it('does nothing while a modal dialog or a menu is open, or the pointer is locked', () => {
    const { container } = show()
    const dialog = container.appendChild(document.createElement('dialog'))
    dialog.showModal()
    expect(shortcut()).toBe(false)
    dialog.close()

    const menu = container.appendChild(document.createElement('div'))
    menu.setAttribute('role', 'menu')
    menu.dataset.state = 'open'
    expect(shortcut()).toBe(false)
    menu.remove()

    Object.defineProperty(document, 'pointerLockElement', { value: document.body, configurable: true })
    expect(shortcut()).toBe(false)
    Reflect.deleteProperty(document, 'pointerLockElement')
    expect(isToolSearchOpen()).toBe(false)

    dialog.show() // a panel beside the page
    expect(shortcut()).toBe(true)
  })

  it('opens from code, and starts empty every time', async () => {
    show()
    act(openToolSearch)
    await userEvent.type(field(), 'cv')
    expect(names()).toEqual(['CV-redigerare'])
    await userEvent.keyboard('{Escape}')
    act(openToolSearch)
    expect(field()).toHaveValue('')
    expect(names()).toHaveLength(tools.length)
  })

  it('is closed again when it goes away, as when signing out', () => {
    const { unmount } = show()
    act(openToolSearch)
    unmount()
    expect(isToolSearchOpen()).toBe(false)
    expect(shortcut()).toBe(false)
  })
})

describe('closing it', () => {
  it.each([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['the close button', () => userEvent.click(screen.getByRole('button', { name: 'Stäng' }))],
    ['the backdrop', () => userEvent.click(screen.getByRole('dialog'))],
  ])('with %s gives focus back', async (_name, close) => {
    show()
    screen.getByRole('button', { name: 'På sidan' }).focus()
    shortcut()
    await close()
    expect(isToolSearchOpen()).toBe(false)
    expect(screen.getByRole('button', { name: 'På sidan' })).toHaveFocus()
  })
})

describe('finding a tool', () => {
  it.each([
    ['sv', 'loner', ['Löner']],
    ['sv', '  LÅN', ['Bolånekoll', 'Studielån']],
    ['sv', 'salaries', ['Löner']],
    ['en', 'löner', ['Salaries']],
    ['en', 'month', ['Month-end settlement']],
  ] as const)('in %s, "%s" finds %j', async (lang, query, expected) => {
    show('/', lang)
    act(openToolSearch)
    await userEvent.type(field(), query)
    expect(names()).toEqual(expected)
  })

  it('shows the name in the other language only when that is what matched', async () => {
    show()
    act(openToolSearch)
    await userEvent.type(field(), 'salaries')
    expect(screen.getByText('Salaries')).toHaveAttribute('lang', 'en')
    await userEvent.clear(field())
    await userEvent.type(field(), 'loner')
    expect(screen.queryByText('Salaries')).toBeNull()
  })

  it('says so when no tool has that name', async () => {
    show()
    act(openToolSearch)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    await userEvent.type(field(), 'xyz{Enter}')
    expect(names()).toEqual([])
    expect(screen.getByRole('status')).toHaveTextContent('Inget verktyg heter så.')
    expect(isToolSearchOpen()).toBe(true)
  })

  it('marks the open tool in words, also on a page inside it', () => {
    show('/bostadskalkyl/123')
    act(openToolSearch)
    const here = screen.getByRole('link', { name: /Bostadskalkyl/ })
    expect(here).toHaveAttribute('aria-current', 'true')
    expect(here).toHaveTextContent('Öppet nu')
    expect(screen.getAllByText('Öppet nu')).toHaveLength(1)
  })
})

describe('going to a tool', () => {
  it('moves with the arrows, round and round, and opens with Enter', async () => {
    const { router } = show()
    const behind = vi.fn()
    document.addEventListener('keydown', behind)
    act(openToolSearch)
    const links = screen.getAllByRole('link')
    await userEvent.keyboard('{ArrowUp}')
    expect(links.at(-1)).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(field()).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(links[1]).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(router.state.location.pathname).toBe('/manadsavslut'))
    expect(isToolSearchOpen()).toBe(false)
    expect(behind).not.toHaveBeenCalled() // the page's own keys stay out of it
    document.removeEventListener('keydown', behind)
  })

  it('opens the first match with Enter in the field, but nothing before anything is typed', async () => {
    const { router } = show()
    act(openToolSearch)
    await userEvent.keyboard('{Enter}')
    expect(isToolSearchOpen()).toBe(true)
    await userEvent.keyboard('hus{Enter}')
    await waitFor(() => expect(router.state.location.pathname).toBe('/hushallsbudget'))
    expect(loadPageFor).toHaveBeenCalledWith('/hushallsbudget')
    expect(localStorage.getItem('hemma-last-opened./hushallsbudget')).toBeTruthy()
  })

  it.each([['/', 'forward'], ['/bolanekoll', 'switch']])('from %s uses the %s page transition', async (at, dir) => {
    const { router } = show(at)
    act(openToolSearch)
    await userEvent.click(screen.getByRole('link', { name: 'Löner' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/loner'))
    expect(document.documentElement.dataset).toMatchObject({ vtDir: dir, vtTool: '/loner' })
  })

  it('only closes when the tool is already open', async () => {
    const { router } = show('/bolanekoll?view=payments')
    act(openToolSearch)
    await userEvent.click(screen.getByRole('link', { name: /Bolånekoll/ }))
    expect(isToolSearchOpen()).toBe(false)
    expect(router.state.location.search).toBe('?view=payments')
    expect(loadPageFor).not.toHaveBeenCalled()
  })

  it('leaves a click for a new tab to the browser', () => {
    show()
    act(openToolSearch)
    const link = screen.getByRole('link', { name: 'Löner' })
    link.addEventListener('click', (event) => { expect(event.defaultPrevented).toBe(false); event.preventDefault() })
    fireEvent.click(link, { metaKey: true })
    expect(isToolSearchOpen()).toBe(true)
  })
})
