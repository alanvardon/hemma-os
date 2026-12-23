import { useRef } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import { useConfirm } from '../../../components/useConfirm'
import { m } from '../messages'
import type { RealisticRoomFile } from './useRealisticRoom'

export default function RoomFilePanel({ room }: { room: RealisticRoomFile }) {
  const t = useMessages(m).realistic
  const confirm = useConfirm()
  const input = useRef<HTMLInputElement>(null)
  if (!room.user) return null
  return (
    <div className="vp-group" role="group" aria-labelledby="vp-room-title">
      <h2 id="vp-room-title">{t.title}</h2>
      <p className="vp-note" id="vp-room-hint" role="status">{room.busy ? t[room.busy] : room.stored ? t.saved : t.hint}</p>
      {room.error && <p className="vp-note vp-danger" role="alert">{t[room.error]}</p>}
      <div className="vp-actions">
        <input
          ref={input}
          type="file"
          hidden
          aria-label={t.import}
          accept=".hemroom"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void room.importRoom(file)
          }}
        />
        <button type="button" className="btn btn-ghost" aria-describedby="vp-room-hint" disabled={!!room.busy} onClick={() => input.current?.click()}>
          {room.stored ? t.replace : t.import}
        </button>
        {room.stored && (
          <button
            type="button"
            className="btn btn-ghost vp-danger"
            disabled={!!room.busy}
            onClick={async () => { if (await confirm({ title: t.confirmTitle, message: t.confirmMessage })) await room.forget() }}
          >
            {t.remove}
          </button>
        )}
      </div>
    </div>
  )
}
