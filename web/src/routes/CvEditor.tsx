import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ChevronRight, FilePlus2, FileText, Upload } from 'lucide-react'
import PageHeader from '../components/PageHeader'
import ThemeToggle from '../components/ThemeToggle'
import { CV_SCHEMA_VERSION, decodeCv, NAVY_GOLD, type CvDocument, type CvThemePreset } from '../lib/cv'
import { createExampleCv } from '../lib/cv-example'
import { createCvStore, CvStoreError } from '../lib/cv-store'
import { supabase } from '../lib/supabase'
import { syncCoordinator } from '../lib/sync'
import { useToolPageActive } from '../lib/toolTransition'
import CvWorkspace from './cv-editor/CvWorkspace'
import './cv-editor/cv-editor.css'

type Library = Awaited<ReturnType<ReturnType<typeof createCvStore>['load']>>
type LibraryState = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; records: Library }

const IMPORT_LIMIT_BYTES = 1024 * 1024

function newCv(): CvDocument {
  return {
    schemaVersion: CV_SCHEMA_VERSION, id: crypto.randomUUID(), revision: 0, title: 'Nytt CV',
    kind: 'master', header: { name: '', title: '' }, sections: [],
    theme: structuredClone(NAVY_GOLD), layout: { zoom: 1 },
  }
}

function upsert<Item extends { id: string }>(items: Item[], record: Item) {
  return [record, ...items.filter((item) => item.id !== record.id)]
}

function LibraryScreen({ documents, onSave }: {
  documents: CvDocument[]
  onSave: (draft: CvDocument) => Promise<CvDocument>
}) {
  const navigate = useNavigate()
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
      setError(error instanceof CvStoreError ? error.message : 'CV:t kunde inte sparas. Försök igen.')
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
      setError('CV-filen är för stor. Välj en JSON-fil på högst 1 MB.')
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
      setError('Filen är inte ett giltigt CV. Välj en JSON-fil för CV-redigeraren.')
      return
    }
    const { sourceId: _source, ...imported } = document
    await start({ ...imported, kind: 'master', id: crypto.randomUUID(), revision: 0, title: imported.title.trim() || 'Importerat CV' })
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

  return (
    <section className="cv-library" aria-labelledby="cv-library-title">
      <div className="cv-library-header">
        <div>
          <h2 id="cv-library-title">Mina CV:n</h2>
          {documents.length === 0 && <p>Importera ditt master-CV eller börja med ett tomt dokument.</p>}
        </div>
        <div className="cv-actions">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void start(newCv())}>
            <FilePlus2 size={16} aria-hidden /> Nytt CV
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => importField.current?.click()}>
            <Upload size={16} aria-hidden /> Importera CV
          </button>
          <input type="file" accept=".json,application/json" aria-label="Importera CV-fil" ref={importField}
            className="cv-file-input" tabIndex={-1} onChange={(event) => void importFile(event)} />
          <button type="button" className="btn btn-ghost" disabled={busy}
            onClick={() => void start(createExampleCv(crypto.randomUUID()))}>Skapa exempel-CV</button>
        </div>
      </div>
      {busy && <p role="status">Sparar CV…</p>}
      {error && (
        <div className="cv-notice">
          <p role="alert">{error}</p>
          {candidate && <button className="btn btn-primary" type="button" disabled={busy}
            onClick={() => void start(candidate)}>Försök spara igen</button>}
        </div>
      )}
      {documents.length > 0 && <ul className="cv-document-list">
        {documents.map((document) => (
          <li key={document.id}>
            <Link className="cv-document-link" to={`/cv/${document.id}`}>
              <span className="cv-document-icon"><FileText size={21} aria-hidden /></span>
              <div className="cv-document-info">
                <strong>{document.title.trim() || 'Namnlöst CV'}</strong>
                <small>{document.kind === 'master' ? 'Master-CV' : 'Anpassad kopia'}</small>
              </div>
              <ChevronRight size={18} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>}
    </section>
  )
}

function AccountCvEditor({ userId }: { userId: string }) {
  const { id } = useParams()
  const store = useMemo(() => createCvStore(userId), [userId])
  const [library, setLibrary] = useState<LibraryState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    void store.load().then((records) => {
      if (active) setLibrary({ status: 'ready', records })
    }, (error: unknown) => {
      if (active) setLibrary({ status: 'failed', message: error instanceof CvStoreError ? error.message : 'Dina CV:n kunde inte hämtas.' })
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

  if (library.status === 'loading') return <p className="cv-state" role="status">Hämtar dina CV:n…</p>
  if (library.status === 'failed') return (
    <div className="cv-state">
      <p role="alert">{library.message}</p>
      <button className="btn btn-primary" type="button" onClick={() => {
        setLibrary({ status: 'loading' })
        setAttempt((value) => value + 1)
      }}>Försök igen</button>
    </div>
  )

  const { documents, themes, invalidCount } = library.records
  const initial = id && documents.find((document) => document.id === id)
  return (
    <>
      {invalidCount > 0 && <p className="cv-notice" role="status">Vissa sparade CV:n eller teman kunde inte öppnas.</p>}
      {initial
        ? <CvWorkspace key={initial.id} initial={initial} presets={themes} onSave={saveDocument} onReload={reload} onSavePreset={savePreset} />
        : id
          ? <div className="cv-state"><p>CV:t kunde inte hittas.</p><Link to="/cv">Till mina CV:n</Link></div>
          : <LibraryScreen documents={documents} onSave={saveDocument} />}
    </>
  )
}

export default function CvEditor() {
  const [userId, setUserId] = useState<string | null>(null)
  const active = useToolPageActive('/cv')
  useEffect(() => {
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => setUserId(session?.user.id ?? null))
    return () => listener.subscription.unsubscribe()
  }, [])
  const ready = userId && userId === syncCoordinator.getActiveIdentity()?.userId
  return (
    <div className={`cv-editor${active ? ' vt-tool-active' : ''}`}>
      <PageHeader backTo="/cv" title="CV-redigerare" tagline="Master-CV och anpassade kopior" actions={<ThemeToggle />} />
      <main className="cv-editor-main">
        {ready
          ? <AccountCvEditor userId={userId} key={userId} />
          : <p className="cv-state" role="status">Hämtar dina CV:n…</p>}
      </main>
    </div>
  )
}
