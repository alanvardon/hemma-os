// What stands over the picture in photo mode (plan 143): how far it has come,
// save it, leave. Focus moves to Exit on the way in.

import { useEffect, useRef } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'
import { photoStatus } from './photoMode'
import type { PhotoState } from './usePhoto'

export default function PhotoBar({ photo, onSave, onExit }: { photo: PhotoState; onSave: () => void; onExit: () => void }) {
  const t = useMessages(m).photoMode
  const exit = useRef<HTMLButtonElement>(null)
  useEffect(() => exit.current?.focus(), [])
  const st = photoStatus(photo.phase, photo.samples, photo.max, t)
  return (
    <div className="vp-photo vp-glass" role="group" aria-label={t.group}>
      <p className="vp-photo-status">
        <span role="status" aria-live="polite">{photo.phase === 'done' ? `${st.label} · ${st.count}` : st.label}</span>
        {photo.phase === 'rendering' && <span className="vp-photo-count" aria-hidden="true">{st.count}</span>}
      </p>
      <div className="vp-photo-acts">
        <button type="button" className="vp-pill is-go" onClick={onSave} disabled={photo.phase === 'preparing'}>{t.save}</button>
        <button ref={exit} type="button" className="vp-pill" onClick={onExit} title={t.exitTitle}>{t.exit}</button>
      </div>
    </div>
  )
}
