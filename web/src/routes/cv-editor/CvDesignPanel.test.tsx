// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { ConfirmProvider } from '../../components/useConfirm'
import { describe, expect, it, vi } from 'vitest'
import { NAVY_GOLD, WINE_GOLD, resolveCvIcon, type CvTheme, type CvThemePreset } from '../../lib/cv'
import { createExampleCv } from '../../lib/cv-example'
import { CvStoreError, type SavedCvTheme } from '../../lib/cv-store'
import CvDesignPanel from './CvDesignPanel'
import type { CvPreviewSelection } from './CvPage'

type SavePreset = (preset: CvThemePreset & { revision?: number }) => Promise<SavedCvTheme>
const savePreset: SavePreset = async (preset) => ({ ...preset, revision: (preset.revision ?? 0) + 1 })

function renderDesign({
  initial = createExampleCv(),
  selection = { type: 'header', field: 'name' } as CvPreviewSelection,
  persist = vi.fn(savePreset),
  saved = [] as SavedCvTheme[],
  remove = vi.fn(async (_preset: SavedCvTheme): Promise<void> => undefined),
} = {}) {
  const onChange = vi.fn<(theme: CvTheme) => void>()
  function Harness() {
    const [themes, setThemes] = useState([initial.theme])
    const [presets, setPresets] = useState<SavedCvTheme[]>(saved)
    const document = { ...initial, theme: themes.at(-1)! }
    return <CvDesignPanel
      document={document} selection={selection} presets={presets}
      onChangeTheme={(theme) => {
        onChange(theme)
        setThemes((previous) => [...previous, theme])
      }}
      onSavePreset={async (preset) => {
        const saved = await persist(preset)
        setPresets((previous) => [saved, ...previous.filter((item) => item.id !== saved.id)])
        return saved
      }}
      onDeletePreset={async (preset) => {
        await remove(preset)
        setPresets((previous) => previous.filter((item) => item.id !== preset.id))
      }}
      onUndo={() => setThemes((previous) => previous.slice(0, -1))}
      canUndo={themes.length > 1}
    />
  }
  render(<ConfirmProvider><Harness /></ConfirmProvider>)
  return { user: userEvent.setup(), onChange, persist, remove }
}

