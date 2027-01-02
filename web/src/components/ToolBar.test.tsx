// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { House, List, Percent, SlidersHorizontal, Undo2 } from 'lucide-react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lang } from '../lib/i18n/lang'
import { closeToolSearch, isToolSearchOpen } from '../lib/tool-search'
import { installWindowWidth } from '../test/nativeDialog'
import { LanguageProvider } from './LanguageProvider'
import ToolBar from './ToolBar'
import type { MenuEntry } from './ActionMenu'

const TABS = [
  { id: 'overview', label: 'Översikt', icon: House, to: '?view=overview' },
  { id: 'payments', label: 'Betalningar', icon: List, to: '?view=payments', note: 'import pågår' },
  { id: 'loan', label: 'Lån & räntor', icon: Percent, to: '?view=loan' },
  { id: 'whatif', label: 'Tänk om', icon: SlidersHorizontal, to: '?view=whatif' },
]
const pay = vi.fn()
const ADD: MenuEntry[] = [{ id: 'pay', label: 'Betalning', hint: 'För hand', onSelect: pay }]
const MORE: MenuEntry[] = [
  { id: 'undo', label: 'Ångra', icon: Undo2, shortcut: '⌘Z', disabled: true, onSelect: () => {} },
  'separator',
  { id: 'lang', label: 'English', lang: 'en', onSelect: () => {} },
]

let view: ReturnType<typeof installWindowWidth>
beforeEach(() => { view = installWindowWidth(1440); pay.mockClear() })
afterEach(() => { view.restore(); closeToolSearch(); delete document.documentElement.dataset.vtDir; delete document.documentElement.dataset.vtTool })

function show(props: Partial<Parameters<typeof ToolBar>[0]> = {}, lang: Lang = 'sv') {
  const router = createMemoryRouter([
    { path: '/', element: <p>Hem</p> },
    { path: '/bolanekoll', element: <ToolBar path="/bolanekoll" title="Bolånekoll" tabs={TABS} current="payments" add={ADD} more={MORE} {...props} /> },
  ], { initialEntries: ['/', '/bolanekoll'] })
  render(<LanguageProvider initial={lang}><RouterProvider router={router} /></LanguageProvider>)
  return router
}

