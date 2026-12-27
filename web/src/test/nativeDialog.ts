import { act } from '@testing-library/react'

/** The parts of the browser's <dialog> that jsdom lacks and focus depends on:
 *  what opened it gets focus back, show() is not modal, and Escape cancels the
 *  topmost modal one. Call in beforeEach; undo with the function it returns. */
export function installNativeDialog(): () => void {
  const proto = HTMLDialogElement.prototype
  const real = {
    show: proto.show, showModal: proto.showModal, close: proto.close, matches: Element.prototype.matches,
  }
  const before = new WeakMap<HTMLDialogElement, Element | null>()
  const modal: HTMLDialogElement[] = []

  const open = (dialog: HTMLDialogElement) => {
    if (dialog.open) throw new DOMException('already open', 'InvalidStateError')
    before.set(dialog, document.activeElement)
    dialog.open = true
    dialog.querySelector<HTMLElement>('button, input, select, textarea, a[href]')?.focus()
  }
  proto.show = function () { open(this) }
  proto.showModal = function () { open(this); modal.push(this) }
  proto.close = function () {
    if (!this.open) return
    const wasModal = modal.includes(this)
    if (wasModal) modal.splice(modal.indexOf(this), 1)
    const hadFocus = this.contains(document.activeElement)
    this.open = false
    const back = before.get(this)
    if ((wasModal || hadFocus) && back instanceof HTMLElement && back.isConnected) back.focus()
    setTimeout(() => this.dispatchEvent(new Event('close')))
  }
  Element.prototype.matches = function (this: Element, selector: string) {
    return selector === ':modal' ? modal.includes(this as HTMLDialogElement) : real.matches.call(this, selector)
  } as typeof Element.prototype.matches
  // The browser cancels after the page's own listeners, whatever they stop.
  const onKey = (event: KeyboardEvent) => {
    const top = modal.at(-1)
    if (event.key !== 'Escape' || !top) return
    queueMicrotask(() => act(() => {
      if (!event.defaultPrevented && top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close()
    }))
  }
  window.addEventListener('keydown', onKey, true)

  return () => {
    window.removeEventListener('keydown', onKey, true)
    Object.assign(proto, { show: real.show, showModal: real.showModal, close: real.close })
    Element.prototype.matches = real.matches
  }
}

/** A window whose width can change, for `max-width` queries. */
export function installWindowWidth(width: number) {
  const real = window.matchMedia
  let current = width
  const changed = new Set<() => void>()
  window.matchMedia = (query: string) => ({
    ...real(query),
    get matches() { return current <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0) },
    addEventListener: (_type: string, fn: () => void) => { changed.add(fn) },
    removeEventListener: (_type: string, fn: () => void) => { changed.delete(fn) },
  }) as unknown as MediaQueryList
  return {
    resize(to: number) { act(() => { current = to; changed.forEach((fn) => fn()) }) },
    restore() { window.matchMedia = real },
  }
}
