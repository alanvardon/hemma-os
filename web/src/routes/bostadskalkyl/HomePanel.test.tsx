// @vitest-environment jsdom
// The panel goes to the home's name by itself, a moment after it opens.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../../components/LanguageProvider'
import { installNativeDialog } from '../../test/nativeDialog'
import { DEFAULT_INPUTS } from '../../lib/calc'
import HomePanel, { type HomeTarget } from './HomePanel'

let removeDialog = () => {}
beforeEach(() => { removeDialog = installNativeDialog() })
afterEach(() => removeDialog())

const VILLA = { id: 'villa', name: 'Villan', savedAt: '2026-12-01', inputs: DEFAULT_INPUTS }
const open = (target: HomeTarget) => {
  render(<LanguageProvider initial="sv"><HomePanel target={target} scenarios={[]} from="" onAdd={vi.fn()} onSave={vi.fn()} onRename={vi.fn()} onClose={vi.fn()} /></LanguageProvider>)
  return screen.getByRole<HTMLInputElement>('textbox', { name: /namn/i })
}
const later = () => act(() => new Promise((done) => setTimeout(done, 60)))
const marked = (field: HTMLInputElement) => field.value.slice(field.selectionStart!, field.selectionEnd!)

it('goes to the name, with the old one marked so that writing replaces it', async () => {
  const name = open({ key: 1, mode: 'rename', scenario: VILLA })
  await later()
  expect(name).toHaveFocus()
  expect(marked(name)).toBe('Villan')
})

it('does not swallow the first letter of somebody who is already writing', async () => {
  const name = open({ key: 1, mode: 'new' })
  name.focus()
  fireEvent.change(name, { target: { value: 'S' } })
  name.setSelectionRange(1, 1)
  await later()
  expect([name.value, marked(name)]).toEqual(['S', ''])
})
