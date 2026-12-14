import { useCallback, useEffect, useState } from 'react'
import { syncCoordinator } from '../../lib/sync'
import { isBedroomPack } from './bedroomPack'
import { readPack, removePack, writePack } from './bedroomStorage'

interface State {
  user?: string
  pack?: ArrayBuffer
  stored?: boolean
  busy?: 'restoring' | 'saving' | 'removing'
  error?: 'loadFailed' | 'invalid' | 'saveFailed' | 'removeFailed' | 'renderFailed'
}

const activeUser = () => syncCoordinator.getActiveIdentity()?.userId

export function useBedroomPack() {
  const user = activeUser()
  const [state, set] = useState<State>({})
  useEffect(() => {
    let live = true
    if (!user) {
      set({})
      return
    }
    set({ user, busy: 'restoring' })
    async function restore(owner: string) {
      try {
        const bytes = await readPack(owner)
        if (!live || owner !== activeUser()) return
        if (bytes === undefined) {
          set({ user: owner })
          return
        }
        const valid = bytes instanceof ArrayBuffer && await isBedroomPack(bytes)
        if (!live || owner !== activeUser()) return
        set(valid ? { user: owner, stored: true, pack: bytes } : { user: owner, stored: true, error: 'loadFailed' })
      } catch {
        if (live && owner === activeUser()) set({ user: owner, error: 'loadFailed' })
      }
    }
    void restore(user)
    return () => { live = false }
  }, [user])

  // Never show the previous account's models while a new read is pending.
  const current: State = state.user === user ? state : { user, busy: 'restoring' }
  const onRenderError = useCallback(() => {
    set((s) => s.pack ? { ...s, pack: undefined, error: 'renderFailed' } : s)
  }, [])

  async function importPack(file: File) {
    if (!user || current.busy || user !== activeUser()) return
    set({ ...current, busy: 'saving', error: undefined })
    let checked = false
    try {
      const bytes = file.size > 0 && file.size <= 32 * 1024 * 1024 ? await file.arrayBuffer() : undefined
      if (!bytes || !(await isBedroomPack(bytes))) {
        if (user === activeUser()) set({ ...current, error: 'invalid' })
        return
      }
      if (user !== activeUser()) return
      checked = true
      await writePack(user, bytes)
      if (user === activeUser()) set({ user, stored: true, pack: bytes })
    } catch {
      if (user === activeUser()) set({ ...current, error: checked ? 'saveFailed' : 'invalid' })
    }
  }

  async function forget() {
    if (!user || current.busy || user !== activeUser()) return
    set({ ...current, busy: 'removing', error: undefined })
    try {
      await removePack(user)
      if (user === activeUser()) set({ user })
    } catch {
      if (user === activeUser()) set({ ...current, error: 'removeFailed' })
    }
  }

  return { ...current, importPack, forget, onRenderError }
}

export type BedroomPack = ReturnType<typeof useBedroomPack>
