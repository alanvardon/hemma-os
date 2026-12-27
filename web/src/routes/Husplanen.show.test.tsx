// @vitest-environment jsdom
// Plan 212 — the show, through the route: it plays the plan's own shots with
// the menus gone, whoever takes the view pauses it, and however it ends the
// page is as it was: the camera, the view settings, and above all the plan.
// The 3D scene is mocked down to its SceneHandle, the store to its calls; the
// clock is ours.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { useImperativeHandle, type Ref } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { PersistenceError } from '../lib/persistence-error'
import { deriveGeometry } from '../lib/husplanen/attic'
import { examplePlan } from '../lib/husplanen/plan'
import { tour } from '../lib/husplanen/tour'
import * as store from '../lib/husplanen-store'
import { render } from './husplanen/renderEn'
import type { FlyOptions, PhotoStartOptions, SceneHandle, SceneProps } from './husplanen/scene/Scene'
import Husplanen from './Husplanen'

const HOME = { p: [9, 9, 9], t: [0, 0, 0] }
const h = vi.hoisted(() => ({
  props: null as null | SceneProps,
  mounts: 0,
  pose: null as unknown,
  flights: [] as { cam: unknown; opts?: FlyOptions }[],
  fov: undefined as number | null | undefined,
  photo: null as null | PhotoStartOptions,
  /** The next part to be loaded does not come. */
  broken: false,
  roomStored: false,
  conflict: null as null | ((c: unknown) => void),
}))

vi.mock('./husplanen/scene/Scene', async () => {
  const { useEffect } = await import('react')
  return {
    default: function MockScene(props: SceneProps & { ref?: Ref<SceneHandle> }) {
      h.props = props
      useEffect(() => { h.mounts++ }, [])
      useImperativeHandle(props.ref, () => ({
        getPose: () => h.pose as never,
        flyTo: (cam, opts) => { h.flights.push({ cam, opts }); h.pose = cam },
        setFov: (fov) => { h.fov = fov },
        setAside: () => {},
        itemScreenBox: () => null,
        itemBox: () => null,
        snapshot: () => true,
        getCamera: () => null,
        getCanvas: () => null,
        floorAt: () => null,
        setOrbitEnabled: () => {},
        setFrameHook: () => {},
        startPhoto: (o) => { h.photo = o; o.onPhase('preparing') },
        stopPhoto: () => h.photo?.onPhase('off'),
        savePhoto: () => Promise.resolve(),
      }), [])
      return <canvas data-testid="scene" />
    },
  }
})
vi.mock('./husplanen/WalkMode', () => ({
  default: function MockWalk({ onExit, back }: { onExit: () => void; back: string }) {
    if (h.broken) throw new Error('Failed to fetch dynamically imported module')
    return <button type="button" onClick={onExit}>{back}</button>
  },
}))
vi.mock('./husplanen/realistic/RealisticView', () => ({
  default: function MockRoom({ onExit }: { onExit: () => void }) {
    return <button type="button" onClick={onExit}>Out of the room</button>
  },
}))
vi.mock('./husplanen/realistic/useRealisticRoom', () => ({
  useRealisticRoom: () => ({ stored: h.roomStored, load: () => Promise.reject(new Error('not here')) }),
}))
vi.mock('../lib/husplanen-store', () => ({
  MAX_PLAN_NAME: 80,
  loadPlans: vi.fn(),
  savePlan: vi.fn(),
  deletePlan: vi.fn(),
  pendingConflict: vi.fn(() => null),
  onConflictChange: vi.fn((l: (c: unknown) => void) => {
    h.conflict = l
    return () => {}
  }),
  newPlanRow: vi.fn(),
  duplicatePlanRow: vi.fn(),
  normalizePlanName: vi.fn((s: string) => s.trim() || null),
}))

