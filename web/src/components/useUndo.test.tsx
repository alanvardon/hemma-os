// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PersistenceError } from '../lib/persistence-error'
import UndoToast from './UndoToast'
import { useUndo } from './useUndo'

const FAILED = 'Kunde inte ångra. Försök igen.'
const onUndone = vi.fn()
const onLost = vi.fn()
let api: ReturnType<typeof useUndo>

function Harness() {
  const undo = useUndo({ failedMessage: FAILED, onUndone, onLost })
  api = undo
  return (
    <>
      <input aria-label="Belopp" />
      <input aria-label="Kryss" type="checkbox" />
      <textarea aria-label="Not" />
      <select aria-label="Val" />
      <div data-testid="rich" />
      <dialog data-testid="dialog" />
      <div data-testid="radix" role="dialog" data-state="closed" />
      <UndoToast open={undo.open} message={undo.message} onUndo={undo.undo} onHold={undo.hold} />
    </>
  )
}

const toast = () => document.querySelector('.undo-toast')!
const isOpen = () => toast().classList.contains('open')
const button = () => toast().querySelector('button')!
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const press = (target: Element = document.body, init: KeyboardEventInit = { ctrlKey: true }) => {
  let allowed = true
  act(() => { allowed = fireEvent.keyDown(target, { key: 'z', ...init }) })
  return !allowed
}
const offer = (run: () => Promise<unknown> = vi.fn(async () => {}), message = 'Borttagen.') => {
  act(() => api.offer(message, run))
  return run
}
/** An undo that finishes when the test says so. */
function slow() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const run = vi.fn(() => new Promise<void>((yes, no) => { resolve = yes; reject = no }))
  return {
    run,
    finish: () => act(async () => { resolve() }),
    fail: (error: unknown) => act(async () => { reject(error) }),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  render(<Harness />)
})
afterEach(() => { vi.useRealTimers() })

describe('useUndo: the toast', () => {
  it('shows the message for 8 seconds; the action can be undone after that too', async () => {
    const run = offer()
    expect(toast()).toHaveTextContent('Borttagen.')
    await wait(7999)
    expect(isOpen()).toBe(true)
    await wait(1)
    expect(isOpen()).toBe(false)
    expect(api.canUndo).toBe(true)
    await act(() => api.undo())
    expect(run).toHaveBeenCalledTimes(1)
    expect(api.canUndo).toBe(false)
  })

  it('stays while the pointer or the focus is on it, then 8 seconds more', async () => {
    offer()
    fireEvent.pointerEnter(toast())
    await wait(20_000)
    expect(isOpen()).toBe(true)
    act(() => button().focus())
    fireEvent.pointerLeave(toast())
    await wait(20_000)
    expect(isOpen()).toBe(true)
    act(() => button().blur())
    await wait(7999)
    expect(isOpen()).toBe(true)
    await wait(1)
    expect(isOpen()).toBe(false)
  })

  it('does not stay open for a pointer that was on an earlier toast', async () => {
    offer()
    fireEvent.pointerEnter(toast())
    act(() => api.clear())
    offer()
    await wait(8000)
    expect(isOpen()).toBe(false)
  })

  it('dismiss closes the toast and keeps the action; clear drops both', () => {
    offer()
    act(() => api.dismiss())
    expect([isOpen(), api.canUndo]).toEqual([false, true])
    offer()
    act(() => api.clear())
    expect([isOpen(), api.canUndo]).toEqual([false, false])
  })
})

