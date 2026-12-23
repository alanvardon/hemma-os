// @vitest-environment jsdom
// Plan 202 — the dialog where the household answers whether the bank still
// applies the stricter amortisation requirement to an agreement.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SurchargeDialog from './SurchargeDialog'
import { LanguageProvider } from '../../components/LanguageProvider'
import { PersistenceError } from '../../lib/persistence-error'
import type { Mortgage } from '../../lib/mortgage'

const agreement: Mortgage = {
  id: 'm1', created_at: '2026-01-01', bank_id: 'b1', label: 'Vårt bolån',
  start_date: '2024-03-01', archived: false, end_date: null,
}
const other: Mortgage = { ...agreement, id: 'm2', income_surcharge: false }

function renderDialog({ target = agreement, lang = 'sv' as 'sv' | 'en' } = {}) {
  const onSave = vi.fn<(id: string, value: boolean | null) => Promise<void>>().mockResolvedValue(undefined)
  const onClose = vi.fn()
  const onLateError = vi.fn()
  const view = (a: Mortgage | null) => (
    <LanguageProvider initial={lang}>
      <SurchargeDialog agreement={a} onSave={onSave} onClose={onClose} onLateError={onLateError} />
    </LanguageProvider>
  )
  const { rerender } = render(view(target))
  return { onSave, onClose, onLateError, rerender: (a: Mortgage | null) => rerender(view(a)) }
}

const dialog = () => screen.getByRole('dialog', { name: 'Skärpt amorteringskrav' }) as HTMLDialogElement
const radio = (name: string) => within(dialog()).getByRole('radio', { name })
const save = () => within(dialog()).getByRole('button', { name: 'Spara' })

