import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ChevronRight, FilePlus2, FileText, Trash2, Upload } from 'lucide-react'
import PageHeader from '../components/PageHeader'
import ThemeToggle from '../components/ThemeToggle'
import { useLang, useMessages } from '../components/LanguageProvider'
import { useConfirm } from '../components/useConfirm'
import { CV_SCHEMA_VERSION, decodeCv, NAVY_GOLD, type CvDocument, type CvThemePreset } from '../lib/cv'
import { createExampleCv } from '../lib/cv-example'
import { formatCvChangedDate, groupCvLibrary } from '../lib/cv-library'
import { createCvStore, CvStoreError, type CvStoreErrorKind, type SavedCvDocument, type SavedCvTheme } from '../lib/cv-store'
import { syncCoordinator } from '../lib/sync'
import { useToolPageActive } from '../lib/toolTransition'
import CvWorkspace from './cv-editor/CvWorkspace'
import { m } from './cv-editor/messages'
import './cv-editor/cv-editor.css'

type Library = Awaited<ReturnType<ReturnType<typeof createCvStore>['load']>>
type LibraryState = { status: 'loading' } | { status: 'failed'; message: string; kind?: CvStoreErrorKind } | { status: 'ready'; records: Library }

const IMPORT_LIMIT_BYTES = 1024 * 1024

/** `title` is the new-document default in the current language (it is stored, so it never changes later). */
export function newCv(title = 'Nytt CV'): CvDocument {
  return {
    schemaVersion: CV_SCHEMA_VERSION, id: crypto.randomUUID(), revision: 0, title,
    kind: 'master', header: { name: '', title: '' }, sections: [],
    theme: structuredClone(NAVY_GOLD), layout: { zoom: 1 },
  }
}

function upsert<Item extends { id: string }>(items: Item[], record: Item) {
  return [record, ...items.filter((item) => item.id !== record.id)]
}