describe('useUndo: running it', () => {
  it('runs once for two quick presses', async () => {
    const { run, finish } = slow()
    offer(run)
    fireEvent.click(button())
    fireEvent.click(button())
    press()
    await finish()
    expect(run).toHaveBeenCalledTimes(1)
    expect(onUndone).toHaveBeenCalledExactlyOnceWith(null)
    expect([isOpen(), api.canUndo]).toEqual([false, false])
  })

  it('undoes only the latest action', async () => {
    const first = offer(undefined, 'Första')
    const second = offer(undefined, 'Andra')
    await act(() => api.undo())
    await act(() => api.undo())
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('counts a queued undo as done, and never runs it again', async () => {
    const error = new PersistenceError('offline', { queued: true })
    const run = offer(vi.fn(async () => { throw error }))
    await act(() => api.undo())
    await act(() => api.undo())
    expect(run).toHaveBeenCalledTimes(1)
    expect(onUndone).toHaveBeenCalledExactlyOnceWith(error)
    expect(api.canUndo).toBe(false)
  })

  it('says that it failed, also after the toast closed, and can be tried again', async () => {
    const run = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new PersistenceError('unknown')).mockResolvedValueOnce()
    offer(run)
    await wait(8000)
    await act(() => api.undo())
    expect(isOpen()).toBe(true)
    expect(toast()).toHaveTextContent(FAILED)
    expect(onUndone).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(button()) })
    expect(run).toHaveBeenCalledTimes(2)
    expect(onUndone).toHaveBeenCalledTimes(1)
    expect(api.canUndo).toBe(false)
  })

  it('leaves an action that was offered while it ran', async () => {
    const first = slow()
    offer(first.run, 'Första')
    act(() => { void api.undo() })
    offer(undefined, 'Andra')
    await first.finish()
    expect([isOpen(), api.canUndo]).toEqual([true, true])
    expect(toast()).toHaveTextContent('Andra')
    await wait(8000)
    expect(isOpen()).toBe(false)
  })

  it('reports a failure that can no longer be tried again', async () => {
    const { run, fail } = slow()
    offer(run)
    act(() => { void api.undo() })
    act(() => api.clear())
    await fail(new Error('no'))
    expect(onLost).toHaveBeenCalledTimes(1)
    expect([isOpen(), api.canUndo]).toEqual([false, false])
  })
})

describe('useUndo: Ctrl/Cmd+Z', () => {
  it.each([['Ctrl', { ctrlKey: true }], ['Cmd', { metaKey: true }]])('%s+Z undoes, after the toast closed too', async (_name, init) => {
    const run = offer()
    await wait(8000)
    expect(press(document.body, init)).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('works from a checkbox, which has no undo of its own', () => {
    const run = offer()
    press(screen.getByLabelText('Kryss'))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it.each(['Belopp', 'Not', 'Val'])('is left to the browser in the field %s', (label) => {
    const run = offer()
    expect(press(screen.getByLabelText(label))).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('is left to the browser in editable text', () => {
    const run = offer()
    const rich = screen.getByTestId('rich')
    Object.defineProperty(rich, 'isContentEditable', { value: true }) // jsdom has no contenteditable
    expect(press(rich)).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing to undo', () => {}],
    ['cleared', () => { offer(); act(() => api.clear()) }],
  ])('does nothing with %s', (_name, prepare) => {
    prepare()
    expect(press()).toBe(false)
  })

  it.each([
    ['Shift', { ctrlKey: true, shiftKey: true }], ['Alt', { ctrlKey: true, altKey: true }],
    ['both Ctrl and Cmd', { ctrlKey: true, metaKey: true }], ['neither', {}],
  ])('ignores Z with %s', (_name, init) => {
    const run = offer()
    expect(press(document.body, init)).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('does nothing while a modal dialog is open, but works beside one that is not modal', () => {
    const run = offer()
    const dialog = screen.getByTestId('dialog') as HTMLDialogElement
    // jsdom has no showModal(), so it never matches :modal.
    const modal = vi.spyOn(dialog, 'matches').mockReturnValue(true)
    dialog.open = true
    expect(press()).toBe(false)
    expect(modal).toHaveBeenCalledWith(':modal')
    dialog.open = false
    screen.getByTestId('radix').dataset.state = 'open'
    expect(press()).toBe(false)
    screen.getByTestId('radix').dataset.state = 'closed'
    expect(run).not.toHaveBeenCalled()

    dialog.open = true
    modal.mockReturnValue(false)
    expect(press()).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
  })
})
