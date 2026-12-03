// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmProvider } from '../../components/useConfirm'
import { cloneCv, type CvDocument } from '../../lib/cv'
import { createExampleCv } from '../../lib/cv-example'
import { CvStoreError } from '../../lib/cv-store'
import type { CvPreviewSelection } from './CvPreview'
import CvWorkspace from './CvWorkspace'

const firstBulletId = 'staff-engineer-bullet-1'

vi.mock('./CvPreview', () => ({
  default: ({ onSelect }: { onSelect: (item: CvPreviewSelection) => void }) => (
    <button type="button" onClick={() => onSelect({ type: 'bullet', id: firstBulletId })}>Välj punkt i förhandsvisningen</button>
  ),
}))

const initialDocument = () => ({ ...createExampleCv(), revision: 1 })

function renderWorkspace(
  onSave = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 })),
  onDelete = vi.fn(async (_document: CvDocument): Promise<void> => undefined),
) {
  const initial = initialDocument()
  const onReload = vi.fn(async () => ({ ...initial, title: 'Sparat från annan enhet', revision: 9 }))
  const router = createMemoryRouter([
    {
      path: '/cv/:id',
      element: <CvWorkspace initial={initial} presets={[]} onSave={onSave}
        onReload={onReload}
        onSavePreset={vi.fn()} onDelete={onDelete} onDeletePreset={vi.fn()} />,
    },
    { path: '/cv', element: <h1>Mina CV:n</h1> },
  ], { initialEntries: [`/cv/${initial.id}`] })
  render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
  return { initial, router, onSave, onReload, onDelete, user: userEvent.setup() }
}

function selectedBullet(document: CvDocument) {
  const experience = document.sections.find((section) => section.kind === 'experience')
  return experience?.employers[0].roles[0].bullets[0]
}