describe('ToolBar', () => {
  it('has the tool as its heading, which opens the tool search', async () => {
    show()
    const heading = screen.getByRole('heading', { level: 1, name: 'Bolånekoll' })
    expect(screen.getByRole('banner')).toHaveClass('page-header')
    await userEvent.click(within(heading).getByRole('button', { name: 'Bolånekoll' }))
    expect(isToolSearchOpen()).toBe(true)
  })

  it.each([
    ['sv', 'Till Hemma', 'Vyer', 'Lägg till', 'Mer', 'Sparat ✓'],
    ['en', 'Back to Hemma', 'Views', 'Add', 'More', 'Saved ✓'],
  ] as const)('names its parts in %s', (lang, back, tabs, add, more, saved) => {
    show({ saveVisible: true }, lang)
    expect(screen.getByRole('link', { name: back })).toHaveAttribute('href', '/')
    expect(screen.getByRole('navigation', { name: tabs })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: add })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: more })).toBeInTheDocument()
    expect(screen.getByText(saved)).toHaveClass('show')
  })

  it('has only the name as its heading without the switcher', () => {
    show({ switcher: false })
    const heading = screen.getByRole('heading', { level: 1, name: 'Bolånekoll' })
    expect(within(heading).queryByRole('button')).not.toBeInTheDocument()
    expect(heading.querySelector('svg')).toBeNull()
  })

  it('goes back with the page transition of PageHeader', async () => {
    const router = show()
    await userEvent.click(screen.getByRole('link', { name: 'Till Hemma' }))
    expect(router.state.location.pathname).toBe('/')
    expect(document.documentElement.dataset).toMatchObject({ vtDir: 'back', vtTool: '/bolanekoll' })
  })

  it('has links for tabs, marks the current one, and Back still leaves the tool', async () => {
    const router = show()
    const nav = within(screen.getByRole('navigation'))
    expect(nav.getAllByRole('link').map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page', null, null])
    expect(nav.getByRole('link', { name: 'Betalningar, import pågår' })).toBeInTheDocument()
    await userEvent.click(nav.getByRole('link', { name: 'Tänk om' }))
    expect(router.state.location.search).toBe('?view=whatif')
    await router.navigate(-1)
    expect(router.state.location.pathname).toBe('/')
  })

  it('has one "+": among the tabs on a phone, else in the top bar', async () => {
    show()
    const nav = within(screen.getByRole('navigation'))
    expect(nav.queryByRole('button')).toBeNull()
    view.resize(820)
    expect(screen.getAllByRole('button', { name: 'Lägg till' })).toEqual([nav.getByRole('button')])
    expect([...screen.getByRole('navigation').children].filter((el) => el.getAttribute('aria-hidden') !== 'true').map((el) => el.tagName)).toEqual(['A', 'A', 'BUTTON', 'A', 'A'])
  })

  const inBar = () => [...screen.getByRole('navigation').children].filter((el) => el.getAttribute('aria-hidden') !== 'true').map((el) => el.getAttribute('aria-label') ?? el.textContent)

  it('moves "More" into the bar on a phone when the tabs are odd in number, so that "+" is in the middle', async () => {
    show({ tabs: TABS.filter((tab) => tab.id !== 'payments') })
    const nav = within(screen.getByRole('navigation'))
    expect(nav.queryByRole('button')).toBeNull()
    view.resize(390)
    expect(inBar()).toEqual(['Översikt', 'Lån & räntor', 'Lägg till', 'Tänk om', 'Mer'])
    expect(screen.getAllByRole('button', { name: 'Mer' })).toHaveLength(1)
    await userEvent.click(nav.getByRole('button', { name: 'Mer' }))
    expect(screen.getByRole('menuitem', { name: 'English' })).toBeInTheDocument()
  })

  it('has an action in that place instead, and "More" stays at the top', async () => {
    const onSelect = vi.fn()
    show({ tabs: TABS.slice(0, 3), action: { label: 'Kolla banken', text: 'Bank', icon: Undo2, onSelect } })
    expect(screen.queryByRole('button', { name: 'Kolla banken' })).toBeNull()
    view.resize(390)
    expect(inBar()[4]).toBe('Kolla banken')
    expect(inBar()).not.toContain('Mer')
    expect(screen.getByRole('button', { name: 'Mer' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Kolla banken' }))
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('leaves the bar as it is without "+": there is nothing to put in the middle', () => {
    view.resize(390)
    show({ tabs: TABS.slice(0, 3), add: [] })
    expect(within(screen.getByRole('navigation')).queryByRole('button')).toBeNull()
  })

  it('has no tabs before there is anything to show, and then keeps "+" in the top bar', () => {
    view.resize(390)
    show({ tabs: [] })
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.getByRole('button', { name: 'Lägg till' })).toBeInTheDocument()
  })

  it('leaves out menus without rows', () => {
    show({ add: [], more: [] })
    expect(screen.queryByRole('button', { name: 'Lägg till' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mer' })).toBeNull()
  })

  it('runs an action once the menu is closed and its button has focus again', async () => {
    show()
    const add = screen.getByRole('button', { name: 'Lägg till' })
    let focused: Element | null = null
    pay.mockImplementation(() => { focused = document.activeElement })
    await userEvent.click(add)
    await userEvent.click(screen.getByRole('menuitem', { name: /^Betalning\s*För hand$/ }))
    await waitFor(() => expect(pay).toHaveBeenCalledTimes(1))
    expect(focused).toBe(add)
    expect(screen.queryByRole('menu')).toBeNull()

    // Closing it without a choice doesn't repeat the last one.
    await userEvent.click(add)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(add).toHaveFocus())
    expect(pay).toHaveBeenCalledTimes(1)
  })

  it('shows the shortcut, the disabled row and the language of a label', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Mer' }))
    expect(screen.getByRole('menuitem', { name: 'Ångra' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('⌘Z')).toBeInTheDocument()
    expect(screen.getByRole('separator')).toBeInTheDocument()
    expect(screen.getByText('English')).toHaveAttribute('lang', 'en')
  })
})
