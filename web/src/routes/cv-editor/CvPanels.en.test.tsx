// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../../components/LanguageProvider'
import { ConfirmProvider } from '../../components/useConfirm'
import { createExampleCv } from '../../lib/cv-example'
import { newCv } from '../CvEditor'
import CvContentPanel from './CvContentPanel'
import { makeCvSection } from './cv-content'
import { m } from './messages'
import CvDesignPanel from './CvDesignPanel'
import CvExportActions from './CvExportActions'
import CvTailorPanel from './CvTailorPanel'

vi.mock('../../lib/supabase', () => ({ supabase: {} }))

const cv = createExampleCv()
const noop = () => undefined
const en = (node: React.ReactNode) => render(
  <MemoryRouter><LanguageProvider initial="en"><ConfirmProvider>{node}</ConfirmProvider></LanguageProvider></MemoryRouter>,
)

describe('CV editor panels in English', () => {
  it('translates the content panel but keeps the CV text', () => {
    en(<CvContentPanel document={cv} selection={{ type: 'header', field: 'name' }} onSelect={noop} onEdit={noop} onStyle={noop} onDeleted={noop} />)
    expect(screen.getByLabelText('Job title')).toBeTruthy()
    expect(screen.getByRole('navigation', { name: 'CV content' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Choose content' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add section' })).toBeTruthy()
    expect(screen.getByLabelText('New section')).toHaveTextContent('Work experience')
    expect(screen.queryByText('Lägg till sektion')).toBeNull()
  })

  it('translates the rich text help and the item actions', () => {
    const section = cv.sections.find((item) => item.kind === 'profile')!
    const paragraph = section.kind === 'profile' ? section.paragraphs[0] : null
    en(<CvContentPanel document={cv} selection={{ type: 'paragraph', id: paragraph!.id }} onSelect={noop} onEdit={noop} onStyle={noop} onDeleted={noop} />)
    expect(screen.getByRole('button', { name: 'Bold' })).toBeTruthy()
    expect(screen.getByText('**bold**')).toBeTruthy()
    expect(screen.getByText('[link text](https://…)')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Move up' })).toBeTruthy()
  })

  it('translates the tailor panel', () => {
    en(<CvTailorPanel document={cv} pages={null} onEdit={noop} />)
    expect(screen.getByText('Calculating pages…')).toBeTruthy()
    expect(screen.getByText(/Tip: create a tailored copy/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Show all' }).length).toBeGreaterThan(0)
  })

  it('translates the design panel', () => {
    en(<CvDesignPanel document={cv} presets={[]} selection={{ type: 'header', field: 'name' }} onChangeTheme={noop}
      onSavePreset={async () => { throw new Error('unused') }} onDeletePreset={async () => undefined} onUndo={noop} canUndo={false} />)
    const panel = screen.getByRole('heading', { name: 'Document design' }).closest('.cv-design-panel') as HTMLElement
    expect(within(panel).getByText('Colours')).toBeTruthy()
    expect(within(panel).getByText('Typography and dimensions')).toBeTruthy()
    expect(within(panel).getByLabelText('Theme template')).toBeTruthy()
    expect(within(panel).getAllByRole('button', { name: /^Reset / }).length).toBeGreaterThan(0)
  })

  it('translates the export buttons', () => {
    en(<CvExportActions document={cv} pages={null} />)
    expect(screen.getByRole('button', { name: 'Download Word' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Export JSON' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Print / save PDF' })).toBeTruthy()
  })
})

describe('new CV defaults follow the current language', () => {
  it('makeCvSection uses the language for the heading and leaves Swedish as the default', () => {
    expect(makeCvSection('experience').heading).toBe('Arbetslivserfarenhet')
    expect(makeCvSection('experience', 'sv').heading).toBe('Arbetslivserfarenhet')
    expect(makeCvSection('experience', 'en').heading).toBe('Work experience')
  })

  it('names a new document and a copy in the current language without renaming stored ones', () => {
    expect(newCv().title).toBe('Nytt CV')
    expect(newCv(m.en.library.newCv).title).toBe('New CV')
    expect(m.sv.library.importedTitle).toBe('Importerat CV')
    expect(m.en.library.importedTitle).toBe('Imported CV')
    expect(`Mitt CV${m.sv.copyDialog.suffix}`).toBe('Mitt CV – kopia')
    expect(`Mitt CV${m.en.copyDialog.suffix}`).toBe('Mitt CV – copy')
  })

  it('adds a section with the English heading but keeps existing headings', () => {
    const edits: ((draft: typeof cv) => void)[] = []
    en(<CvContentPanel document={cv} selection={{ type: 'header', field: 'name' }} onSelect={noop}
      onEdit={(change) => { edits.push(change) }} onStyle={noop} onDeleted={noop} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add section' }))
    const draft = structuredClone(cv)
    edits[0](draft)
    expect(draft.sections.at(-1)?.heading).toBe('Profile')
    expect(draft.sections.slice(0, cv.sections.length)).toEqual(cv.sections)
  })
})
