// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncCoordinator } from '../../lib/sync'
import { render } from './renderEn'
import { isBedroomPack } from './bedroomPack'
import { readPack, removePack, writePack } from './bedroomStorage'
import { useBedroomPack } from './useBedroomPack'
import BedroomModels from './BedroomModels'

vi.mock('./bedroomStorage', () => ({ readPack: vi.fn(), writePack: vi.fn(), removePack: vi.fn() }))
vi.mock('./bedroomPack', () => ({ isBedroomPack: vi.fn() }))
const confirm = vi.hoisted(() => vi.fn())
vi.mock('../../components/useConfirm', () => ({ useConfirm: () => confirm }))

const owner = { userId: 'owner', householdId: 'house' }
const pack = new ArrayBuffer(32)

function Harness() {
  const bedroom = useBedroomPack()
  return (
    <>
      <BedroomModels bedroom={bedroom} />
      {bedroom.pack && <button onClick={bedroom.onRenderError}>Private scene</button>}
    </>
  )
}

async function importFile(size = pack.byteLength) {
  const read = vi.fn().mockResolvedValue(pack)
  await screen.findByRole('button', { name: 'Import pack' })
  fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [{ size, arrayBuffer: read }] } })
  return read
}

beforeEach(() => {
  syncCoordinator.activate(owner)
  vi.mocked(isBedroomPack).mockResolvedValue(true)
  vi.mocked(readPack).mockResolvedValue(undefined)
  confirm.mockResolvedValue(true)
})

afterEach(() => {
  cleanup()
  syncCoordinator.quarantineActive()
  vi.resetAllMocks()
})

describe('Private bedroom models', () => {
  it('only activates a verified pack after the browser confirms a successful save', async () => {
    let commit!: () => void
    vi.mocked(writePack).mockReturnValueOnce(new Promise<void>((resolve) => { commit = resolve }))
    render(<Harness />)
    await importFile()
    await waitFor(() => expect(writePack).toHaveBeenCalledWith('owner', pack))
    expect(isBedroomPack).toHaveBeenCalledWith(pack)
    expect(screen.queryByText('Private scene')).toBeNull()
    commit()
    expect(await screen.findByText('Private scene')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/Saved in this browser/)
  })

  it('rejects oversized files before reading and unrecognised files before saving', async () => {
    render(<Harness />)
    const read = await importFile(32 * 1024 * 1024 + 1)
    expect(await screen.findByRole('alert')).toHaveTextContent(/Hemma/)
    expect(read).not.toHaveBeenCalled()
    vi.mocked(isBedroomPack).mockResolvedValueOnce(false)
    await importFile()
    await waitFor(() => expect(isBedroomPack).toHaveBeenCalledWith(pack))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Hemma/)
    expect(writePack).not.toHaveBeenCalled()
    expect(screen.queryByText('Private scene')).toBeNull()
  })

  it('reports a failed save without applying the pack, then accepts a retry', async () => {
    vi.mocked(writePack).mockRejectedValueOnce(new Error('quota'))
    render(<Harness />)
    await importFile()
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not save/i)
    expect(screen.queryByText('Private scene')).toBeNull()
    await importFile()
    expect(await screen.findByText('Private scene')).toBeInTheDocument()
  })

  it('rechecks restored bytes, confirms removal and keeps models visible when removal fails', async () => {
    vi.mocked(readPack).mockResolvedValueOnce(pack)
    vi.mocked(removePack).mockRejectedValueOnce(new Error('locked'))
    confirm.mockResolvedValueOnce(false)
    render(<Harness />)
    await screen.findByText('Private scene')
    expect(isBedroomPack).toHaveBeenCalledWith(pack)
    const button = screen.getByRole('button', { name: 'Remove pack' })
    fireEvent.click(button)
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce())
    expect(removePack).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not remove/i)
    expect(screen.getByText('Private scene')).toBeInTheDocument()
    fireEvent.click(button)
    await waitFor(() => expect(screen.queryByText('Private scene')).toBeNull())
    expect(removePack).toHaveBeenCalledWith('owner')
  })

  it('reports storage errors and rejects corrupted browser copies before the scene sees them', async () => {
    vi.mocked(readPack).mockRejectedValueOnce(new Error('blocked')).mockResolvedValueOnce(pack)
    vi.mocked(isBedroomPack).mockResolvedValueOnce(false)
    render(<Harness />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i)
    cleanup()
    render(<Harness />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i)
    expect(screen.queryByText('Private scene')).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove pack' })).toBeEnabled()
  })

  it('reports an unsupported renderer and lets the user remove the saved copy', async () => {
    vi.mocked(readPack).mockResolvedValueOnce(pack)
    render(<Harness />)
    fireEvent.click(await screen.findByText('Private scene'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not display/i)
    expect(screen.queryByText('Private scene')).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove pack' })).toBeEnabled()
    expect(removePack).not.toHaveBeenCalled()
  })

  it('does not expose a previous user’s pack after an identity change', async () => {
    vi.mocked(readPack).mockResolvedValueOnce(pack)
    const { rerender } = render(<Harness />)
    await screen.findByText('Private scene')
    syncCoordinator.activate({ ...owner, userId: 'other' })
    rerender(<Harness />)
    expect(screen.queryByText('Private scene')).toBeNull()
    await screen.findByRole('button', { name: 'Import pack' })
    expect(readPack).toHaveBeenLastCalledWith('other')
    syncCoordinator.quarantineActive()
    rerender(<Harness />)
    expect(screen.queryByRole('button', { name: 'Import pack' })).toBeNull()
    expect(readPack).toHaveBeenCalledTimes(2)
  })
})
