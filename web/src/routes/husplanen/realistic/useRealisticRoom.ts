import { useCallback, useEffect, useState } from 'react'
import { syncCoordinator } from '../../../lib/sync'
import { hasRoom, readRoom, removeRoom, writeRoom } from '../bedroomStorage'
import { MAX_PACK, openPack, type RoomFiles } from './pack'

interface State {
  user?: string
  stored?: boolean
  busy?: 'checking' | 'saving' | 'removing'
  error?: 'invalid' | 'saveFailed' | 'removeFailed' | 'loadFailed'
}

const activeUser = () => syncCoordinator.getActiveIdentity()?.userId

/** The room file kept in this browser. It is large, so it is read only when opened. */
export function useRealisticRoom() {
  const user = activeUser()
  const [state, set] = useState<State>({})
  useEffect(() => {
    let live = true
    if (!user) return
    hasRoom(user).then(
      (stored) => { if (live && user === activeUser()) set({ user, stored }) },
      () => { if (live && user === activeUser()) set({ user }) }, // no storage here: importing will say so
    )
    return () => { live = false }
  }, [user])
  const current: State = state.user === user ? state : { user, busy: 'checking' }

  async function importRoom(file: File) {
    if (!user || current.busy) return
    set({ ...current, busy: 'saving', error: undefined })
    const done = (s: State) => { if (user === activeUser()) set(s) }
    let bytes: ArrayBuffer
    try {
      if (!file.size || file.size > MAX_PACK) throw new Error('size')
      bytes = await file.arrayBuffer()
      if (!openPack(bytes)) throw new Error('format')
    } catch {
      done({ ...current, busy: undefined, error: 'invalid' })
      return
    }
    try {
      await writeRoom(user, bytes)
      done({ user, stored: true })
    } catch {
      done({ ...current, busy: undefined, error: 'saveFailed' })
    }
  }

  async function forget() {
    if (!user || current.busy) return
    set({ ...current, busy: 'removing', error: undefined })
    try {
      await removeRoom(user)
      if (user === activeUser()) set({ user, stored: false })
    } catch {
      if (user === activeUser()) set({ ...current, busy: undefined, error: 'removeFailed' })
    }
  }

  const load = useCallback(async (): Promise<RoomFiles> => {
    const bytes = user ? await readRoom(user) : undefined
    const files = bytes instanceof ArrayBuffer ? openPack(bytes) : null
    if (!files || user !== activeUser()) throw new Error('No room')
    return files
  }, [user])

  return { ...current, importRoom, forget, load }
}

export type RealisticRoomFile = ReturnType<typeof useRealisticRoom>
