import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createExampleCv } from './cv-example'
import { NAVY_GOLD } from './cv'
import { createCvStore } from './cv-store'
import type { createSupabaseMock } from './testSupabaseMock'

const state = vi.hoisted(() => ({
  userId: '',
  mock: undefined as unknown as ReturnType<typeof createSupabaseMock>,
}))
vi.mock('./supabase', async () => {
  const { createSupabaseMock: createMock } = await import('./testSupabaseMock')
  state.mock = createMock()
  return { supabase: state.mock.supabase }
})
vi.mock('./sync', () => ({
  syncCoordinator: { getActiveIdentity: () => state.userId ? { userId: state.userId } : null },
}))

const OWNER = '71000000-0000-4000-8000-000000000001'
const OTHER = '71000000-0000-4000-8000-000000000002'
const DOCUMENT = '72000000-0000-4000-8000-000000000001'
const THEME = '73000000-0000-4000-8000-000000000001'

beforeEach(() => {
  state.userId = OWNER
  const { tables, control } = state.mock
  tables.cv_documents = []
  tables.cv_themes = []
  control.fail = false
  control.failing.clear()
  control.errors = {}
  control.rpcHandlers = {}
})

function documentPayload() {
  const { id, revision, ...payload } = createExampleCv(DOCUMENT)
  return { id, revision, payload }
}

const preset = { id: THEME, name: 'Application', theme: NAVY_GOLD }

describe('private CV storage', () => {
  it('loads only the account’s rows, restores database metadata and counts invalid records', async () => {
    const { payload } = documentPayload()
    state.mock.tables.cv_documents = [
      { id: DOCUMENT, owner_id: OWNER, revision: 3, payload: { ...payload, id: 'spoofed', revision: 99 } },
      { id: DOCUMENT, owner_id: OTHER, revision: 1, payload: { ...payload, title: 'Other user' } },
      { id: '72000000-0000-4000-8000-000000000002', owner_id: OWNER, revision: 1, payload: [] },
    ]
    state.mock.tables.cv_themes = [
      { id: THEME, owner_id: OWNER, revision: 2, payload: { name: preset.name, theme: preset.theme } },
    ]
    const result = await createCvStore(OWNER).load()
    expect(result).toEqual({
      documents: [{ ...payload, id: DOCUMENT, revision: 3 }],
      themes: [{ ...preset, revision: 2 }],
      invalidCount: 1,
    })
  })

  it('saves a document and a theme separately with a checked revision', async () => {
    const doc = createExampleCv(DOCUMENT)
    const { payload } = documentPayload()
    const saveDocument = vi.fn(() => 1)
    const saveTheme = vi.fn(() => 4)
    state.mock.control.rpcHandlers.save_cv_document = saveDocument
    state.mock.control.rpcHandlers.save_cv_theme = saveTheme
    const store = createCvStore(OWNER)

    await expect(store.saveDocument(doc)).resolves.toMatchObject({ ...doc, revision: 1 })
    await expect(store.saveTheme({ ...preset, revision: 3 })).resolves.toEqual({ ...preset, revision: 4 })
    expect(saveDocument).toHaveBeenCalledWith({
      p_owner_id: OWNER, p_id: DOCUMENT, p_expected_revision: 0, p_payload: payload,
    })
    expect(saveTheme).toHaveBeenCalledWith({
      p_owner_id: OWNER, p_id: THEME, p_expected_revision: 3, p_payload: { name: preset.name, theme: preset.theme },
    })
    expect(doc.revision).toBe(0)
  })

  it('leaves edits intact after a write failure and supports retry with the same revision', async () => {
    const doc = { ...createExampleCv(DOCUMENT), title: 'Pending application', revision: 4 }
    const store = createCvStore(OWNER)
    state.mock.control.failing.add('save_cv_document')
    await expect(store.saveDocument(doc)).rejects.toMatchObject({ name: 'CvStoreError', kind: 'write' })
    expect(doc).toMatchObject({ title: 'Pending application', revision: 4 })

    state.mock.control.failing.clear()
    const save = vi.fn(() => 5)
    state.mock.control.rpcHandlers.save_cv_document = save
    await expect(store.saveDocument(doc)).resolves.toMatchObject({ ...doc, revision: 5 })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ p_expected_revision: 4 }))
  })

  it('rejects a malformed revision before attempting to create or overwrite a record', async () => {
    const save = vi.fn(() => 1)
    state.mock.control.rpcHandlers.save_cv_document = save
    const doc = { ...createExampleCv(DOCUMENT), revision: -1 }
    await expect(createCvStore(OWNER).saveDocument(doc)).rejects.toMatchObject({ kind: 'invalid' })
    expect(save).not.toHaveBeenCalled()
  })

  it('reports a revision conflict without retrying over a newer copy', async () => {
    state.mock.control.failing.add('save_cv_document')
    state.mock.control.errors.save_cv_document = { code: 'CV409', message: 'newer record' }
    const doc = { ...createExampleCv(DOCUMENT), revision: 4 }
    await expect(createCvStore(OWNER).saveDocument(doc)).rejects.toMatchObject({ kind: 'conflict' })
    expect(doc.revision).toBe(4)
  })

  it('fails the read so that an outage cannot masquerade as an empty workspace', async () => {
    state.mock.control.failing.add('cv_themes')
    await expect(createCvStore(OWNER).load()).rejects.toMatchObject({ kind: 'read' })
  })

  it('rejects operations for the wrong account and suppresses completions after switching accounts', async () => {
    const store = createCvStore(OWNER)
    const doc = createExampleCv(DOCUMENT)
    const outgoing = vi.fn(() => {
      state.userId = OTHER
      return 1
    })
    state.mock.control.rpcHandlers.save_cv_document = outgoing

    await expect(store.saveDocument(doc)).rejects.toMatchObject({ kind: 'session' })
    await expect(store.saveDocument(doc)).rejects.toMatchObject({ kind: 'session' })
    await expect(store.load()).rejects.toMatchObject({ kind: 'session' })
    expect(outgoing).toHaveBeenCalledTimes(1)
  })

  it('deletes a document and a theme through revision-checked RPCs', async () => {
    const store = createCvStore(OWNER)
    const removeDocument = vi.fn(() => null)
    const removeTheme = vi.fn(() => null)
    state.mock.control.rpcHandlers.delete_cv_document = removeDocument
    state.mock.control.rpcHandlers.delete_cv_theme = removeTheme

    await expect(store.deleteDocument({ id: DOCUMENT, revision: 3 })).resolves.toBeUndefined()
    await expect(store.deleteTheme({ id: THEME, revision: 2 })).resolves.toBeUndefined()
    expect(removeDocument).toHaveBeenCalledWith({ p_owner_id: OWNER, p_id: DOCUMENT, p_expected_revision: 3 })
    expect(removeTheme).toHaveBeenCalledWith({ p_owner_id: OWNER, p_id: THEME, p_expected_revision: 2 })
  })

  it('maps delete failures to conflict, session and generic write errors', async () => {
    const store = createCvStore(OWNER)
    const { control } = state.mock
    control.failing.add('delete_cv_document')
    control.errors.delete_cv_document = { code: 'CV409', message: 'stale' }
    await expect(store.deleteDocument({ id: DOCUMENT, revision: 3 })).rejects.toMatchObject({ kind: 'conflict' })
    control.errors.delete_cv_document = { code: '42501', message: 'denied' }
    await expect(store.deleteDocument({ id: DOCUMENT, revision: 3 })).rejects.toMatchObject({ kind: 'session' })
    control.errors.delete_cv_document = { code: '08006', message: 'down' }
    await expect(store.deleteDocument({ id: DOCUMENT, revision: 3 })).rejects.toMatchObject({ kind: 'write' })
    control.failing.add('delete_cv_theme')
    control.errors.delete_cv_theme = { code: 'CV409', message: 'stale' }
    await expect(store.deleteTheme({ id: THEME, revision: 2 })).rejects.toMatchObject({ kind: 'conflict' })
  })

  it('rejects a malformed delete target before calling the database', async () => {
    const store = createCvStore(OWNER)
    const removeDocument = vi.fn(() => null)
    state.mock.control.rpcHandlers.delete_cv_document = removeDocument
    await expect(store.deleteDocument({ id: 'not-a-uuid', revision: 1 })).rejects.toMatchObject({ kind: 'invalid' })
    await expect(store.deleteDocument({ id: DOCUMENT, revision: 0 })).rejects.toMatchObject({ kind: 'invalid' })
    await expect(store.deleteDocument({ id: DOCUMENT, revision: 1.5 })).rejects.toMatchObject({ kind: 'invalid' })
    expect(removeDocument).not.toHaveBeenCalled()
  })

  it('suppresses a delete completion after the account switches mid-call', async () => {
    const outgoing = vi.fn(() => {
      state.userId = OTHER
      return null
    })
    state.mock.control.rpcHandlers.delete_cv_theme = outgoing
    const store = createCvStore(OWNER)
    await expect(store.deleteTheme({ id: THEME, revision: 2 })).rejects.toMatchObject({ kind: 'session' })
    await expect(store.deleteTheme({ id: THEME, revision: 2 })).rejects.toMatchObject({ kind: 'session' })
    expect(outgoing).toHaveBeenCalledTimes(1)
  })
})