export function LibraryScreen({ documents, onSave, onDelete }: {
  documents: SavedCvDocument[]
  onSave: (draft: CvDocument) => Promise<CvDocument>
  onDelete: (document: CvDocument) => Promise<void>
}) {
  const navigate = useNavigate()
  const { lang } = useLang()
  const t = useMessages(m)
  const tl = t.library
  const confirm = useConfirm()
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const importField = useRef<HTMLInputElement>(null)
  const [candidate, setCandidate] = useState<CvDocument | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)

  async function start(draft: CvDocument) {
    if (running.current) return
    running.current = true
    setCandidate(draft)
    setBusy(true)
    setError('')
    try {
      const saved = await onSave(draft)
      setCandidate(null)
      void navigate(`/cv/${saved.id}`)
    } catch (error) {
      setError(error instanceof CvStoreError ? t.storeError[error.kind] : tl.saveFailed)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || running.current) return
    setCandidate(null)
    setError('')
    if (file.size > IMPORT_LIMIT_BYTES) {
      setError(tl.fileTooLarge)
      return
    }
    running.current = true
    setBusy(true)
    let document: CvDocument | null = null
    try {
      document = decodeCv(JSON.parse(await file.text()))
    } catch {
      // A malformed file carries no user-visible details beyond the format error.
    } finally {
      running.current = false
      setBusy(false)
    }
    if (!document) {
      setError(tl.fileInvalid)
      return
    }
    const { sourceId: _source, ...imported } = document
    await start({ ...imported, kind: 'master', id: crypto.randomUUID(), revision: 0, title: imported.title.trim() || tl.importedTitle })
  }

  async function remove(document: CvDocument) {
    if (running.current || deletingId) return
    const title = document.title.trim() || tl.untitled
    const copies = document.kind === 'master'
      ? documents.filter((item) => item.sourceId === document.id).length : 0
    const ok = await confirm({
      title: tl.deleteTitle(title),
      message: tl.deleteMessage(copies),
      confirmLabel: tl.deleteConfirm,
    })
    if (!ok) return
    setDeletingId(document.id)
    setDeleteError('')
    try {
      await onDelete(document)
    } catch (error) {
      setDeleteError(error instanceof CvStoreError
        ? error.kind === 'conflict'
          ? tl.deleteConflict(title)
          : t.storeError[error.kind]
        : tl.deleteFailed)
    } finally {
      setDeletingId(null)
    }
  }

  useEffect(() => {
    if (!candidate && !busy) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy, candidate])

  const groups = groupCvLibrary(documents)
  function documentRow(document: SavedCvDocument) {
    const changed = formatCvChangedDate(document.updatedAt, new Date(), lang)
    return (
      <div className="cv-document-row">
        <Link className="cv-document-link" to={`/cv/${document.id}`}>
          <span className="cv-document-icon"><FileText size={21} aria-hidden /></span>
          <div className="cv-document-info">
            <strong>{document.title.trim() || tl.untitled}</strong>
            <small>{document.kind === 'master' ? tl.master : tl.tailored}{changed && tl.changed(changed)}</small>
          </div>
          <ChevronRight size={18} aria-hidden />
        </Link>
        <button type="button" className="btn btn-ghost cv-document-delete" disabled={deletingId !== null}
          aria-label={tl.removeAria(document.title.trim() || tl.untitled)}
          onClick={() => void remove(document)}>
          <Trash2 size={18} aria-hidden />
        </button>
      </div>
    )
  }

  return (
    <section className="cv-library" aria-labelledby="cv-library-title">
      <div className="cv-library-header">
        <div>
          <h2 id="cv-library-title">{tl.heading}</h2>
          {documents.length === 0 && <p>{tl.emptyHint}</p>}
        </div>
        <div className="cv-actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void start(newCv(tl.newCv))}>
            <FilePlus2 size={16} aria-hidden /> {tl.newCv}
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => importField.current?.click()}>
            <Upload size={16} aria-hidden /> {tl.importCv}
          </button>
          <input type="file" accept=".json,application/json" aria-label={tl.importFileLabel} ref={importField}
            className="cv-file-input" tabIndex={-1} onChange={(event) => void importFile(event)} />
          <button type="button" className="btn btn-ghost" disabled={busy}
            onClick={() => void start(createExampleCv(crypto.randomUUID()))}>{tl.createExample}</button>
        </div>
      </div>
      {busy && <p role="status">{tl.saving}</p>}
      {error && (
        <div className="cv-notice">
          <p role="alert">{error}</p>
          {candidate && <button className="btn btn-primary" type="button" disabled={busy}
            onClick={() => void start(candidate)}>{tl.saveRetry}</button>}
        </div>
      )}
      {deleteError && <div className="cv-notice"><p role="alert">{deleteError}</p></div>}
      {documents.length > 0 && <ul className="cv-document-list">
        {groups.masters.map(({ master, copies }) => (
          <li key={master.id}>
            {documentRow(master)}
            {copies.length > 0 && <ul className="cv-document-copies" aria-label={tl.copiesOf(master.title.trim() || tl.untitled)}>
              {copies.map((copy) => <li key={copy.id}>{documentRow(copy)}</li>)}
            </ul>}
          </li>
        ))}
        {groups.orphans.length > 0 && (
          <li key="orphans" className="cv-document-orphans">
            <h3>{tl.orphans}</h3>
            <ul className="cv-document-copies">
              {groups.orphans.map((copy) => <li key={copy.id}>{documentRow(copy)}</li>)}
            </ul>
          </li>
        )}
      </ul>}
    </section>
  )
}