const plan = examplePlan()
const shots = tour(deriveGeometry(plan.options.attic), plan)
/** From leaving one picture to the next one being up, at most. */
const CUT = 1500
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
/** Let time pass until this holds, a twentieth of a second at a time. */
function until(holds: () => boolean) {
  for (let ms = 0; !holds(); ms += 50) {
    if (ms > 20_000) throw new Error('It never happened')
    wait(50)
  }
}
/** Until something that is being loaded is on the page (findBy would wait on the clock that stands still). */
async function appears(get: () => HTMLElement | null): Promise<HTMLElement> {
  for (let i = 0; i < 100; i++) {
    const el = get()
    if (el) return el
    await act(() => new Promise<void>((done) => { setImmediate(done) }))
  }
  throw new Error('It never appeared')
}

let unmount = () => {}
async function open() {
  const router = createMemoryRouter([{ path: '/husplanen', element: <Husplanen /> }], { initialEntries: ['/husplanen'] })
  ;({ unmount } = render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>))
  await appears(() => screen.queryByTestId('scene'))
}
const dockShow = () => within(screen.getByRole('navigation', { name: 'Menu' })).getByRole('button', { name: 'Show' })
const show = () => screen.queryByRole('region', { name: 'Tour of the plan' })
const button = (name: string | RegExp) => within(show()!).getByRole('button', { name })
const press = (name: string | RegExp) => fireEvent.click(button(name))
const key = (k: string, more = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...more })
const said = () => within(show()!).getAllByRole('status')[0].textContent
const words = () => document.querySelector('.vp-show-words')?.textContent
const last = () => h.flights.at(-1)!
async function start() {
  await open()
  fireEvent.click(dockShow())
  wait(CUT)
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, { props: null, mounts: 0, pose: HOME, flights: [], fov: undefined, photo: null, broken: false, roomStored: false })
  localStorage.clear()
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never // WebGL "available"
  vi.mocked(store.loadPlans).mockResolvedValue({ rows: [{ id: 'row-1', name: 'Husplanen', schema_version: 2, plan, created_at: '2026-11-25T10:00:00.000Z' }], fromCache: false, invalid: [] })
  vi.mocked(store.savePlan).mockResolvedValue(undefined)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Playing', () => {
  it('plays every shot in order with the menus gone, and ends with a choice', async () => {
    await open()
    fireEvent.click(dockShow())
    expect(screen.queryByRole('navigation', { name: 'Menu' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Tools' })).toBeNull()
    expect(document.activeElement).toBe(button('Pause the tour'))
    until(() => said() !== '')
    const heard: (string | null)[] = []
    for (const [i, shot] of shots.entries()) {
      heard.push(said())
      const [there, move] = h.flights.slice(-2)
      expect(there).toEqual({ cam: shot.from, opts: { instant: true } })
      expect(move.cam).toEqual(shot.to)
      expect(move.opts).toEqual({ ms: shot.ms, drift: true })
      expect(h.fov).toBe(shot.fov)
      expect(h.props!.view.sun).toBe(shot.light === 'night' ? 'night' : 'morning')
      expect(button(new RegExp(`^${i + 1} of 6`))).toHaveAttribute('aria-current', 'step')
      until(() => said() !== heard.at(-1))
      if (i < shots.length - 1) {
        expect(said()).toBe('') // nothing is said between two pictures
        until(() => said() !== '')
      }
    }
    expect(heard).toEqual([
      'Husplanen. 23,2 m² under the roof',
      'The bedroom. 11,4 m², 5,7 m² with standing height',
      'The roof windows. 3 windows, 78 × 118 cm',
      'The stairs. Turns right after 4 steps',
      'Evening. Lamps on',
      'From above. The floor is 8,5 × 2,9 m',
    ])
    expect(said()).toBe('The tour is over.')
    expect(document.activeElement).toBe(button('Show again'))
    const n = h.flights.length
    wait(60_000)
    expect(h.flights).toHaveLength(n) // and there it stays

    press('Show again')
    wait(CUT)
    expect(said()).toMatch(/^Husplanen/)
    expect(last().cam).toEqual(shots[0].to)
  })

  it('pauses where the camera is and goes on with what is left', async () => {
    await start()
    const moving = h.flights.length
    wait(2000)
    h.pose = { p: [1, 2, 3], t: [4, 5, 6] }
    fireEvent.keyDown(document.body, { key: ' ' })
    expect(last()).toEqual({ cam: { p: [1, 2, 3], t: [4, 5, 6] }, opts: { instant: true } })
    expect(button('Play the tour')).toBeTruthy()
    wait(60_000)
    expect(h.flights).toHaveLength(moving + 1)
    fireEvent.keyDown(document.body, { key: ' ' })
    expect(last().cam).toEqual(shots[0].to)
    expect(last().opts!.ms).toBeLessThan(shots[0].ms - 1900)
    expect(last().opts!.ms).toBeGreaterThan(shots[0].ms - CUT - 2100)
  })

  it('the arrows and the marks go to another shot', async () => {
    await start()
    key('ArrowRight')
    wait(CUT)
    expect(said()).toMatch(/^The bedroom/)
    key('ArrowLeft')
    wait(CUT)
    expect(said()).toMatch(/^Husplanen/)
    press('4 of 6: The stairs')
    wait(CUT)
    expect(said()).toMatch(/^The stairs/)
    // paused, it goes there and stays
    press('Pause the tour')
    press('Next')
    wait(CUT)
    expect(said()).toMatch(/^Evening/)
    expect(last()).toEqual({ cam: shots[4].from, opts: { instant: true } })
    expect(button('Play the tour')).toBeTruthy()
  })

  it('Space on a button reached with the keyboard presses that button, and nothing else', async () => {
    await start()
    button('Leave').focus()
    expect(fireEvent.keyDown(button('Leave'), { key: ' ' })).toBe(true) // not prevented
    expect(button('Pause the tour')).toBeTruthy()
  })

  it('a hidden tab pauses it', async () => {
    await start()
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    spy.mockRestore()
    expect(button('Play the tour')).toBeTruthy()
  })

  it('with reduced motion there are no flights, and it goes on only when asked to', async () => {
    const real = window.matchMedia
    window.matchMedia = ((q: string) => ({ ...real(q), matches: q.includes('reduced-motion') })) as never
    try {
      await start()
      expect(h.flights).toEqual([{ cam: shots[0].to, opts: { instant: true } }])
      wait(60_000)
      expect(h.flights).toHaveLength(1)
      press('Play the tour')
      wait(shots[0].ms)
      expect(h.flights).toHaveLength(2)
      expect(last()).toEqual({ cam: shots[1].to, opts: { instant: true } })
      expect(said()).toMatch(/^The bedroom/)
    } finally {
      window.matchMedia = real
    }
  })

  it('the bar leaves when nobody reaches for it, and comes back at a sign of somebody', async () => {
    await start()
    const quiet = () => show()!.classList.contains('is-quiet')
    fireEvent.pointerMove(window)
    expect(quiet()).toBe(false)
    wait(3300)
    expect(quiet()).toBe(true)
    fireEvent.pointerMove(window)
    expect(quiet()).toBe(false)
    wait(3300)
    press('Pause the tour')
    expect(quiet()).toBe(false)
    wait(10_000)
    expect(quiet()).toBe(false)
  })
})

describe('The view is the person’s to take', () => {
  it.each([
    ['a press', (v: Element) => fireEvent.pointerDown(v)],
    ['the wheel', (v: Element) => fireEvent.wheel(v)],
  ])('%s on the 3D view pauses it; playing on starts the shot over', async (_, touch) => {
    await start()
    wait(1000)
    h.pose = { p: [1, 2, 3], t: [4, 5, 6] }
    touch(screen.getByTestId('scene'))
    expect(button('Play the tour')).toBeTruthy()
    expect(last()).toEqual({ cam: { p: [1, 2, 3], t: [4, 5, 6] }, opts: { instant: true } })
    wait(60_000)
    press('Play the tour')
    wait(CUT)
    expect(h.flights.at(-2)).toEqual({ cam: shots[0].from, opts: { instant: true } })
    expect(last().cam).toEqual(shots[0].to)
  })

  it('nothing in it can be picked or moved', async () => {
    await start()
    expect(h.props!.view.locked).toBe(true)
    act(() => h.props!.onSelect('b1'))
    act(() => h.props!.onMoveItem('b1', { x: 3, z: 0.5 }))
    expect(h.props!.selectedId).toBeNull()
    expect(h.props!.plan).toEqual(plan)
  })
})

describe('Nothing is left of it', () => {
  const PREFS = { zones: true, dims: true, doorSwings: true, cutaway: false, sun: 'overcast', locked: false }
  /** The view as the person had set it up, with the camera somewhere of their own. */
  async function own() {
    localStorage.setItem('vp-view-v2', JSON.stringify(PREFS))
    await open()
    expect(h.props!.view).toMatchObject(PREFS)
    const before = { view: h.props!.view, saved: localStorage.getItem('vp-view-v2') }
    fireEvent.click(dockShow())
    wait(CUT)
    expect(h.props!.view).toMatchObject({ zones: false, dims: false, doorSwings: false, cutaway: true, locked: true, sun: 'night' })
    return before
  }

  it.each([
    ['Esc', () => key('Escape')],
    ['Leave', () => press('Leave')],
    ['Leave at the end', () => { for (const s of shots) { wait(s.ms); wait(CUT) } fireEvent.click(within(document.querySelector('.vp-show-end') as HTMLElement).getByRole('button', { name: 'Leave' })) }],
    ['Esc behind the black', () => { key('ArrowRight'); wait(100); key('Escape') }],
  ])('%s: the camera, the settings, the plan and the focus are as before', async (_, leave) => {
    const before = await own()
    press(/^Light: Lamps on/) // a change of light in the show is the show's as well
    leave()
    expect(show()).toBeNull()
    expect(h.props!.view).toEqual(before.view)
    expect(localStorage.getItem('vp-view-v2')).toBe(before.saved)
    expect(h.fov).toBeNull()
    expect(last()).toEqual({ cam: HOME, opts: { ms: 900 } })
    expect(document.activeElement).toBe(dockShow())
    const n = h.flights.length
    wait(60_000)
    expect(h.flights).toHaveLength(n) // no shot comes late
    expect(h.props!.plan).toEqual(plan)
    expect(store.savePlan).not.toHaveBeenCalled()
    expect(within(screen.getByRole('group', { name: 'Tools' })).getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  it('leaving the page in the middle of it leaves nothing behind either', async () => {
    const before = await own()
    unmount()
    wait(60_000)
    expect(localStorage.getItem('vp-view-v2')).toBe(before.saved)
    expect(store.savePlan).not.toHaveBeenCalled()
  })

  it('the undo keys do not reach the plan, before or after a walk', async () => {
    await open()
    act(() => h.props!.onMoveItem('b1', { x: 1.5, z: 0 }))
    act(() => h.props!.onDragEnd())
    const moved = h.props!.plan
    expect(moved).not.toEqual(plan)
    fireEvent.click(dockShow())
    wait(CUT)
    key('z', { metaKey: true })
    expect(h.props!.plan).toEqual(moved)
    key('Escape')
    key('z', { metaKey: true })
    expect(h.props!.plan).toEqual(plan)
  })

  it('is over when the plan could not be read again, and does not start by itself with the next one', async () => {
    await start()
    vi.mocked(store.loadPlans).mockRejectedValueOnce(new Error('offline'))
    act(() => h.conflict!({ id: 'op-1', resource: 'attic_plans' }))
    act(() => h.conflict!(null))
    fireEvent.click(await appears(() => screen.queryByRole('button', { name: 'Try again' })))
    await appears(() => screen.queryByTestId('scene'))
    expect(show()).toBeNull()
    expect(dockShow()).toBeInTheDocument()
  })

  it('started from an open problem, it comes back to where the camera was before that', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /^\d+ problems$/ }))
    expect(h.pose).not.toEqual(HOME)
    fireEvent.click(dockShow())
    wait(CUT)
    expect(h.props!.highlights).toBeNull()
    key('Escape')
    expect(last().cam).toEqual(HOME)
  })
})

