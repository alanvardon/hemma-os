// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../components/useConfirm'
import { LanguageProvider } from '../components/LanguageProvider'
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

describe('CV library grouping', () => {
  const thisYear = new Date().getFullYear()
  const stamp = (month: number, day: number, year = thisYear) => new Date(Date.UTC(year, month - 1, day, 12)).toISOString()
  const base = { ...createExampleCv('55555555-5555-4555-8555-555555555555'), title: 'Huvud', updatedAt: stamp(11, 28) }
  const older = { ...createExampleCv('66666666-6666-4666-8666-666666666666'), title: 'Äldre kopia', kind: 'tailored' as const, sourceId: base.id, updatedAt: stamp(3, 2, thisYear - 1) }
  const newer = { ...createExampleCv('77777777-7777-4777-8777-777777777777'), title: 'Nyare kopia', kind: 'tailored' as const, sourceId: base.id, updatedAt: stamp(11, 1) }
  const orphan = { ...createExampleCv('88888888-8888-4888-8888-888888888888'), title: 'Hemlös kopia', kind: 'tailored' as const, sourceId: 'finns-inte' }

  it('nests copies under their master, newest first, with a changed date', () => {
    render(<MemoryRouter><ConfirmProvider>
      <LibraryScreen documents={[older, base, orphan, newer]} onSave={async (draft) => draft} onDelete={async () => undefined} />
    </ConfirmProvider></MemoryRouter>)
    const masterItem = screen.getByRole('link', { name: /Huvud/ }).closest('li')!
    const nested = within(masterItem).getByRole('list', { name: 'Anpassade kopior av Huvud' })
    const links = within(nested).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      expect.stringContaining('Nyare kopia'), expect.stringContaining('Äldre kopia'),
    ])
    expect(within(masterItem).getByRole('link', { name: /Huvud/ })).toHaveTextContent('Master-CV · ändrad 28 nov')
    expect(links[0]).toHaveTextContent('Anpassad kopia · ändrad 1 nov')
    expect(links[1]).toHaveTextContent(`ändrad 2 mars ${thisYear - 1}`)
    expect(screen.getAllByRole('button', { name: /^Ta bort / })).toHaveLength(4)
  })

  it('puts copies without a master in a final group and omits the date when unknown', () => {
    render(<MemoryRouter><ConfirmProvider>
      <LibraryScreen documents={[base, orphan]} onSave={async (draft) => draft} onDelete={async () => undefined} />
    </ConfirmProvider></MemoryRouter>)
    const heading = screen.getByRole('heading', { name: 'Kopior utan master' })
    const group = heading.closest('li')!
    const link = within(group).getByRole('link', { name: /Hemlös kopia/ })
    expect(link.textContent).toContain('Anpassad kopia')
    expect(link.textContent).not.toContain('ändrad')
    expect(within(group).getByRole('button', { name: 'Ta bort Hemlös kopia' })).toBeEnabled()
  })
})

describe('CV library in English', () => {
  it('translates the chrome but not the CV titles', async () => {
    const stamped = { ...copy, updatedAt: '2025-03-02T12:00:00Z' }
    render(<MemoryRouter><LanguageProvider initial="en"><ConfirmProvider>
      <LibraryScreen documents={[master, stamped]} onSave={async (draft) => draft} onDelete={async () => undefined} />
    </ConfirmProvider></LanguageProvider></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'My CVs' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /New CV/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Import CV/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create example CV' })).toBeTruthy()
    expect(screen.getByLabelText('Import CV file')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Huvud-CV/ })).toHaveTextContent('Master CV')
    expect(screen.getByRole('list', { name: 'Tailored copies of Huvud-CV' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Kopia A/ })).toHaveTextContent('Tailored copy · changed 2 Mar 2025')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Delete Huvud-CV' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Delete the CV "Huvud-CV"?')
    expect(dialog).toHaveTextContent('Its tailored copy is kept.')
  })
})