describe('CV workspace', () => {
  it('keeps edits made while saving and sends them at the revision returned by that save', async () => {
    let resolveFirstSave!: (value: CvDocument) => void
    const persist = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 }))
      .mockImplementationOnce(() => new Promise<CvDocument>((resolve) => { resolveFirstSave = resolve }))
    const { user } = renderWorkspace(persist)
    const name = screen.getByRole('textbox', { name: 'Namn' })
    await user.clear(name)
    await user.type(name, 'Sam By')
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
    await user.type(screen.getByRole('textbox', { name: 'Yrkesrubrik' }), ' in Test')
    const first = persist.mock.calls[0][0]
    await act(async () => resolveFirstSave({ ...first, revision: 2 }))
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(2))
    expect(persist.mock.calls[1][0]).toMatchObject({
      revision: 2,
      header: { name: 'Sam By', title: 'Staff Software Engineer in Test' },
    })
    expect(screen.getByText('Ändringar sparade')).toBeInTheDocument()
  })

  it('shows a failed save, keeps the draft on navigation, and retries the same change', async () => {
    const persist = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 }))
      .mockRejectedValueOnce(new CvStoreError('write'))
    const { user, router } = renderWorkspace(persist)
    await user.click(screen.getByRole('button', { name: 'Välj punkt i förhandsvisningen' }))
    await user.click(screen.getByRole('checkbox', { name: 'Dölj punkt' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Ändringen kunde inte sparas')
    await user.click(screen.getByRole('link', { name: /Mina CV:n/ }))
    expect(router.state.location.pathname).not.toBe('/cv')
    await user.click(screen.getByRole('button', { name: 'Stanna i redigeraren' }))
    expect(screen.getByRole('checkbox', { name: 'Dölj punkt' })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Försök spara igen' }))
    await screen.findByText('Ändringar sparade')
    expect(persist).toHaveBeenCalledTimes(2)
    expect(selectedBullet(persist.mock.calls[1][0])?.hidden).toBe(true)
  })

  it('resumes autosave on the next edit after a transient write failure', async () => {
    const persist = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 }))
      .mockRejectedValueOnce(new CvStoreError('write'))
    const { user } = renderWorkspace(persist)
    const name = screen.getByRole('textbox', { name: 'Namn' })
    await user.clear(name)
    await user.type(name, 'Sam By')
    expect(await screen.findByRole('alert')).toHaveTextContent('Ändringen kunde inte sparas')
    expect(persist).toHaveBeenCalledTimes(1)
    await user.type(name, 'x')
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(2))
    expect(persist.mock.calls[1][0]).toMatchObject({ header: { name: 'Sam Byx' } })
    expect(await screen.findByText('Ändringar sparade')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('retries a transient write failure when the browser comes back online', async () => {
    const persist = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 }))
      .mockRejectedValueOnce(new CvStoreError('write'))
    const { user } = renderWorkspace(persist)
    const name = screen.getByRole('textbox', { name: 'Namn' })
    await user.clear(name)
    await user.type(name, 'Sam By')
    expect(await screen.findByRole('alert')).toHaveTextContent('Ändringen kunde inte sparas')
    expect(persist).toHaveBeenCalledTimes(1)
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(2))
    expect(persist.mock.calls[1][0]).toMatchObject({ header: { name: 'Sam By' } })
    expect(await screen.findByText('Ändringar sparade')).toBeInTheDocument()
  })

  it('keeps a session failure sticky when the user keeps editing or comes back online', async () => {
    const persist = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 }))
      .mockRejectedValueOnce(new CvStoreError('session'))
    const { user } = renderWorkspace(persist)
    const name = screen.getByRole('textbox', { name: 'Namn' })
    await user.clear(name)
    await user.type(name, 'Sam By')
    expect(await screen.findByRole('alert')).toHaveTextContent('Sessionen har ändrats')
    await user.type(name, 'x')
    await act(async () => { window.dispatchEvent(new Event('online')) })
    // Wait past the autosave delay so a resumed autosave would have fired.
    await act(() => new Promise((resolve) => setTimeout(resolve, 800)))
    expect(persist).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert')).toHaveTextContent('Sessionen har ändrats')
    expect(name).toHaveValue('Sam Byx')
  })

  it('supports reordering, undo and editing content from the outline independently of the preview', async () => {
    const { user, onSave } = renderWorkspace()
    await user.click(screen.getByRole('button', { name: /Led technical planning for the routing platform/ }))
    await user.click(screen.getByRole('button', { name: 'Flytta ned' }))
    await user.click(screen.getByRole('button', { name: 'Ångra' }))
    await user.click(screen.getByRole('checkbox', { name: 'Dölj punkt' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(selectedBullet(onSave.mock.calls[0][0])).toMatchObject({ id: firstBulletId, hidden: true })
    const outline = screen.getByRole('navigation', { name: 'CV-innehåll' })
    expect(within(outline).getByRole('button', { name: /Led technical planning for the routing platform/ })).toHaveTextContent('Dold')
  })

  it('refreshes the original after saving a conflicting draft as a separate copy', async () => {
    const persist = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 }))
      .mockRejectedValueOnce(new CvStoreError('conflict'))
    const { user, initial, onReload } = renderWorkspace(persist)
    const title = screen.getByRole('textbox', { name: 'Dokumentnamn' })
    await user.clear(title)
    await user.type(title, 'Min ändring')
    await screen.findByText('En nyare version finns. Dina ändringar finns kvar i redigeraren.')
    await user.click(screen.getByRole('button', { name: 'Spara utkast som kopia' }))
    const dialog = screen.getByRole('dialog', { name: 'Skapa anpassad kopia' })
    await user.click(within(dialog).getByRole('button', { name: 'Skapa kopia' }))
    await waitFor(() => expect(onReload).toHaveBeenCalledWith(initial.id))
    expect(persist.mock.calls[1][0]).toMatchObject({ kind: 'tailored', revision: 0, sourceId: initial.id })
  })

  it('preserves a conflict draft until the user confirms the fresh cloud version', async () => {
    const persist = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 }))
      .mockRejectedValueOnce(new CvStoreError('conflict'))
    const { user } = renderWorkspace(persist)
    const title = screen.getByRole('textbox', { name: 'Dokumentnamn' })
    await user.clear(title)
    await user.type(title, 'Min ändring')
    expect(await screen.findByRole('alert')).toHaveTextContent('En nyare version finns')
    await user.click(screen.getByRole('button', { name: 'Öppna sparad version' }))
    const dialog = screen.getByRole('dialog', { name: 'Öppna den sparade versionen?' })
    await user.click(within(dialog).getByRole('button', { name: 'Avbryt' }))
    expect(title).toHaveValue('Min ändring')
    await user.click(screen.getByRole('button', { name: 'Öppna sparad version' }))
    await user.click(within(screen.getByRole('dialog', { name: 'Öppna den sparade versionen?' })).getByRole('button', {
      name: 'Öppna sparad version',
    }))
    expect(title).toHaveValue('Sparat från annan enhet')
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('offers an undo toast after deleting an item and restores it', async () => {
    const { user, initial, onSave } = renderWorkspace()
    const experience = initial.sections.find((section) => section.kind === 'experience')
    const employer = experience!.employers[0]
    const outline = screen.getByRole('navigation', { name: 'CV-innehåll' })
    await user.click(within(outline).getByRole('button', { name: employer.name }))
    await user.click(screen.getByRole('button', { name: /^Ta bort(?! CV)/ }))
    const toast = screen.getByText(/^Tog bort/).closest('.undo-toast') as HTMLElement
    expect(toast).toHaveClass('open')
    expect(toast).toHaveTextContent(/och \d+ underpost/)
    expect(within(outline).queryByRole('button', { name: employer.name })).toBeNull()
    await user.click(within(toast).getByRole('button', { name: 'Ångra' }))
    expect(within(outline).getByRole('button', { name: employer.name })).toBeInTheDocument()
    expect(toast).not.toHaveClass('open')
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saved = onSave.mock.calls.at(-1)![0]
    const savedExperience = saved.sections.find((section) => section.kind === 'experience')
    expect(savedExperience?.employers.map((item) => item.name)).toContain(employer.name)
  })

  it('closes the undo toast once another edit happens', async () => {
    const { user, initial } = renderWorkspace()
    const experience = initial.sections.find((section) => section.kind === 'experience')
    const outline = screen.getByRole('navigation', { name: 'CV-innehåll' })
    await user.click(within(outline).getByRole('button', { name: experience!.employers[0].name }))
    await user.click(screen.getByRole('button', { name: /^Ta bort(?! CV)/ }))
    const toast = screen.getByText(/^Tog bort/).closest('.undo-toast') as HTMLElement
    expect(toast).toHaveClass('open')
    await user.type(screen.getByRole('textbox', { name: 'Namn' }), 'x')
    expect(toast).not.toHaveClass('open')
    expect(within(toast).queryByRole('button', { name: 'Ångra' })).toBeNull()
  })

  it('deletes the CV after confirmation and leaves without the unsaved-changes prompt', async () => {
    const { user, router, initial, onDelete } = renderWorkspace()
    await user.type(screen.getByRole('textbox', { name: 'Namn' }), 'x')
    await user.click(screen.getByRole('button', { name: 'Ta bort CV' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Osparade ändringar försvinner också.')
    await user.click(within(dialog).getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/cv'))
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(onDelete.mock.calls[0][0]).toMatchObject({ id: initial.id, revision: initial.revision })
    expect(screen.queryByText('Det finns ändringar som ännu inte är sparade.')).toBeNull()
  })

  it('does not delete when the confirmation is cancelled', async () => {
    const { user, router, onDelete } = renderWorkspace()
    await user.click(screen.getByRole('button', { name: 'Ta bort CV' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Avbryt' }))
    expect(onDelete).not.toHaveBeenCalled()
    expect(router.state.location.pathname).not.toBe('/cv')
  })

  it('shows the failure and stays in the editor when the delete is rejected', async () => {
    const onDelete = vi.fn(async (_document: CvDocument): Promise<void> => { throw new CvStoreError('write') })
    const { user, router } = renderWorkspace(undefined, onDelete)
    await user.click(screen.getByRole('button', { name: 'Ta bort CV' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ta bort' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Ändringen kunde inte sparas')
    expect(router.state.location.pathname).not.toBe('/cv')
    expect(screen.getByRole('button', { name: 'Ta bort CV' })).toBeEnabled()
  })

  it('moves between the three tabs with the arrow, Home and End keys', async () => {
    const { user } = renderWorkspace()
    const tab = (name: string) => screen.getByRole('tab', { name })
    tab('Innehåll').focus()
    await user.keyboard('{ArrowRight}')
    expect(tab('Anpassa')).toHaveAttribute('aria-selected', 'true')
    expect(tab('Anpassa')).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(tab('Design')).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowRight}')
    expect(tab('Innehåll')).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowLeft}')
    expect(tab('Design')).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Home}')
    expect(tab('Innehåll')).toHaveFocus()
    await user.keyboard('{End}')
    expect(tab('Design')).toHaveFocus()
  })

  it('opens the tailor checklist and hides a bullet from it', async () => {
    const { user } = renderWorkspace()
    await user.click(screen.getByRole('tab', { name: 'Anpassa' }))
    const role = screen.getByRole('group', { name: /Staff Software Engineer/ })
    await user.click(within(role).getAllByRole('checkbox')[0])
    expect(within(role).getByText('6 av 7 visas')).toBeInTheDocument()
  })

  it('waits for an in-flight save and deletes at the revision that save produced', async () => {
    let resolveSave!: (value: CvDocument) => void
    const onSave = vi.fn(async (document: CvDocument) => ({ ...document, revision: document.revision + 1 }))
      .mockImplementationOnce(() => new Promise<CvDocument>((resolve) => { resolveSave = resolve }))
    const { user, router, initial, onDelete } = renderWorkspace(onSave)
    await user.type(screen.getByRole('textbox', { name: 'Namn' }), 'x')
    await user.click(screen.getByRole('button', { name: 'Ta bort CV' }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    await user.click(within(dialog).getByRole('button', { name: 'Ta bort' }))
    expect(onDelete).not.toHaveBeenCalled()
    await act(async () => resolveSave({ ...onSave.mock.calls[0][0], revision: initial.revision + 1 }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/cv'))
    expect(onDelete.mock.calls[0][0].revision).toBe(initial.revision + 1)
  })

  it('saves an edit whose autosave was held back by a delete that then failed', async () => {
    let rejectDelete!: (error: unknown) => void
    const onDelete = vi.fn((_document: CvDocument) => new Promise<void>((_resolve, reject) => { rejectDelete = reject }))
    const { user, onSave } = renderWorkspace(undefined, onDelete)
    const name = screen.getByRole('textbox', { name: 'Namn' })
    await user.clear(name)
    await user.type(name, 'Sam')
    await user.click(screen.getByRole('button', { name: 'Ta bort CV' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ta bort' }))
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1))
    // The 550 ms autosave fires while the delete is pending and must not write.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)) })
    expect(onSave).not.toHaveBeenCalled()
    await act(async () => rejectDelete(new CvStoreError('write')))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0].header.name).toBe('Sam')
    await waitFor(() => expect(screen.getByText('Ändringar sparade')).toBeInTheDocument())
  })

  describe('rich text field', () => {
    async function openBullet() {
      const ctx = renderWorkspace()
      await ctx.user.click(screen.getByRole('button', { name: 'Välj punkt i förhandsvisningen' }))
      return { ...ctx, field: screen.getByRole('textbox', { name: 'Text' }) as HTMLTextAreaElement }
    }
    const lastBullet = (onSave: ReturnType<typeof renderWorkspace>['onSave']) => selectedBullet(onSave.mock.calls.at(-1)![0])

    it('parses typed markup into bold and link runs', async () => {
      const { field, onSave } = await openBullet()
      fireEvent.change(field, { target: { value: 'Ledde **X** för [Y](https://y.se)' } })
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(lastBullet(onSave)?.text).toEqual([
        { text: 'Ledde ' }, { text: 'X', bold: true }, { text: ' för ' }, { text: 'Y', href: 'https://y.se' },
      ])
      expect(field).toHaveValue('Ledde **X** för [Y](https://y.se)')
    })

    it('shows an error for an unsafe link and keeps the last valid runs', async () => {
      const { field, onSave, user } = await openBullet()
      fireEvent.change(field, { target: { value: 'Ny text' } })
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      fireEvent.change(field, { target: { value: '[Y](javascript:x)' } })
      expect(screen.getByRole('alert')).toHaveTextContent('Länken måste börja med https://')
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveValue('[Y](javascript:x)')
      await act(() => new Promise((resolve) => setTimeout(resolve, 800)))
      expect(onSave).toHaveBeenCalledTimes(1)
      expect(lastBullet(onSave)?.text).toEqual([{ text: 'Ny text' }])
      await user.click(screen.getByRole('button', { name: 'Fetstil' }))
      expect(field).toHaveFocus()
    })

    it('wraps the selection in bold with the B button and Ctrl+B', async () => {
      const { field, onSave, user } = await openBullet()
      fireEvent.change(field, { target: { value: 'Alpha beta gamma' } })
      field.focus()
      field.setSelectionRange(0, 5)
      await user.click(screen.getByRole('button', { name: 'Fetstil' }))
      expect(field).toHaveValue('**Alpha** beta gamma')
      expect(field).toHaveFocus()
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(lastBullet(onSave)?.text).toEqual([{ text: 'Alpha', bold: true }, { text: ' beta gamma' }])
      field.setSelectionRange(field.value.length - 5, field.value.length)
      fireEvent.keyDown(field, { key: 'b', ctrlKey: true })
      expect(field).toHaveValue('**Alpha** beta **gamma**')
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
      expect(lastBullet(onSave)?.text.at(-1)).toEqual({ text: 'gamma', bold: true })
    })

    it('wraps the selection as a link and puts the caret in the address', async () => {
      const { field, user } = await openBullet()
      fireEvent.change(field, { target: { value: 'Alpha beta' } })
      field.focus()
      field.setSelectionRange(0, 5)
      await user.click(screen.getByRole('button', { name: 'Länk' }))
      expect(field).toHaveValue('[Alpha](https://) beta')
      expect(field.selectionStart).toBe('[Alpha](https://'.length)
    })

    it('does not save when a bullet is only selected', async () => {
      const { onSave } = await openBullet()
      await act(() => new Promise((resolve) => setTimeout(resolve, 800)))
      expect(onSave).not.toHaveBeenCalled()
    })

    it('restores the textarea content on undo', async () => {
      const { field, user } = await openBullet()
      const original = field.value
      fireEvent.change(field, { target: { value: 'Ny text' } })
      await user.click(screen.getByRole('button', { name: 'Ångra' }))
      expect(screen.getByRole('textbox', { name: 'Text' })).toHaveValue(original)
    })
  })
})

describe('CV workspace master comparison', () => {
  function renderCopy(options: { master: CvDocument | null; kind?: 'master' | 'tailored' }) {
    const base = createExampleCv('33333333-3333-4333-8333-333333333333')
    const initial: CvDocument = options.kind === 'master'
      ? { ...base, revision: 1 }
      : { ...cloneCv(options.master ?? base, base.id, 'Kopia till Acme'), revision: 1 }
    const router = createMemoryRouter([{
      path: '/cv/:id',
      element: <CvWorkspace initial={initial} master={options.master} presets={[]} onSave={vi.fn(async (document: CvDocument) => document)}
        onReload={vi.fn()} onSavePreset={vi.fn()} onDelete={vi.fn()} onDeletePreset={vi.fn()} />,
    }], { initialEntries: [`/cv/${initial.id}`] })
    render(<ConfirmProvider><RouterProvider router={router} /></ConfirmProvider>)
    return userEvent.setup()
  }
  const master = (): CvDocument => ({ ...createExampleCv('44444444-4444-4444-8444-444444444444'), title: 'Huvud-CV' })

  it('lists changes against the master and opens a changed item in the content panel', async () => {
    const user = renderCopy({ master: master() })
    await user.click(screen.getByRole('button', { name: 'Jämför med master' }))
    const dialog = await screen.findByRole('dialog', { name: 'Jämför med master' })
    expect(dialog).toHaveTextContent('Inga skillnader mot Huvud-CV.')
    await user.click(within(dialog).getByRole('button', { name: 'Stäng' }))

    // Hide a bullet in the copy through the content panel.
    await user.click(screen.getByRole('button', { name: 'Välj punkt i förhandsvisningen' }))
    const label = document.getElementById('cv-content-heading')?.textContent ?? ''
    await user.click(screen.getByRole('checkbox', { name: 'Dölj punkt' }))

    await user.click(screen.getByRole('button', { name: 'Sidtopp' }))
    expect(document.getElementById('cv-content-heading')).toHaveTextContent('Sidtopp')
    await user.click(screen.getByRole('button', { name: 'Jämför med master' }))
    const reopened = await screen.findByRole('dialog', { name: 'Jämför med master' })
    expect(reopened).toHaveTextContent('1 ändring jämfört med Huvud-CV')
    expect(within(reopened).getByText('Dold')).toBeInTheDocument()
    expect(reopened.textContent).toContain(' › ')

    // Jump from the dialog to the changed bullet in the content panel.
    await user.click(within(reopened).getByRole('button', { name: /Dold/ }))
    expect(screen.queryByRole('dialog', { name: 'Jämför med master' })).toBeNull()
    expect(label).not.toBe('')
    expect(document.getElementById('cv-content-heading')).toHaveTextContent(label)
  })

  it('shows a disabled button with an explanation when the master is gone', () => {
    renderCopy({ master: null })
    expect(screen.getByRole('button', { name: 'Jämför med master' })).toBeDisabled()
    expect(screen.getByText('Mastern finns inte längre')).toBeVisible()
  })

  it('offers no comparison on a master', () => {
    renderCopy({ master: null, kind: 'master' })
    expect(screen.queryByRole('button', { name: 'Jämför med master' })).toBeNull()
    expect(screen.queryByText('Mastern finns inte längre')).toBeNull()
  })
})