describe('SurchargeDialog — what it opens on', () => {
  it.each([
    ['true', true, 'Gäller'],
    ['false', false, 'Borttaget'],
    ['null', null, 'Vet inte'],
    ['absent', undefined, 'Vet inte'],
  ] as const)('shows a stored %s as %s', (_name, stored, label) => {
    renderDialog({ target: { ...agreement, ...(stored === undefined ? {} : { income_surcharge: stored }) } })
    expect(radio(label)).toHaveAttribute('aria-checked', 'true')
    expect(within(dialog()).getAllByRole('radio').filter(r => r.getAttribute('aria-checked') === 'true')).toHaveLength(1)
  })

  it('shows the Swedish title, text and choices', () => {
    renderDialog()
    expect(within(dialog()).getByRole('heading', { name: 'Skärpt amorteringskrav' })).toBeInTheDocument()
    expect(dialog().textContent).toContain('Tillägget på 1\u00a0procentenhet för lån över 4,5\u00a0× inkomsten avskaffades för nya lån den 1 april 2026. Äldre lån har kvar det tills banken godkänt en ändring.')
    expect(within(dialog()).getAllByRole('radio').map(r => r.textContent)).toEqual(['Gäller', 'Borttaget', 'Vet inte'])
  })

  it('shows the English title, text and choices', () => {
    renderDialog({ lang: 'en' })
    const d = screen.getByRole('dialog', { name: 'Stricter amortisation requirement' })
    expect(d.textContent).toContain('The extra 1 percentage point for loans above 4.5× income was abolished for new loans on 1 April 2026. Older loans keep it until the bank approves a change.')
    expect(within(d).getAllByRole('radio').map(r => r.textContent)).toEqual(['Applies', 'Removed', 'Not sure'])
    expect(within(d).getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(within(d).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })
})

describe('SurchargeDialog — saving', () => {
  it.each([
    ['Gäller', undefined, true],
    ['Borttaget', undefined, false],
    ['Vet inte', true, null],
  ] as const)('saves %s to the agreement it was opened for, then closes', async (label, stored, value) => {
    const user = userEvent.setup()
    const { onSave, onClose } = renderDialog({ target: { ...agreement, income_surcharge: stored } })
    await user.click(radio(label))
    await user.click(save())
    expect(onSave).toHaveBeenCalledExactlyOnceWith('m1', value)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['absent', undefined],
    ['true', true],
    ['false', false],
  ] as const)('closes without a write when a stored %s is left unchanged', async (_name, stored) => {
    const user = userEvent.setup()
    const { onSave, onClose } = renderDialog({ target: { ...agreement, income_surcharge: stored } })
    await user.click(save())
    expect(onSave).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps the dialog open with the choice and an announced error, and a retry works', async () => {
    const user = userEvent.setup()
    const { onSave, onClose } = renderDialog()
    onSave.mockRejectedValueOnce(new PersistenceError('offline'))
    await user.click(radio('Borttaget'))
    await user.click(save())

    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Ingen anslutning. Ändringen sparades inte i molnet.')
    expect(onClose).not.toHaveBeenCalled()
    expect(dialog().open).toBe(true)
    expect(radio('Borttaget')).toHaveAttribute('aria-checked', 'true')

    await user.click(save())
    expect(onSave).toHaveBeenCalledTimes(2)
    expect(onSave).toHaveBeenLastCalledWith('m1', false)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(within(dialog()).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('disables save while saving, so a double click sends once', async () => {
    const user = userEvent.setup()
    const { onSave } = renderDialog()
    let resolve!: () => void
    onSave.mockReturnValueOnce(new Promise<void>(r => { resolve = r }))
    await user.click(radio('Gäller'))
    await user.dblClick(save())
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(within(dialog()).getByRole('button', { name: 'Sparar…' })).toBeDisabled()
    resolve()
  })

  it('shows the stored answer again after a cancel, not the abandoned choice or old error', async () => {
    const user = userEvent.setup()
    const { onSave, onClose, rerender } = renderDialog()
    onSave.mockRejectedValueOnce(new PersistenceError('offline'))
    await user.click(radio('Gäller'))
    await user.click(save())
    await within(dialog()).findByRole('alert')
    await user.click(within(dialog()).getByRole('button', { name: 'Avbryt' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    rerender(null)
    rerender(agreement)
    expect(radio('Vet inte')).toHaveAttribute('aria-checked', 'true')
    expect(within(dialog()).queryByRole('alert')).not.toBeInTheDocument()
  })

  // Closed while the save is still running: the dialog can no longer show the
  // result, and it may already be open again.
  function pendingSave(onSave: ReturnType<typeof renderDialog>['onSave']) {
    let settle!: { resolve: () => void; reject: (e: unknown) => void }
    onSave.mockReturnValueOnce(new Promise<void>((resolve, reject) => { settle = { resolve, reject } }))
    return () => settle
  }

  it('reports a failure that arrives after the dialog was closed', async () => {
    const user = userEvent.setup()
    const { onSave, onLateError, rerender } = renderDialog()
    const settle = pendingSave(onSave)
    await user.click(radio('Borttaget'))
    await user.click(save())
    rerender(null)
    const failure = new PersistenceError('offline')
    await act(async () => settle().reject(failure))
    expect(onLateError).toHaveBeenCalledExactlyOnceWith(failure)
  })

  it.each(['resolve', 'reject'] as const)('a late %s leaves a reopened dialog alone', async (outcome) => {
    const user = userEvent.setup()
    const { onSave, onClose, rerender } = renderDialog()
    const settle = pendingSave(onSave)
    await user.click(radio('Borttaget'))
    await user.click(save())
    rerender(null)
    rerender(agreement)
    await user.click(radio('Gäller'))
    await act(async () => { if (outcome === 'resolve') settle().resolve(); else settle().reject(new PersistenceError('offline')) })
    expect(onClose).not.toHaveBeenCalled()
    expect(within(dialog()).queryByRole('alert')).not.toBeInTheDocument()
    expect(radio('Gäller')).toHaveAttribute('aria-checked', 'true')
    expect(save()).toBeEnabled()
  })

  it('takes a new agreement only when it is opened for one', () => {
    const { rerender } = renderDialog()
    rerender(null)
    rerender(other)
    expect(radio('Borttaget')).toHaveAttribute('aria-checked', 'true')
  })
})
