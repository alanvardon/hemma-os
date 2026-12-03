import { decodeCv, decodeCvThemePreset, isRecord, type CvDocument, type CvThemePreset } from './cv'
import { supabase } from './supabase'
import { syncCoordinator } from './sync'

/** A stored CV plus display-only metadata. `updatedAt` is never part of the payload. */
export type SavedCvDocument = CvDocument & { updatedAt?: string }
export type SavedCvTheme = CvThemePreset & { revision: number }
export type CvStoreErrorKind = 'conflict' | 'session' | 'invalid' | 'write' | 'read'

const messages: Record<CvStoreErrorKind, string> = {
  conflict: 'En nyare version finns. Dina ändringar finns kvar i redigeraren.',
  session: 'Sessionen har ändrats. Logga in igen för att fortsätta.',
  invalid: 'Uppgifterna kunde inte sparas. Kontrollera dem och försök igen.',
  write: 'Ändringen kunde inte sparas. Försök igen.',
  read: 'Dina CV:n och teman kunde inte hämtas. Försök igen.',
}

export class CvStoreError extends Error {
  readonly kind: CvStoreErrorKind

  constructor(kind: CvStoreErrorKind) {
    super(messages[kind])
    this.name = 'CvStoreError'
    this.kind = kind
  }
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

function isRevision(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min
}

function readRecord(value: unknown) {
  if (!isRecord(value)) return null
  const row = value
  const payload = row.payload
  if (!isRecord(payload) || typeof row.id !== 'string' || !UUID.test(row.id) || !isRevision(row.revision, 1)) return null
  // Metadata comes from the table even if an old payload still includes it.
  return { ...payload, id: row.id, revision: row.revision }
}

function readDocument(value: unknown): SavedCvDocument | null {
  const record = readRecord(value)
  const document = record ? decodeCv(record) : null
  if (!document) return null
  const updatedAt = isRecord(value) ? value.updated_at : undefined
  return typeof updatedAt === 'string' && !Number.isNaN(Date.parse(updatedAt)) ? { ...document, updatedAt } : document
}

function readTheme(value: unknown): SavedCvTheme | null {
  const record = readRecord(value)
  const theme = record ? decodeCvThemePreset(record) : null
  return record && theme ? { ...theme, revision: record.revision } : null
}

function writeError(error: { code?: string }): CvStoreError {
  if (error.code === 'CV409') return new CvStoreError('conflict')
  if (error.code === '42501' || error.code === 'PGRST301' || error.code === 'PGRST303') return new CvStoreError('session')
  if (error.code?.startsWith('22') || error.code?.startsWith('23')) return new CvStoreError('invalid')
  return new CvStoreError('write')
}

function readError(error: { code?: string }): CvStoreError {
  const classified = writeError(error)
  return classified.kind === 'session' ? classified : new CvStoreError('read')
}

/** Personal, cloud-backed records. A failed write leaves the caller's draft in memory. */
export function createCvStore(userId: string) {
  function assertAccount() {
    if (syncCoordinator.getActiveIdentity()?.userId !== userId) throw new CvStoreError('session')
  }

  async function load() {
    assertAccount()
    const [documentsResult, themesResult] = await Promise.all([
      supabase.from('cv_documents').select('id,revision,updated_at,payload').eq('owner_id', userId).order('updated_at', { ascending: false }),
      supabase.from('cv_themes').select('id,revision,payload').eq('owner_id', userId).order('updated_at', { ascending: false }),
    ])
    assertAccount()
    if (documentsResult.error) throw readError(documentsResult.error)
    if (themesResult.error) throw readError(themesResult.error)
    if (!Array.isArray(documentsResult.data) || !Array.isArray(themesResult.data)) throw new CvStoreError('read')

    const documents = documentsResult.data.map(readDocument).filter((record) => record !== null)
    const themes = themesResult.data.map(readTheme).filter((record) => record !== null)
    return {
      documents,
      themes,
      invalidCount: documentsResult.data.length + themesResult.data.length - documents.length - themes.length,
    }
  }

  async function write(
    rpc: 'save_cv_document' | 'save_cv_theme',
    id: string,
    expectedRevision: number,
    payload: Omit<CvDocument, 'id' | 'revision'> | Omit<CvThemePreset, 'id'>,
  ) {
    assertAccount()
    if (!UUID.test(id) || !isRevision(expectedRevision, 0) || expectedRevision === Number.MAX_SAFE_INTEGER) {
      throw new CvStoreError('invalid')
    }
    const { data, error } = await supabase.rpc(rpc, {
      p_owner_id: userId,
      p_id: id,
      p_expected_revision: expectedRevision,
      p_payload: payload,
    })
    assertAccount()
    if (error) throw writeError(error)
    if (data !== expectedRevision + 1) throw new CvStoreError('write')
    return expectedRevision + 1
  }

  async function saveDocument(document: CvDocument): Promise<SavedCvDocument> {
    const checked = decodeCv(document)
    if (!checked) throw new CvStoreError('invalid')
    const { id, revision: _revision, ...payload } = checked
    const nextRevision = await write('save_cv_document', id, document.revision, payload)
    // decodeCv rebuilds the document from known keys, so `updatedAt` cannot leak into the payload.
    return { ...checked, revision: nextRevision, updatedAt: new Date().toISOString() }
  }

  async function saveTheme(preset: CvThemePreset & { revision?: number }): Promise<SavedCvTheme> {
    const checked = decodeCvThemePreset(preset)
    if (!checked) throw new CvStoreError('invalid')
    const { id, ...payload } = checked
    const revision = await write('save_cv_theme', id, preset.revision ?? 0, payload)
    return { ...checked, revision }
  }

  async function remove(rpc: 'delete_cv_document' | 'delete_cv_theme', id: string, expectedRevision: number) {
    assertAccount()
    if (!UUID.test(id) || !isRevision(expectedRevision, 1)) throw new CvStoreError('invalid')
    const { error } = await supabase.rpc(rpc, {
      p_owner_id: userId,
      p_id: id,
      p_expected_revision: expectedRevision,
    })
    assertAccount()
    if (error) throw writeError(error)
  }

  async function deleteDocument(document: { id: string; revision: number }): Promise<void> {
    await remove('delete_cv_document', document.id, document.revision)
  }

  async function deleteTheme(preset: { id: string; revision: number }): Promise<void> {
    await remove('delete_cv_theme', preset.id, preset.revision)
  }

  return { load, saveDocument, saveTheme, deleteDocument, deleteTheme }
}
