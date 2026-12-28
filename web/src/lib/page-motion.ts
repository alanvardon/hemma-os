// Movement that CSS can't do: something flies from one place to another, bursts,
// or spreads from a press. Only decoration: nothing waits for it, and none of it
// runs for those who ask for less motion.

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
const SPRING = 'cubic-bezier(.3, 1.5, .5, 1)'

export const isCalm = () => typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
const canMove = () => !isCalm() && typeof Element.prototype.animate === 'function'
const middle = (box: Box) => [box.left + box.width / 2, box.top + box.height / 2] as const

export const boxOf = (element: Element | null | undefined): Box | null => {
  const box = element?.getBoundingClientRect()
  return box && box.width > 0 ? box : null
}

function piece(className: string, style: Partial<CSSStyleDeclaration>): HTMLElement {
  const element = document.createElement('span')
  element.className = className
  element.setAttribute('aria-hidden', 'true')
  Object.assign(element.style, style)
  return element
}
/** Inside the page, so that its colours and rules apply, or a dialog that covers it. */
const stage = () => document.querySelector('dialog.is-stage[open]') ?? document.querySelector('.tool-page') ?? document.body

/** An amount, or without `text` a dot, flies in an arc. Resolves when it lands. */
export function fly(from: Box | null, to: Box | null, { text = '', color = 'var(--accent)', delay = 0, lift = 90, ms = 720 } = {}): Promise<void> {
  if (!canMove() || !from || !to) return Promise.resolve()
  const [x0, y0] = middle(from)
  const [x1, y1] = middle(to)
  const path = piece('move-fly', { left: `${x0}px`, top: `${y0}px` })
  const body = piece(text ? 'move-fly-amount' : 'move-fly-dot', { background: color })
  body.textContent = text
  path.append(body)
  stage().append(path)
  const top = Math.min(0, y1 - y0) - lift
  body.animate([
    { transform: 'translate(-50%, -50%) scale(.6)', opacity: 0, easing: 'cubic-bezier(.2, .7, .4, 1)' },
    { transform: `translate(-50%, calc(-50% + ${top * 0.8}px)) scale(1)`, opacity: 1, offset: 0.45, easing: 'cubic-bezier(.6, 0, .8, .4)' },
    { transform: `translate(-50%, calc(-50% + ${y1 - y0}px)) scale(.35)`, opacity: 0.9 },
  ], { duration: ms, delay, fill: 'both' })
  const across = path.animate([{ transform: 'none' }, { transform: `translateX(${x1 - x0}px)` }], { duration: ms, delay, easing: 'cubic-bezier(.45, .05, .55, .95)', fill: 'both' })
  return new Promise((resolve) => { across.onfinish = across.oncancel = () => { path.remove(); resolve() } })
}

const BITS = ['var(--accent)', 'var(--accent-light)', 'var(--cat-2)', 'var(--copper)', 'var(--rule)']
/** Small pieces fly out and fall: something is finished. */
export function burst(from: Box | null, count = 28): void {
  if (!canMove() || !from) return
  const [x, y] = middle(from)
  for (let i = 0; i < count; i++) {
    const angle = i / count * Math.PI * 2 + Math.random() * 0.5
    const far = 70 + Math.random() * 120
    const dx = Math.cos(angle) * far, dy = Math.sin(angle) * far
    const bit = piece('move-bit', { left: `${x}px`, top: `${y}px`, background: BITS[i % BITS.length], borderRadius: i % 3 ? '2px' : '50%' })
    stage().append(bit)
    const out = bit.animate([
      { transform: 'translate(-50%, -50%) scale(0)', opacity: 1, easing: 'cubic-bezier(.1, .8, .3, 1)' },
      { transform: `translate(${dx}px, ${dy}px) rotate(${Math.random() * 260}deg)`, opacity: 1, offset: 0.45, easing: 'cubic-bezier(.5, 0, .9, .6)' },
      { transform: `translate(${dx * 1.15}px, ${dy + 110}px) rotate(${Math.random() * 600}deg)`, opacity: 0 },
    ], { duration: 1100 + Math.random() * 500, fill: 'both' })
    out.onfinish = out.oncancel = () => bit.remove()
  }
}

export function pulse(element: Element | null, scale = 1.04): void {
  if (!element || !canMove()) return
  element.animate([{ transform: 'none' }, { transform: `scale(${scale})`, offset: 0.35 }, { transform: 'none' }], { duration: 420 })
}

/** A press spreads from the finger. Listens on the page, for the buttons with `selector`. */
export function rippleOn(page: HTMLElement, selector: string): () => void {
  const onDown = (event: PointerEvent) => {
    const button = (event.target as Element).closest<HTMLButtonElement>(selector)
    if (!button || button.disabled || !canMove()) return
    const box = button.getBoundingClientRect()
    const ring = piece('move-ripple', { left: `${event.clientX - box.left}px`, top: `${event.clientY - box.top}px` })
    button.append(ring)
    const out = ring.animate([{ transform: 'scale(0)', opacity: 0.28 }, { transform: `scale(${box.width / 9})`, opacity: 0 }], { duration: 620, easing: 'ease-out' })
    out.onfinish = out.oncancel = () => ring.remove()
  }
  page.addEventListener('pointerdown', onDown)
  return () => page.removeEventListener('pointerdown', onDown)
}

/** The card on top of the pile goes off the screen; `ghost` is a copy of it. */
export function throwCard(ghost: HTMLElement, from: string, to: [x: number, y: number, turn: number]): void {
  if (!canMove()) { ghost.remove(); return }
  const out = ghost.animate(
    [{ transform: from || 'none', opacity: 1 }, { transform: `translate(${to[0]}px, ${to[1]}px) rotate(${to[2]}deg)`, opacity: 0 }],
    { duration: 420, easing: 'cubic-bezier(.3, 0, .6, 1)', fill: 'both' })
  out.onfinish = out.oncancel = () => ghost.remove()
}
export function riseCard(card: Element | null): void {
  if (card && canMove()) card.animate([{ transform: 'translateY(14px) scale(.95)' }, { transform: 'none' }], { duration: 480, easing: SPRING })
}
