// @vitest-environment jsdom
import { StrictMode, useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNativeDialog, installWindowWidth } from '../test/nativeDialog'
import ActionMenu from './ActionMenu'
import DialogShell from './DialogShell'
import { PanelBody, PanelFooter, PanelHeader } from './PanelParts'

let restore: () => void
let view: ReturnType<typeof installWindowWidth>
beforeEach(() => {
  restore = installNativeDialog()
  view = installWindowWidth(1440)
})
afterEach(() => {
  restore()
  view.restore()
})

const isModal = (dialog: HTMLElement) => dialog.matches(':modal')
const panel = () => document.querySelector('dialog')!
const drag = (from: Element, by: number, end: 'pointerUp' | 'pointerCancel' = 'pointerUp') => {
  fireEvent.pointerDown(from, { pointerId: 1, isPrimary: true, button: 0, clientY: 100 })
  fireEvent.pointerMove(from, { pointerId: 1, clientY: 100 + by })
  const during = panel().style.transform
  fireEvent[end](from, { pointerId: 1, clientY: 100 + by })
  return during
}

describe('the default dialog', () => {
  it('renders the same element as before panels existed', () => {
    const { container, rerender } = render(<DialogShell open={false} onClose={() => {}} className="bk-dialog" ariaLabel="Namn"><p>Hej</p></DialogShell>)
    expect(container.innerHTML).toBe('<dialog class="bk-dialog" aria-label="Namn"><p>Hej</p></dialog>')
    rerender(<DialogShell open={false} onClose={() => {}}><p>Hej</p></DialogShell>)
    expect(container.innerHTML).toBe('<dialog><p>Hej</p></dialog>')
  })

  it('is modal at every width, and closes on Escape and on the backdrop', async () => {
    const onClose = vi.fn()
    const { rerender } = render(<DialogShell open onClose={onClose}><button>Knapp</button></DialogShell>)
    expect(isModal(panel())).toBe(true)
    view.resize(390)
    expect(isModal(panel())).toBe(true)
    fireEvent.click(screen.getByRole('button'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(panel())
    expect(onClose).toHaveBeenCalledTimes(1)
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)
    rerender(<DialogShell open onClose={onClose} closeOnBackdrop={false}><button>Knapp</button></DialogShell>)
    fireEvent.click(panel())
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

/** A page with two things to open and a panel, as in a tool. */
function Page({ modal, form = false, unmount = false }: { modal?: boolean; form?: boolean; unmount?: boolean }) {
  const [about, setAbout] = useState<string | null>(null)
  const [last, setLast] = useState('Skuld')
  const show = (what: string) => { setAbout(what); setLast(what) }
  const content = (
    <DialogShell variant="panel" modal={modal} open={about !== null} contentKey={last} onClose={() => setAbout(null)}>
      <PanelHeader title={last} />
      <PanelBody>{form ? <label>Belopp<input /></label> : <p>Så räknas det</p>}</PanelBody>
      <PanelFooter start={<button>Ta bort</button>}><button>Spara</button></PanelFooter>
    </DialogShell>
  )
  return (
    <>
      <button onClick={() => show('Skuld')}>Visa skuld</button>
      <button onClick={() => show('Ränta')}>Visa ränta</button>
      <ActionMenu label="Meny" items={[{ id: 'debt', label: 'Skuld', onSelect: () => show('Skuld') }]}>…</ActionMenu>
      <input aria-label="Filter" />
      {(!unmount || about !== null) && content}
    </>
  )
}
const press = async (name: string) => userEvent.click(screen.getByRole('button', { name }))
const button = (name: string) => screen.getByRole('button', { name })

describe('a modal panel', () => {
  it('is named by its title, with its parts in place', async () => {
    render(<StrictMode><Page /></StrictMode>)
    await press('Visa skuld')
    const dialog = screen.getByRole('dialog', { name: 'Skuld' })
    expect(isModal(dialog)).toBe(true)
    expect(within(dialog).getByRole('heading', { name: 'Skuld', level: 3 })).toHaveFocus()
    expect(within(dialog).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Stäng', 'Ta bort', 'Spara'])
  })

  it('starts in the first field on a computer, but not on a phone, where the keyboard would cover it', async () => {
    render(<Page form />)
    await press('Visa skuld')
    expect(screen.getByLabelText('Belopp')).toHaveFocus()
    await press('Stäng')
    view.resize(390)
    await press('Visa skuld')
    expect(screen.getByRole('heading', { name: 'Skuld' })).toHaveFocus()
  })

  it.each([
    ['the close button', () => press('Stäng')],
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['the backdrop', () => userEvent.click(panel())],
  ])('closes with %s and gives focus back', async (_name, close) => {
    render(<Page />)
    await press('Visa ränta')
    await close()
    expect(panel().open).toBe(false)
    expect(button('Visa ränta')).toHaveFocus()
  })

  it('gives focus back when it is removed instead of closed', async () => {
    render(<Page unmount />)
    await press('Visa ränta')
    await press('Stäng')
    expect(panel()).toBeNull()
    expect(button('Visa ränta')).toHaveFocus()
  })

  it('stays open when a text selection ends outside it, or a file field is cancelled', async () => {
    render(<Page form />)
    await press('Visa skuld')
    fireEvent.pointerDown(screen.getByLabelText('Belopp'))
    fireEvent.click(panel())
    expect(panel().open).toBe(true)
    fireEvent(screen.getByLabelText('Belopp'), new Event('cancel', { bubbles: true }))
    expect(panel().open).toBe(true)
  })

  it('stays open on Escape when its owner goes back a step instead of closing', async () => {
    const onClose = vi.fn()
    render(<DialogShell variant="panel" open onClose={onClose}><button>Knapp</button></DialogShell>)
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(panel().open).toBe(true)
  })

  it('tells its owner when the browser closes it without asking', async () => {
    const onClose = vi.fn()
    render(<DialogShell variant="panel" open onClose={onClose}><button>Knapp</button></DialogShell>)
    panel().close()
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('opened from a menu gives focus back to the menu button', async () => {
    render(<Page />)
    await press('Meny')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Skuld' }))
    await screen.findByRole('dialog', { name: 'Skuld' })
    await userEvent.keyboard('{Escape}')
    expect(button('Meny')).toHaveFocus()
  })
})

describe('a panel beside the page', () => {
  it('leaves the page usable, and other content keeps it open', async () => {
    render(<Page modal={false} />)
    await press('Visa skuld')
    expect(panel().open).toBe(true)
    expect(isModal(panel())).toBe(false)

    const close = vi.spyOn(panel(), 'close')
    await press('Visa ränta')
    expect(close).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Ränta' })).toHaveFocus()

    await userEvent.keyboard('{Escape}')
    expect(panel().open).toBe(false)
    expect(button('Visa ränta')).toHaveFocus() // what was pressed last, not first
  })

  it('leaves focus where it is when the page has it', async () => {
    render(<Page modal={false} />)
    await press('Visa skuld')
    await userEvent.click(screen.getByLabelText('Filter'))
    await userEvent.keyboard('{Escape}')
    expect(panel().open).toBe(false)
    expect(screen.getByLabelText('Filter')).toHaveFocus()
  })

  it('lets Escape close a menu or a modal dialog on top first', async () => {
    const onTop = vi.fn()
    const { rerender } = render(<><Page modal={false} /><DialogShell open={false} onClose={onTop}><button>Ja</button></DialogShell></>)
    await press('Visa skuld')
    await press('Meny')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(panel().open).toBe(true)

    rerender(<><Page modal={false} /><DialogShell open onClose={onTop}><button>Ja</button></DialogShell></>)
    await userEvent.keyboard('{Escape}')
    expect(onTop).toHaveBeenCalledTimes(1)
    expect(panel().open).toBe(true)
    await userEvent.keyboard('{Escape}')
    expect(panel().open).toBe(false)
  })

  // Outside it, the menu would be behind the sheet and could not be pressed.
  it('has the menus of its own content inside it', async () => {
    view.resize(390)
    render(<DialogShell open variant="panel" onClose={() => {}}><ActionMenu label="Mer" items={[{ id: 'x', label: 'Ta bort', onSelect: () => {} }]}>…</ActionMenu></DialogShell>)
    await press('Mer')
    expect(panel()).toContainElement(screen.getByRole('menu'))
  })

  it('becomes a modal sheet when the window gets narrow, and the other way', async () => {
    render(<Page modal={false} form />)
    await press('Visa skuld')
    const field = screen.getByLabelText('Belopp')
    await userEvent.type(field, '12')

    view.resize(820)
    expect(panel().open).toBe(true)
    expect(isModal(panel())).toBe(true)
    expect(field).toHaveFocus()
    expect(field).toHaveValue('12')

    view.resize(821)
    expect(panel().open).toBe(true)
    expect(isModal(panel())).toBe(false)
    expect(field).toHaveFocus()

    view.resize(390)
    await userEvent.keyboard('{Escape}')
    expect(panel().open).toBe(false)
    expect(button('Visa skuld')).toHaveFocus()
  })
})

describe('dragging a sheet', () => {
  const head = () => panel().querySelector('.panel-head')!

  it('follows the finger down, and closes after a long drag', async () => {
    view.resize(390)
    render(<Page />)
    await press('Visa skuld')
    expect(drag(head(), 60)).toBe('translateY(60px)')
    expect(panel().open).toBe(true)
    expect(panel().getAttribute('style') ?? '').toBe('') // nothing left that moves what is fixed inside it
    expect(drag(head(), -40)).toBe('translateY(0px)')
    drag(head(), 200, 'pointerCancel')
    expect(panel().open).toBe(true)
    drag(head(), 120)
    expect(panel().open).toBe(false)
    expect(button('Visa skuld')).toHaveFocus()
  })

  it('leaves the content, the close button and a computer alone', async () => {
    view.resize(390)
    render(<Page />)
    await press('Visa skuld')
    expect(drag(screen.getByText('Så räknas det'), 200)).toBe('')
    expect(drag(button('Stäng'), 200)).toBe('')
    view.resize(1440)
    expect(drag(head(), 200)).toBe('')
    expect(panel().open).toBe(true)
  })
})
