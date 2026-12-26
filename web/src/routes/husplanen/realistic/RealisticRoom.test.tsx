// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { examplePlan } from '../../../lib/husplanen/plan'
import { resolvePlan } from '../../../lib/husplanen/resolve'
import { syncCoordinator } from '../../../lib/sync'
import { hasRoom, readRoom, removeRoom, writeRoom } from '../bedroomStorage'
import { render } from '../renderEn'
import { createRoom } from './engine'
import { openPack, type RoomFiles } from './pack'
import RealisticView from './RealisticView'
import RoomFilePanel from './RoomFilePanel'
import { useRealisticRoom } from './useRealisticRoom'

vi.mock('../bedroomStorage', () => ({ hasRoom: vi.fn(), readRoom: vi.fn(), writeRoom: vi.fn(), removeRoom: vi.fn() }))
vi.mock('./pack', () => ({ MAX_PACK: 1000, openPack: vi.fn() }))
vi.mock('./engine', () => ({ createRoom: vi.fn() }))
const confirm = vi.hoisted(() => vi.fn())
vi.mock('../../../components/useConfirm', () => ({ useConfirm: () => confirm }))

const bytes = new ArrayBuffer(32)
function Panel() {
  return <RoomFilePanel room={useRealisticRoom()} />
}
async function choose(size = 32) {
  const button = await screen.findByRole('button', { name: 'Import room' })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [{ size, arrayBuffer: async () => bytes }] } })
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  syncCoordinator.activate({ userId: 'owner', householdId: 'house' })
  vi.mocked(hasRoom).mockResolvedValue(false)
  vi.mocked(openPack).mockReturnValue({} as RoomFiles)
  confirm.mockResolvedValue(true)
})
afterEach(() => {
  cleanup()
  syncCoordinator.quarantineActive()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('Realistic room file', () => {
  it('saves a valid file for this account and can remove it again', async () => {
    render(<Panel />)
    await choose()
    expect(await screen.findByText(/Saved in this browser/)).toBeInTheDocument()
    expect(writeRoom).toHaveBeenCalledWith('owner', bytes)
    fireEvent.click(screen.getByRole('button', { name: 'Remove room' }))
    expect(await screen.findByRole('button', { name: 'Import room' })).toBeEnabled()
    expect(removeRoom).toHaveBeenCalledWith('owner')
  })
  it.each([['damaged', 32], ['oversized', 5000]])('refuses a %s file without storing it', async (_, size) => {
    vi.mocked(openPack).mockReturnValue(null)
    render(<Panel />)
    await choose(size)
    expect(await screen.findByRole('alert')).toHaveTextContent(/not a Hemma room/)
    expect(writeRoom).not.toHaveBeenCalled()
  })
  it('says so when the browser has no space', async () => {
    vi.mocked(writeRoom).mockRejectedValue(new Error('quota'))
    render(<Panel />)
    await choose()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not save/)
    expect(screen.getByRole('button', { name: 'Import room' })).toBeEnabled()
  })
  it('keeps the room when removal fails', async () => {
    vi.mocked(hasRoom).mockResolvedValue(true)
    vi.mocked(removeRoom).mockRejectedValue(new Error('no'))
    render(<Panel />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove room' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not remove/)
    expect(screen.getByRole('button', { name: 'Remove room' })).toBeEnabled()
    expect(readRoom).not.toHaveBeenCalled()
  })
})

describe('Realistic view', () => {
  const plan = examplePlan()
  const baked = resolvePlan(plan)
  const load = (layout: unknown) => async () => ({ names: ['overcast/light.json', 'midday/light.json'], json: async () => layout, bytes: vi.fn() }) as unknown as RoomFiles
  const room = () => {
    const r = { presets: ['overcast', 'midday'], setLight: vi.fn(async () => {}), steps: { f: 0, s: 0, turn: 0 }, look: vi.fn(), tap: vi.fn(), resize: vi.fn(), dispose: vi.fn(), still: vi.fn(), stats: vi.fn() }
    vi.mocked(createRoom).mockResolvedValue(r as never)
    return r
  }
  it('walks with the keys, changes light, and frees the room on exit', async () => {
    const r = room(), exit = vi.fn()
    const view = render(<RealisticView load={load(baked)} plan={plan} back="Back to the tour" onExit={exit} />)
    fireEvent.click(await screen.findByRole('radio', { name: 'Overcast' }))
    expect(r.setLight).toHaveBeenCalledWith('overcast')
    fireEvent.keyDown(document, { code: 'KeyW' })
    expect(r.steps.f).toBe(1)
    fireEvent.keyUp(document, { code: 'KeyW' })
    expect(r.steps.f).toBe(0)
    expect(screen.queryByText(/open plan is different/)).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(exit).toHaveBeenCalled()
    view.unmount()
    expect(r.dispose).toHaveBeenCalled()
  })
  it('says when the open plan differs from the baked layout', async () => {
    room()
    render(<RealisticView load={load({ ...baked, furniture: [] })} plan={plan} back="Back to the tour" onExit={vi.fn()} />)
    expect(await screen.findByText(/open plan is different/)).toBeInTheDocument()
  })
  it('says so when only the hallway below has changed', async () => {
    room()
    const files = (hallway: unknown) => async () => ({ names: ['midday/light.json', 'hallway/room.json'], json: async (n: string) => (n === 'hallway/room.json' ? hallway : baked), bytes: vi.fn() }) as unknown as RoomFiles
    const same = render(<RealisticView load={files(baked)} plan={plan} back="Back to the tour" onExit={vi.fn()} />)
    await screen.findByText(/Walk with/)
    expect(screen.queryByText(/open plan is different/)).toBeNull()
    same.unmount()
    render(<RealisticView load={files({ ...baked, below: { ...baked.below, y0: baked.below.y0 - 0.1 } })} plan={plan} back="Back to the tour" onExit={vi.fn()} />)
    expect(await screen.findByText(/open plan is different/)).toBeInTheDocument()
  })
  it('reports a room it cannot read, and one it cannot draw', async () => {
    const view = render(<RealisticView load={() => Promise.reject(new Error('gone'))} plan={plan} back="Back to the tour" onExit={vi.fn()} />)
    expect(await screen.findByText(/Could not load the room/)).toBeInTheDocument()
    view.unmount()
    vi.mocked(createRoom).mockRejectedValue(new Error('no webgl'))
    render(<RealisticView load={load(baked)} plan={plan} back="Back to the tour" onExit={vi.fn()} />)
    expect(await screen.findByText(/could not show the room/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to the tour' })).toBeEnabled()
  })
})
