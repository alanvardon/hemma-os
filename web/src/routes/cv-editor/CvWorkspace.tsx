import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, useBlocker, useNavigate } from 'react-router-dom'
import { Copy, FileText, GitCompare, Trash2, Undo2 } from 'lucide-react'
import DialogShell from '../../components/DialogShell'
import UndoToast from '../../components/UndoToast'
import { useConfirm } from '../../components/useConfirm'
import { cloneCv, type CvDocument, type CvThemePreset } from '../../lib/cv'
import type { CvPageData } from '../../lib/cv-pagination'
import { CvStoreError, type SavedCvTheme } from '../../lib/cv-store'
import CvDiffDialog from './CvDiffDialog'
import CvContentPanel from './CvContentPanel'
import CvDesignPanel from './CvDesignPanel'
import CvExportActions from './CvExportActions'
import CvTailorPanel from './CvTailorPanel'
import CvPreview, { type CvPreviewSelection } from './CvPreview'
import { useCvDraft } from './useCvDraft'

interface CvWorkspaceProps {
  initial: CvDocument
  /** The master this copy was made from; null when it no longer exists. */
  master?: CvDocument | null
  presets: SavedCvTheme[]
  onSave: (document: CvDocument) => Promise<CvDocument>
  onReload: (id: string) => Promise<CvDocument>
  onSavePreset: (preset: CvThemePreset & { revision?: number }) => Promise<SavedCvTheme>
  onDelete: (document: CvDocument) => Promise<void>
  onDeletePreset: (preset: SavedCvTheme) => Promise<void>
}

type EditTab = 'content' | 'tailor' | 'design'
const tabs: { id: EditTab; label: string }[] = [
  { id: 'content', label: 'Innehåll' },
  { id: 'tailor', label: 'Anpassa' },
  { id: 'design', label: 'Design' },
]
const UNDO_TOAST_MS = 8000
const headerSelection = { type: 'header', field: 'name' } as const