describe('What is opened from it', () => {
  it('the walk: the show waits, and starts the shot over when it is back', async () => {
    await start()
    key('ArrowRight')
    wait(CUT)
    press('Walk around')
    const back = await appears(() => screen.queryByRole('button', { name: 'Back to the tour' }))
    expect(show()).toBeNull()
    const n = h.flights.length
    wait(60_000)
    key('ArrowRight')
    expect(h.flights).toHaveLength(n)
    fireEvent.click(back)
    expect(document.activeElement).toBe(button('Walk around'))
    wait(CUT)
    expect(said()).toMatch(/^The bedroom/)
    expect(last().cam).toEqual(shots[1].to)
    expect(button('Pause the tour')).toBeTruthy()
  })

  it('a part that cannot be loaded says so, and the show goes on with everything still its own', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    await start()
    h.broken = true
    press('Walk around')
    await appears(() => screen.queryByText('It could not be opened. Check the connection and try again.'))
    expect(show()).toBeTruthy()
    wait(CUT)
    expect(said()).toMatch(/^Husplanen/)
    expect(h.props!.view.locked).toBe(true)
    key('Escape')
    expect(h.props!.view.locked).toBe(false)
    expect(last().cam).toEqual(HOME)
    quiet.mockRestore()
  })

  it('the realistic room is offered to whoever has its file; the 3D view is built anew afterwards', async () => {
    await start()
    expect(within(show()!).queryByRole('button', { name: 'Realistic room' })).toBeNull()
    key('Escape')
    h.roomStored = true
    fireEvent.click(dockShow())
    wait(CUT)
    press('Realistic room')
    fireEvent.click(await appears(() => screen.queryByRole('button', { name: 'Out of the room' })))
    await appears(() => screen.queryByTestId('scene'))
    expect(h.mounts).toBe(2)
    wait(CUT)
    expect(said()).toMatch(/^Husplanen/)
    expect(last().cam).toEqual(shots[0].to)
    key('Escape')
    expect(last().cam).toEqual(HOME)
  })

  it('a photo is of what was on screen, and the show stays paused there afterwards', async () => {
    await start()
    h.pose = { p: [1, 2, 3], t: [4, 5, 6] }
    press('Photo')
    expect(h.photo).toBeTruthy()
    const n = h.flights.length
    expect(last().cam).toEqual({ p: [1, 2, 3], t: [4, 5, 6] })
    const { view } = h.props!
    wait(60_000)
    expect(h.props!.view).toBe(view) // a new view would end the photo
    key('Escape')
    expect(show()).toBeTruthy()
    expect(button('Play the tour')).toBeTruthy()
    wait(60_000)
    expect(h.flights).toHaveLength(n)
  })

  it('a photo asked for behind the black waits for the picture', async () => {
    await start()
    key('ArrowRight')
    press('Photo')
    expect(h.photo).toBeNull()
    wait(CUT)
    expect(h.photo).toBeTruthy()
    expect(last()).toEqual({ cam: shots[1].from, opts: { instant: true } })
  })

  it('a light that was picked stays for the daylight shots; the evening is an evening', async () => {
    await start()
    press(/^Light: Lamps on/)
    expect(h.props!.view.sun).toBe('morning')
    press(/^Light: Morning/)
    expect(h.props!.view.sun).toBe('midday')
    key('ArrowRight')
    wait(CUT)
    expect(h.props!.view.sun).toBe('midday')
    press('5 of 6: Evening')
    wait(CUT)
    expect(h.props!.view.sun).toBe('night')
  })
})

describe('Trouble with saving while showing', () => {
  it('says so in the bar, which then stays, and in full on leaving', async () => {
    vi.mocked(store.savePlan).mockRejectedValue(new PersistenceError('offline'))
    await open()
    act(() => h.props!.onMoveItem('b1', { x: 1.5, z: 0 }))
    act(() => h.props!.onDragEnd())
    fireEvent.click(dockShow())
    wait(CUT)
    expect(within(show()!).queryByText('Not saved')).toBeNull()
    await act(async () => { window.dispatchEvent(new Event('pagehide')) })
    const sign = await appears(() => within(show()!).queryByText('Not saved'))
    expect(sign.closest('[role=status]')).toHaveAttribute('title', 'The latest change is not saved.')
    expect(words()).toMatch(/^Husplanen/) // the show itself goes on
    wait(5000)
    expect(show()!.classList.contains('is-quiet')).toBe(false)
    key('Escape')
    expect(screen.getByText('The latest change is not saved.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})
