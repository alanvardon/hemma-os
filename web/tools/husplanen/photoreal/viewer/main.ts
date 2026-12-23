// The app's realistic room, fed from loose files so a new bake shows at once.
import { createRoom, type Preset } from '../../../../src/routes/husplanen/realistic/engine'

const q = new URLSearchParams(location.search)
const get = async (n: string) => (await fetch('/private/' + n)).arrayBuffer()
const json = async (n: string) => JSON.parse(new TextDecoder().decode(await get(n)))
const room = await createRoom(document.body, { names: await json('names.json'), bytes: get, json }, (q.get('light') ?? 'midday') as Preset, q.get('debug') ?? '')
const bar = document.querySelector<HTMLElement>('#light')!, hint = document.querySelector<HTMLElement>('#hint')!
const cam = q.get('cam')
if (cam) { room.still(cam); bar.remove(); hint.remove() }
for (const p of room.presets) {
  const b = document.createElement('button')
  b.textContent = p[0].toUpperCase() + p.slice(1)
  b.onclick = async () => { await room.setLight(p); mark(p) }
  b.dataset.p = p
  bar.append(b)
}
const mark = (p: string) => bar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.p === p)))
mark(q.get('light') ?? 'midday')
hint.textContent = 'Drag to look · W A S D or arrows to walk · or tap the floor'
setTimeout(() => { hint.style.opacity = '0' }, 7000)
const keys = new Set<string>(), on = (...c: string[]) => (c.some((k) => keys.has(k)) ? 1 : 0)
const update = () => Object.assign(room.steps, {
  f: on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown'), s: on('KeyD') - on('KeyA'), turn: on('ArrowLeft') - on('ArrowRight'), fast: !!on('ShiftLeft'),
})
addEventListener('keydown', (e) => { keys.add(e.code); update() })
addEventListener('keyup', (e) => { keys.delete(e.code); update() })
addEventListener('blur', () => { keys.clear(); update() })
let drag = -1
const el = document.querySelector('canvas')!
el.onpointerdown = (e) => { el.setPointerCapture(e.pointerId); drag = 0 }
el.onpointermove = (e) => { if (drag >= 0) { drag += Math.abs(e.movementX) + Math.abs(e.movementY); room.look(e.movementX, e.movementY) } }
el.onpointerup = (e) => { if (drag >= 0 && drag < 6) room.tap(e.clientX, e.clientY); drag = -1 }
addEventListener('resize', room.resize)
Object.assign(window, { room })
document.documentElement.dataset.ready = '1'
