import { useCallback, useEffect, useRef, useState } from 'react'
import type { CvDocument } from '../../lib/cv'
import { CvStoreError, type CvStoreErrorKind } from '../../lib/cv-store'

const AUTOSAVE_MS = 550
const UNDO_LIMIT = 40

type DraftPhase = 'saved' | 'pending' | 'saving' | 'failed' | 'conflict'

interface DraftState {
  document: CvDocument
  phase: DraftPhase
  error?: string
  errorKind?: CvStoreErrorKind
}

interface UndoEntry {
  document: CvDocument
  group?: string
}

export type CvDraftEdit = (change: (draft: CvDocument) => void, group?: string) => void

// Transient failures resume autosave on the next edit or when the browser comes
// back online. Conflicts need a user decision; session/invalid failures would
// fail identically on retry, so they stay sticky until the user acts.
const RESUMABLE: ReadonlySet<CvStoreErrorKind | undefined> = new Set<CvStoreErrorKind>(['write', 'read'])

function changed(previous: DraftState, document: CvDocument): DraftState {
  if (previous.phase === 'conflict' || previous.phase === 'saving') return { ...previous, document }
  if (previous.phase === 'failed' && !RESUMABLE.has(previous.errorKind)) return { ...previous, document }
  return { document, phase: 'pending' }
}

export function useCvDraft(initial: CvDocument, persist: (snapshot: CvDocument) => Promise<CvDocument>) {
  const [state, setState] = useState<DraftState>(() => ({ document: initial, phase: 'saved' }))
  const current = useRef(state)
  const [history, setHistory] = useState<UndoEntry[]>([])
  // Bumps once per update/undo/replace. History length cannot identify "no edit
  // since X": it stays flat at UNDO_LIMIT and grouped edits do not grow it.
  const [edits, setEdits] = useState(0)
  const inFlight = useRef<Promise<boolean> | null>(null)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const publish = useCallback((next: DraftState) => {
    current.current = next
    if (mounted.current) setState(next)
  }, [])

  const update = useCallback((rebuild: (document: CvDocument) => CvDocument, group?: string) => {
    const previous = current.current
    const document = rebuild(previous.document)
    setHistory((items) => {
      if (group && items.at(-1)?.group === group) return items
      return [...items.slice(-(UNDO_LIMIT - 1)), { document: previous.document, group }]
    })
    publish(changed(previous, document))
    setEdits((count) => count + 1)
  }, [publish])

  const edit: CvDraftEdit = useCallback((change, group) => {
    update((previous) => {
      const next = structuredClone(previous)
      change(next)
      return next
    }, group)
  }, [update])

  function undo() {
    const entry = history.at(-1)
    if (!entry) return
    const previous = current.current
    publish(changed(previous, { ...entry.document, revision: previous.document.revision }))
    setHistory(history.slice(0, -1))
    setEdits((count) => count + 1)
  }

  const save = useCallback((): Promise<boolean> => {
    if (inFlight.current) return inFlight.current
    const { document: snapshot, phase } = current.current
    if (phase === 'saved') return Promise.resolve(true)
    if (phase === 'conflict') return Promise.resolve(false)

    publish({ document: snapshot, phase: 'saving' })
    const request = Promise.resolve()
      .then(() => persist(snapshot))
      .then((saved) => {
        const latest = current.current.document
        if (latest === snapshot) publish({ document: { ...snapshot, revision: saved.revision }, phase: 'saved' })
        else publish({ document: { ...latest, revision: saved.revision }, phase: 'pending' })
        return true
      }, (error: unknown) => {
        const storeError = error instanceof CvStoreError ? error : new CvStoreError('write')
        publish({
          document: current.current.document,
          phase: storeError.kind === 'conflict' ? 'conflict' : 'failed',
          error: storeError.message,
          errorKind: storeError.kind,
        })
        return false
      })
      .finally(() => { inFlight.current = null })
    inFlight.current = request
    return request
  }, [persist, publish])

  useEffect(() => {
    if (state.phase !== 'pending') return
    const timer = window.setTimeout(() => void save(), AUTOSAVE_MS)
    return () => window.clearTimeout(timer)
  }, [save, state])

  // No timer-based retry loop: edits and the browser's `online` event are the
  // only triggers, so an unreachable backend is never hammered.
  useEffect(() => {
    function resume() {
      const { phase, errorKind } = current.current
      if (phase === 'failed' && RESUMABLE.has(errorKind)) void save()
    }
    window.addEventListener('online', resume)
    return () => window.removeEventListener('online', resume)
  }, [save])

  function replace(document: CvDocument, expected?: CvDocument) {
    if (expected && current.current.document !== expected) return false
    publish({ document, phase: 'saved' })
    setHistory([])
    setEdits((count) => count + 1)
    return true
  }

  // `latest` reads the live draft (not the last render), for callers that must act on
  // the revision a just-finished save produced.
  const latest = useCallback(() => current.current, [])
  return { ...state, edit, update, undo, canUndo: history.length > 0, edits, save, replace, latest }
}