describe('document updatedAt metadata', () => {
  it('exposes a valid updated_at from the row and omits an invalid one', async () => {
    const { payload } = documentPayload()
    const other = '72000000-0000-4000-8000-000000000002'
    state.mock.tables.cv_documents = [
      { id: DOCUMENT, owner_id: OWNER, revision: 1, updated_at: '2026-11-30T10:00:00.000Z', payload },
      { id: other, owner_id: OWNER, revision: 1, updated_at: 'not a date', payload: { ...payload, id: other } },
    ]
    const { documents } = await createCvStore(OWNER).load()
    expect(documents.find((item) => item.id === DOCUMENT)?.updatedAt).toBe('2026-11-30T10:00:00.000Z')
    expect(documents.find((item) => item.id === other)).not.toHaveProperty('updatedAt')
  })

  it('returns a client updatedAt after saving but never writes it into the payload', async () => {
    const save = vi.fn(() => 1)
    state.mock.control.rpcHandlers.save_cv_document = save
    const doc = { ...createExampleCv(DOCUMENT), updatedAt: '2020-01-01T00:00:00.000Z' }
    const saved = await createCvStore(OWNER).saveDocument(doc)
    expect(Date.parse(saved.updatedAt ?? '')).toBeGreaterThan(Date.parse('2026-01-01'))
    const args = (save.mock.calls[0] as unknown[])[0] as { p_payload: Record<string, unknown> }
    expect(args.p_payload).not.toHaveProperty('updatedAt')
    expect(JSON.stringify(args.p_payload)).not.toContain('updatedAt')
  })
})