function CopyDialog({ source, onClose, onCopy }: {
  source: CvDocument
  onClose: () => void
  onCopy: (copy: CvDocument) => Promise<void>
}) {
  const [title, setTitle] = useState(`${source.title} – kopia`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const copyId = useRef(crypto.randomUUID())
  const previousTitle = useRef(title.trim())
  async function submit(event: FormEvent) {
    event.preventDefault()
    const name = title.trim()
    if (!name || busy) return
    if (name !== previousTitle.current) {
      copyId.current = crypto.randomUUID()
      previousTitle.current = name
    }
    setBusy(true)
    setError('')
    try {
      await onCopy(cloneCv(source, copyId.current, name))
    } catch (error) {
      setError(error instanceof CvStoreError ? error.message : 'Kopian kunde inte sparas. Försök igen.')
      setBusy(false)
    }
  }
  return (
    <DialogShell open onClose={() => { if (!busy) onClose() }} className="cv-dialog" ariaLabel="Skapa anpassad kopia">
      <form className="cv-dialog-body" onSubmit={(event) => void submit(event)}>
        <h2>Skapa anpassad kopia</h2>
        <label className="cv-field">
          Kopians namn
          <input autoFocus required type="text" value={title} disabled={busy} onChange={(event) => setTitle(event.currentTarget.value)} />
        </label>
        {error && <p className="cv-error" role="alert">{error}</p>}
        <div className="cv-actions">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>Avbryt</button>
          <button type="submit" className="btn btn-primary" disabled={!title.trim() || busy}>{busy ? 'Sparar…' : 'Skapa kopia'}</button>
        </div>
      </form>
    </DialogShell>
  )
}

export default function CvWorkspace({ initial, master = null, presets, onSave, onReload, onSavePreset, onDelete, onDeletePreset }: CvWorkspaceProps) {
  // While a delete is in flight a pending autosave must not write the document back.
  const deleting = useRef(false)
  const persist = useCallback((snapshot: CvDocument) => {
    if (deleting.current) return Promise.reject(new CvStoreError('write'))
    return onSave(snapshot)
  }, [onSave])
  const draft = useCvDraft(initial, persist)
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState('')
  // Set only after the server confirmed the delete, so the unsaved-changes
  // blocker does not stop the navigation away from a document that no longer exists.
  const removed = useRef(false)
  const [tab, setTab] = useState<EditTab>('content')
  const [selection, setSelection] = useState<CvPreviewSelection>(headerSelection)
  const [pages, setPages] = useState<CvPageData[] | null>(null)
  const [copy, setCopy] = useState<'regular' | 'conflict' | null>(null)
  const [comparing, setComparing] = useState(false)
  const [reloadError, setReloadError] = useState('')
  const [reloading, setReloading] = useState(false)
  // `edits` is the draft's edit counter right after the delete (each update
  // adds exactly 1). The toast stays open only while no later edit/undo bumped it.
  const [deleted, setDeleted] = useState<{ message: string; edits: number } | null>(null)
  const editPanel = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const confirm = useConfirm()
  const dirty = draft.phase !== 'saved'
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !removed.current &&
    currentLocation.pathname !== nextLocation.pathname)
  const document = draft.document

  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  useEffect(() => {
    if (blocker.state === 'blocked' && !dirty) blocker.proceed()
  }, [blocker, dirty])

  useEffect(() => {
    if (!deleted) return
    const timer = window.setTimeout(() => setDeleted(null), UNDO_TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [deleted])

  const toastOpen = deleted !== null && deleted.edits === draft.edits

  function revealPanel(focus?: string) {
    requestAnimationFrame(() => {
      const panel = editPanel.current
      if (!panel) return
      if (focus) panel.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true })
      if (window.matchMedia('(max-width: 860px)').matches) panel.scrollIntoView({ block: 'start' })
    })
  }

  function selectStyle(item: CvPreviewSelection) {
    setTab('design')
    setSelection(item)
  }

  function selectContent(item: CvPreviewSelection) {
    setTab('content')
    setSelection(item)
    revealPanel(item.type === 'header' ? `[data-cv-field="${item.field}"]` : '#cv-content-heading')
  }

  // On the Anpassa tab a preview click falls through to selectContent: the
  // checklist has no per-item selection, so the click opens the item in Innehåll.
  function selectPreview(item: CvPreviewSelection) {
    if (item.type === 'icon' || (item.type === 'employer' && tab === 'design')) selectStyle(item)
    else selectContent(item)
  }

  function selectTab(next: EditTab) {
    setTab(next)
    if (next === 'content' && selection.type === 'icon') setSelection(headerSelection)
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    const { key } = event
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return
    event.preventDefault()
    const index = tabs.findIndex(({ id }) => id === tab)
    const target = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1
      : (index + (key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    const next = tabs[target].id
    selectTab(next)
    editPanel.current?.querySelector<HTMLElement>(`#cv-tab-${next}`)?.focus()
  }

  async function reload() {
    if (reloading || !await confirm({
      title: 'Öppna den sparade versionen?',
      message: 'Dina ändringar i den här redigeraren försvinner.',
      confirmLabel: 'Öppna sparad version',
    })) return
    setReloading(true)
    setReloadError('')
    try {
      if (draft.replace(await onReload(document.id), document)) setSelection(headerSelection)
      else setReloadError('CV:t redigerades under hämtningen. Dina ändringar finns kvar här.')
    } catch (error) {
      setReloadError(error instanceof CvStoreError ? error.message : 'Den sparade versionen kunde inte hämtas.')
    } finally {
      setReloading(false)
    }
  }

  async function remove() {
    if (removing) return
    const title = draft.latest().document.title.trim() || 'Namnlöst CV'
    if (!await confirm({
      title: `Ta bort CV:t "${title}"?`,
      message: `Det går inte att ångra. Exportera CV:t som JSON först om du vill spara en kopia.${dirty ? '\nOsparade ändringar försvinner också.' : ''}`,
      confirmLabel: 'Ta bort',
    })) return
    setRemoving(true)
    setRemoveError('')
    try {
      // A save that started while the dialog was open bumps the revision; wait
      // for it so the delete carries the revision the server now holds.
      if (draft.latest().phase === 'saving') await draft.save()
      deleting.current = true
      await onDelete(draft.latest().document)
      removed.current = true
      void navigate('/cv')
    } catch (error) {
      deleting.current = false
      // An autosave suppressed during the delete left the draft "failed" with a
      // misleading save error; the document still exists, so save it now.
      if (draft.latest().phase === 'failed') void draft.save()
      setRemoveError(error instanceof CvStoreError
        ? error.kind === 'conflict'
          ? 'CV:t har ändrats i en annan flik eller enhet och togs inte bort. Öppna den sparade versionen och försök igen.'
          : error.message
        : 'CV:t kunde inte tas bort. Försök igen.')
    } finally {
      setRemoving(false)
    }
  }

  async function saveCopy(newDocument: CvDocument) {
    await onSave(newDocument)
    if (copy === 'conflict') {
      // The copy is already saved. Refresh the original in the library without
      // making a failed read prevent opening the newly saved copy.
      const original = await onReload(document.id).catch(() => initial)
      draft.replace(original)
    }
    setCopy(null)
    void navigate(`/cv/${newDocument.id}`)
  }

  let saveStatus: string
  switch (draft.phase) {
    case 'saved': saveStatus = 'Ändringar sparade'; break
    case 'saving': saveStatus = 'Sparar ändringar…'; break
    case 'pending': saveStatus = 'Ändringar väntar på att sparas'; break
    default: saveStatus = 'Ändringar är osparade'
  }

  return (
    <div className="cv-workspace">
      <header className="cv-workspace-bar">
        <div className="cv-workspace-meta">
          <Link className="cv-library-back" to="/cv">‹ Mina CV:n</Link>
          <label className="cv-field cv-document-title">
            Dokumentnamn
            <input type="text" value={document.title} onChange={(event) => {
              const title = event.currentTarget.value
              draft.update((record) => ({ ...record, title }), 'document-title')
            }} />
          </label>
          <div className="cv-meta-line">
            <span>{document.kind === 'master' ? 'Master-CV' : 'Anpassad kopia'}</span>
            <span className="cv-save-status" data-save-phase={draft.phase} role="status">{saveStatus}</span>
          </div>
        </div>
        <div className="cv-actions cv-workspace-actions">
          <button className="btn btn-ghost" type="button" disabled={!draft.canUndo} onClick={draft.undo}><Undo2 size={16} aria-hidden />Ångra</button>
          <button className="btn btn-ghost" type="button" onClick={() => setCopy('regular')}><Copy size={16} aria-hidden />Skapa anpassad kopia</button>
          {document.kind === 'tailored' && (master
            ? <button className="btn btn-ghost" type="button" onClick={() => setComparing(true)}><GitCompare size={16} aria-hidden />Jämför med master</button>
            : <>
              <button className="btn btn-ghost" type="button" disabled aria-describedby="cv-compare-missing"><GitCompare size={16} aria-hidden />Jämför med master</button>
              <span id="cv-compare-missing" className="cv-compare-missing">Mastern finns inte längre</span>
            </>)}
          <CvExportActions document={document} pages={pages} />
          <button className="btn btn-ghost cv-delete-action" type="button" disabled={removing || draft.phase === 'saving'}
            onClick={() => void remove()}><Trash2 size={16} aria-hidden />Ta bort CV</button>
        </div>
      </header>
      {removeError && <div className="cv-notice"><p role="alert">{removeError}</p></div>}
      {draft.error && (
        <div className="cv-notice">
          <p role="alert">{draft.error}</p>
          <div className="cv-actions">
            {draft.phase === 'failed' && <button type="button" className="btn btn-primary" onClick={() => void draft.save()}>Försök spara igen</button>}
            {draft.phase === 'conflict' && <>
              <button type="button" className="btn btn-ghost" disabled={reloading} onClick={() => void reload()}>Öppna sparad version</button>
              <button type="button" className="btn btn-primary" disabled={reloading} onClick={() => setCopy('conflict')}>Spara utkast som kopia</button>
            </>}
          </div>
          {reloadError && <p className="cv-error" role="alert">{reloadError}</p>}
        </div>
      )}
      {blocker.state === 'blocked' && dirty && (
        <div className="cv-notice">
          <p role="status">Det finns ändringar som ännu inte är sparade.</p>
          <div className="cv-actions">
            <button className="btn btn-primary" type="button" onClick={blocker.reset}>Stanna i redigeraren</button>
            {draft.phase !== 'saving' &&
              <button className="btn btn-ghost" type="button" onClick={blocker.proceed}>Lämna utan att spara</button>}
          </div>
        </div>
      )}
      <div className="cv-workspace-grid">
        <section className="cv-preview-card" aria-label="Förhandsvisning">
          <header className="cv-preview-toolbar">
            <h2><FileText size={16} aria-hidden /> Förhandsvisning</h2>
            <div className="cv-actions">
              <span className="cv-page-count">{pages ? `${pages.length} ${pages.length === 1 ? 'sida' : 'sidor'}` : 'Beräknar sidor…'}</span>
              <label className="cv-zoom-control">
                <span className="cv-visually-hidden">Zoom</span>
                <select value={document.layout.zoom} onChange={(event) => {
                  const zoom = Number(event.currentTarget.value)
                  draft.update((record) => ({ ...record, layout: { ...record.layout, zoom } }), 'zoom')
                }}>
                  {[...new Set([0.75, 1, 1.25, 1.5, 2, document.layout.zoom])].sort((a, b) => a - b).map((zoom) => (
                    <option key={zoom} value={zoom}>{Math.round(zoom * 100)} %</option>
                  ))}
                </select>
              </label>
              <button type="button" className="btn btn-ghost cv-mobile-edit" onClick={() => revealPanel('[aria-selected="true"]')}>Redigera</button>
            </div>
          </header>
          <div className="cv-preview-scroll">
            <CvPreview document={document} selected={selection} onSelect={selectPreview} onPagesChange={setPages} />
          </div>
        </section>
        <div className="cv-edit-panel" ref={editPanel}>
          <div className="cv-tabs" role="tablist" aria-label="Redigeringspanel">
            {tabs.map(({ id, label }) => (
              <button key={id} type="button" role="tab" id={`cv-tab-${id}`} aria-selected={tab === id}
                aria-controls="cv-tab-panel" tabIndex={tab === id ? 0 : -1}
                onClick={() => selectTab(id)} onKeyDown={handleTabKey}>{label}</button>
            ))}
          </div>
          <div id="cv-tab-panel" className="cv-tab-content" role="tabpanel" aria-labelledby={`cv-tab-${tab}`}>
            {tab === 'tailor'
              ? <CvTailorPanel document={document} pages={pages} onEdit={draft.edit} />
              : tab === 'content'
              ? <CvContentPanel document={document} selection={selection} onEdit={draft.edit} onSelect={selectContent} onStyle={selectStyle}
                onDeleted={(message) => setDeleted({ message, edits: draft.edits + 1 })} />
              : <CvDesignPanel document={document} presets={presets} selection={selection}
                onChangeTheme={(theme) => draft.update((record) => ({ ...record, theme }))}
                onSavePreset={onSavePreset} onDeletePreset={onDeletePreset} onUndo={draft.undo} canUndo={draft.canUndo} />}
          </div>
        </div>
      </div>
      <UndoToast open={toastOpen} message={deleted?.message ?? ''} actionLabel="Ångra"
        onUndo={() => { draft.undo(); setDeleted(null) }} />
      {comparing && master && <CvDiffDialog master={master} copy={document} onClose={() => setComparing(false)} onSelect={selectContent} />}
      {copy && <CopyDialog source={document} onClose={() => setCopy(null)} onCopy={saveCopy} />}
    </div>
  )
}
