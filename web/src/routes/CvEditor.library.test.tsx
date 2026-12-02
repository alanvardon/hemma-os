// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import type { CvDocument } from '../lib/cv'
import { createExampleCv } from '../lib/cv-example'
import { CvStoreError } from '../lib/cv-store'
import { LibraryScreen } from './CvEditor'

vi.mock('../lib/supabase', () => ({ supabase: {} }))

const master: CvDocument = { ...createExampleCv('11111111-1111-4111-8111-111111111111'), title: 'Huvud-CV', revision: 3 }
const copy: CvDocument = { ...createExampleCv('22222222-2222-4222-8222-222222222222'), title: 'Kopia A', kind: 'tailored', sourceId: master.id, revision: 1 }

function renderLibrary(onDelete: (document: CvDocument) => Promise<void>) {
  function Harness() {
    const [documents, setDocuments] = useState([master, copy])
    return <LibraryScreen documents={documents} onSave={async (draft) => draft}
      onDelete={async (document) => {
        await onDelete(document)
        setDocuments((items) => items.filter((item) => item.id !== document.id))
      }} />
  }
  render(<MemoryRouter><ConfirmProvider><Harness /></ConfirmProvider></MemoryRouter>)
  return userEvent.setup()
}

describe('CV library delete', () => {
  it('removes the row after confirmation and warns that copies remain for a master', async () => {
    const onDelete = vi.fn(async (_document: CvDocument) => undefined)
    const user = renderLibrary(onDelete)
    await user.click(screen.getByRole('button', { name: 'Ta bort Huvud-CV' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Dess anpassade kopia finns kvar.')
    await user.click(within(dialog).getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(screen.queryByRole('link', { name: /Huvud-CV/ })).toBeNull())
    expect(onDelete).toHaveBeenCalledWith(master)
    expect(screen.getByRole('link', { name: /Kopia A/ })).toBeVisible()
  })

  it('keeps the row and shows the error when the delete fails', async () => {
    const user = renderLibrary(vi.fn(async (_document: CvDocument): Promise<void> => { throw new CvStoreError('write') }))
    await user.click(screen.getByRole('button', { name: 'Ta bort Kopia A' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ta bort' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Ändringen kunde inte sparas')
    expect(screen.getByRole('link', { name: /Kopia A/ })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ta bort Kopia A' })).toBeEnabled()
  })

  it('asks to reopen the CV when it changed elsewhere', async () => {
    const user = renderLibrary(vi.fn(async (_document: CvDocument): Promise<void> => { throw new CvStoreError('conflict') }))
    await user.click(screen.getByRole('button', { name: 'Ta bort Kopia A' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ta bort' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Öppna CV:t igen')
  })

  it('does not call the store when the confirmation is cancelled', async () => {
    const onDelete = vi.fn(async (_document: CvDocument) => undefined)
    const user = renderLibrary(onDelete)
    await user.click(screen.getByRole('button', { name: 'Ta bort Kopia A' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Avbryt' }))
    expect(onDelete).not.toHaveBeenCalled()
    expect(screen.getByRole('link', { name: /Kopia A/ })).toBeVisible()
  })
})
