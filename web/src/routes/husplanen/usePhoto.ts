// Photo mode (plan 143): the path tracer's phase and progress, null when off.
// The tracer itself lives in scene/photo.ts; Esc leaves the mode.

import { useCallback, useEffect, useState, type RefObject } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'
import type { PhotoPhase } from './photoMode'
import type { SceneHandle } from './scene/Scene'

export interface PhotoState { phase: Exclude<PhotoPhase, 'off' | 'failed'>; samples: number; max: number }

export function usePhoto(sceneRef: RefObject<SceneHandle | null>, showToast: (msg: string) => void) {
  const t = useMessages(m).photoMode
  const [photo, setPhoto] = useState<PhotoState | null>(null)
  const on = !!photo

  function start() {
    const scene = sceneRef.current
    if (!scene) return
    setPhoto({ phase: 'preparing', samples: 0, max: 0 })
    scene.startPhoto({
      onPhase: (ph) => {
        if (ph === 'off' || ph === 'failed') {
          setPhoto(null)
          if (ph === 'failed') showToast(t.failed)
        } else setPhoto((p) => (p && p.phase !== ph ? { ...p, phase: ph } : p))
      },
      onSamples: (n, max) => setPhoto((p) => (p && (p.samples !== n || p.max !== max) ? { ...p, samples: n, max } : p)),
    })
  }
  const exit = useCallback(() => {
    sceneRef.current?.stopPhoto()
    setPhoto(null)
  }, [sceneRef])
  function save() {
    const scene = sceneRef.current
    if (!scene) return
    // the image is read synchronously inside this click, before the next frame
    scene.savePhoto().catch(() => showToast(t.saveFailed))
  }

  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) exit() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [on, exit])

  return { photo, start, exit, save }
}