function AccountCvEditor({ userId }: { userId: string }) {
  const t = useMessages(m)
  const { id } = useParams()
  const store = useMemo(() => createCvStore(userId), [userId])
  const [library, setLibrary] = useState<LibraryState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    void store.load().then((records) => {
      if (active) setLibrary({ status: 'ready', records })
    }, (error: unknown) => {
      if (active) setLibrary({ status: 'failed', message: '', kind: error instanceof CvStoreError ? error.kind : undefined })
    })
    return () => { active = false }
  }, [store, attempt])

  const saveDocument = useCallback(async (document: CvDocument) => {
    const saved = await store.saveDocument(document)
    setLibrary((current) => current.status === 'ready' ? {
      ...current, records: { ...current.records, documents: upsert(current.records.documents, saved) },
    } : current)
    return saved
  }, [store])

  // Documents deleted from an open workspace stay resolvable until the workspace
  // has navigated away, so the route never flashes "CV not found".
  const deleted = useRef(new Map<string, CvDocument>())

  useEffect(() => {
    if (!id) deleted.current.clear()
  }, [id])

  async function deleteDocument(document: CvDocument) {
    try {
      await store.deleteDocument(document)
    } catch (error) {
      if (error instanceof CvStoreError && error.kind === 'conflict') {
        // Pull the newer revision so the next attempt (or the list) is current.
        await store.load().then((records) => setLibrary({ status: 'ready', records }), () => undefined)
      }
      throw error
    }
    deleted.current.set(document.id, document)
    setLibrary((current) => current.status === 'ready' ? {
      ...current, records: { ...current.records, documents: current.records.documents.filter((item) => item.id !== document.id) },
    } : current)
  }

  async function deletePreset(preset: SavedCvTheme) {
    await store.deleteTheme(preset)
    setLibrary((current) => current.status === 'ready' ? {
      ...current, records: { ...current.records, themes: current.records.themes.filter((item) => item.id !== preset.id) },
    } : current)
  }

  async function reload(id: string) {
    const records = await store.load()
    const saved = records.documents.find((document) => document.id === id)
    if (!saved) throw new CvStoreError('read')
    setLibrary({ status: 'ready', records })
    return saved
  }

  async function savePreset(preset: CvThemePreset & { revision?: number }) {
    const saved = await store.saveTheme(preset)
    setLibrary((current) => current.status === 'ready' ? {
      ...current, records: { ...current.records, themes: upsert(current.records.themes, saved) },
    } : current)
    return saved
  }

  if (library.status === 'loading') return <p className="cv-state" role="status">{t.page.loading}</p>
  if (library.status === 'failed') return (
    <div className="cv-state">
      <p role="alert">{library.kind ? t.storeError[library.kind] : t.page.loadFailed}</p>
      <button className="btn btn-primary" type="button" onClick={() => {
        setLibrary({ status: 'loading' })
        setAttempt((value) => value + 1)
      }}>{t.page.retry}</button>
    </div>
  )

  const { documents, themes, invalidCount } = library.records
  const initial = id && (documents.find((document) => document.id === id) ?? deleted.current.get(id))
  const master = initial && initial.kind === 'tailored' && initial.sourceId
    ? documents.find((document) => document.id === initial.sourceId) ?? null : null
  return (
    <>
      {invalidCount > 0 && <p className="cv-notice" role="status">{t.page.invalid}</p>}
      {initial
        ? <CvWorkspace key={initial.id} initial={initial} master={master} presets={themes} onSave={saveDocument} onReload={reload} onSavePreset={savePreset}
          onDelete={deleteDocument} onDeletePreset={deletePreset} />
        : id
          ? <div className="cv-state"><p>{t.page.notFound}</p><Link to="/cv">{t.page.toLibrary}</Link></div>
          : <LibraryScreen documents={documents} onSave={saveDocument} onDelete={deleteDocument} />}
    </>
  )
}

export default function CvEditor() {
  const t = useMessages(m).page
  // AuthGate renders the app only after it has activated this identity, and it
  // unmounts the app on sign-out or account switch, so a mount-time read is enough.
  // cv-store re-checks the identity on every request (assertAccount).
  const [userId] = useState(() => syncCoordinator.getActiveIdentity()?.userId ?? null)
  const active = useToolPageActive('/cv')
  // Every other route sets the tab title; without this the CV editor kept the
  // previous page's title (in whatever language it was set).
  useEffect(() => { document.title = `${t.title} — Hemma·OS` }, [t.title])
  return (
    <div className={`cv-editor${active ? ' vt-tool-active' : ''}`}>
      <PageHeader backTo="/cv" title={t.title} tagline={t.tagline} actions={<ThemeToggle />} />
      <main className="cv-editor-main">
        {userId
          ? <AccountCvEditor userId={userId} key={userId} />
          : <p className="cv-state" role="alert">{t.signInAgain}</p>}
      </main>
    </div>
  )
}