describe('CV design controls', () => {
  it('applies a preset as a document snapshot, validates exact color, and supports reset and undo', async () => {
    const { user, onChange, persist } = renderDesign({ selection: { type: 'employer', id: 'employer-1' } })
    const employer = screen.getByRole('textbox', { name: 'Arbetsgivarnas rubriker' })
    expect(employer).toHaveFocus()
    expect(employer).toHaveAccessibleDescription(/alla arbetsgivarrubriker/)
    await user.selectOptions(screen.getByLabelText('Temamall'), 'wine-gold')
    const afterApply = onChange.mock.lastCall?.[0]
    expect(afterApply).toEqual(WINE_GOLD)
    expect(afterApply).not.toBe(WINE_GOLD)
    await user.click(employer)
    fireEvent.change(employer, { target: { value: '#9XYZ' } })
    expect(employer).toBeInvalid()
    expect(onChange).toHaveBeenCalledTimes(1)
    fireEvent.change(employer, { target: { value: '#884B32' } })
    expect(employer).toHaveFocus()
    expect(employer).toBeValid()
    expect(onChange.mock.lastCall?.[0].colors).toEqual({ ...WINE_GOLD.colors, employer: '#884B32' })
    await user.click(screen.getByRole('button', { name: 'Återställ arbetsgivarnas rubriker' }))
    expect(employer).toHaveValue(NAVY_GOLD.colors.employer)
    await user.click(screen.getByRole('button', { name: 'Ångra ändring' }))
    expect(employer).toHaveValue('#884B32')
    expect(persist).not.toHaveBeenCalled()
    expect(WINE_GOLD.colors.employer).toBe(NAVY_GOLD.colors.employer)
  })

  it('matches and unlinks section icons while keeping contacts and their links independent', async () => {
    const initial = createExampleCv()
    const profile = initial.sections.find((item) => item.kind === 'profile')!
    const contacts = initial.sections.find((item) => item.kind === 'contacts')!
    const email = contacts.contacts[0]
    initial.theme.icons[profile.id] = { symbol: 'profile', visible: true, color: '#B35532', inheritEmployer: false }
    const { user, onChange } = renderDesign({ initial, selection: { type: 'icon', id: profile.id } })
    expect(screen.getByRole('combobox', { name: 'Ikonplats' })).toHaveValue(profile.id)
    expect(screen.getByRole('combobox', { name: 'Symbol' })).toHaveFocus()

    await user.click(screen.getByRole('checkbox', { name: 'Matcha sektionsikoner med arbetsgivarnas rubriker' }))
    const linked = onChange.mock.lastCall![0]
    expect(resolveCvIcon(linked, profile).color).toBe(NAVY_GOLD.colors.employer)
    expect(resolveCvIcon(linked, email)).toEqual(resolveCvIcon(initial.theme, email))
    expect(screen.getByRole('textbox', { name: 'Ikonfärg' })).toBeDisabled()

    fireEvent.change(screen.getByRole('textbox', { name: 'Arbetsgivarnas rubriker' }), { target: { value: '#112244' } })
    expect(screen.getByRole('textbox', { name: 'Ikonfärg' })).toHaveValue('#112244')
    await user.click(screen.getByRole('checkbox', { name: 'Använd arbetsgivarnas rubrikfärg' }))
    expect(screen.getByRole('textbox', { name: 'Ikonfärg' })).toHaveValue('#B35532')

    await user.selectOptions(screen.getByLabelText('Ikonplats'), email.id)
    await user.selectOptions(screen.getByLabelText('Symbol'), 'compass')
    await user.click(screen.getByRole('checkbox', { name: 'Visa ikonen' }))
    expect(resolveCvIcon(onChange.mock.lastCall![0], email)).toMatchObject({ symbol: 'compass', visible: false })
    expect(email.href).toBe('mailto:jamie@holm.example')
  })

  it('keeps the explicit preset payload on failed save and only updates a preset after the update action', async () => {
    const persist = vi.fn(savePreset).mockRejectedValueOnce(new CvStoreError('write'))
    const { user } = renderDesign({ persist })
    await user.selectOptions(screen.getByLabelText('Temamall'), 'wine-gold')
    await user.click(screen.getByText('Spara tema', { exact: true }))
    await user.type(screen.getByLabelText('Temanamn'), 'Ansökningstema')
    await user.click(screen.getByRole('button', { name: 'Spara som tema' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Temat kunde inte sparas')
    expect(screen.getByLabelText('Temanamn')).toHaveValue('Ansökningstema')
    const first = persist.mock.calls[0][0]
    await user.click(screen.getByRole('button', { name: 'Försök spara temat igen' }))
    expect(await screen.findByText('Temat Ansökningstema sparades.')).toBeVisible()
    expect(persist.mock.calls[1][0]).toEqual(first)

    fireEvent.change(screen.getByRole('textbox', { name: /^Banner$/ }), { target: { value: '#556611' } })
    expect(persist).toHaveBeenCalledTimes(2)
    await user.click(screen.getByRole('button', { name: 'Uppdatera valt tema' }))
    expect(persist.mock.calls[2][0]).toMatchObject({
      id: first.id, revision: 1, name: 'Ansökningstema', theme: { colors: { banner: '#556611' } },
    })
  })

  it('renames a saved theme without touching its stored design, and offers neither action for built-ins', async () => {
    const stored: SavedCvTheme = { id: 'saved-1', name: 'Mitt tema', theme: structuredClone(WINE_GOLD), revision: 4 }
    const { user, persist, onChange } = renderDesign({ saved: [stored] })
    await user.selectOptions(screen.getByLabelText('Temamall'), 'wine-gold')
    expect(screen.queryByRole('button', { name: 'Byt namn' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ta bort tema' })).toBeNull()

    await user.selectOptions(screen.getByLabelText('Temamall'), 'saved-1')
    fireEvent.change(screen.getByRole('textbox', { name: /^Banner$/ }), { target: { value: '#556611' } })
    expect(onChange).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Byt namn' }))
    const field = screen.getByLabelText('Nytt namn på temat')
    expect(field).toHaveValue('Mitt tema')
    await user.clear(field)
    await user.type(field, '  Nytt namn  ')
    await user.click(screen.getByRole('button', { name: 'Spara' }))
    expect(persist).toHaveBeenCalledTimes(1)
    expect(persist.mock.calls[0][0]).toEqual({ id: 'saved-1', name: 'Nytt namn', theme: WINE_GOLD, revision: 4 })
    expect(await screen.findByRole('button', { name: 'Byt namn' })).toBeVisible()
  })

  it('deletes a saved theme after confirmation and clears the selection; cancel keeps it', async () => {
    const stored: SavedCvTheme = { id: 'saved-1', name: 'Mitt tema', theme: structuredClone(WINE_GOLD), revision: 4 }
    const { user, remove } = renderDesign({ saved: [stored] })
    await user.selectOptions(screen.getByLabelText('Temamall'), 'saved-1')
    await user.click(screen.getByRole('button', { name: 'Ta bort tema' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Avbryt' }))
    expect(remove).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Ta bort tema' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ta bort' }))
    expect(remove).toHaveBeenCalledWith(stored)
    expect(await screen.findByLabelText('Temamall')).toHaveValue('')
    expect(screen.queryByRole('button', { name: 'Ta bort tema' })).toBeNull()
  })

  it('tells the user when deleting a theme fails and keeps it selected', async () => {
    const stored: SavedCvTheme = { id: 'saved-1', name: 'Mitt tema', theme: structuredClone(WINE_GOLD), revision: 4 }
    const remove = vi.fn(async (_preset: SavedCvTheme): Promise<void> => { throw new CvStoreError('write') })
    const { user } = renderDesign({ saved: [stored], remove })
    await user.selectOptions(screen.getByLabelText('Temamall'), 'saved-1')
    await user.click(screen.getByRole('button', { name: 'Ta bort tema' }))
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Ta bort' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Temat kunde inte tas bort')
    expect(screen.getByLabelText('Temamall')).toHaveValue('saved-1')
  })
})
