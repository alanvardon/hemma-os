import { useRef } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { useConfirm } from '../../components/useConfirm'
import { m } from './messages'
import type { BedroomPack } from './useBedroomPack'

export default function BedroomModels({ bedroom }: { bedroom: BedroomPack }) {
  const t = useMessages(m).bedroom
  const confirm = useConfirm()
  const input = useRef<HTMLInputElement>(null)
  if (!bedroom.user) return null

  async function remove() {
    if (await confirm({ title: t.confirmTitle, message: t.confirmMessage })) await bedroom.forget()
  }

  return (
    <div className="vp-group" id="vp-bedroom-models" role="group" aria-labelledby="vp-bedroom-title">
      <h2 id="vp-bedroom-title">{t.title}</h2>
      <p className="vp-note" role="status">{bedroom.busy ? t[bedroom.busy] : bedroom.pack ? t.saved : t.hint}</p>
      {bedroom.error && <p className="vp-note vp-danger" role="alert">{t[bedroom.error]}</p>}
      <div className="vp-actions">
        {!bedroom.pack && bedroom.busy !== 'restoring' && (
          <>
            <input
              ref={input}
              type="file"
              id="vp-bedroom-pack"
              hidden
              aria-label={t.import}
              accept=".glb"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void bedroom.importPack(file)
              }}
            />
            <button type="button" className="btn btn-ghost" disabled={!!bedroom.busy} onClick={() => input.current?.click()}>{t.import}</button>
          </>
        )}
        {bedroom.stored && (
          <button type="button" className="btn btn-ghost vp-danger" disabled={!!bedroom.busy} onClick={() => void remove()}>{t.remove}</button>
        )}
      </div>
    </div>
  )
}
