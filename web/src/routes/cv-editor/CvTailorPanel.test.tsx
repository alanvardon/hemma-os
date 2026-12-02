// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { CvDocument, CvRole } from '../../lib/cv'
import { createExampleCv } from '../../lib/cv-example'
import type { CvPageData, CvPageItem } from '../../lib/cv-pagination'
import CvTailorPanel from './CvTailorPanel'
import type { CvDraftEdit } from './useCvDraft'

// A column that uses any space holds an overflowed bullet, like a real spill.
function overflowed(): CvPageItem[] {
  const section = createExampleCv().sections.find((item) => item.kind === 'experience')
  if (section?.kind !== 'experience') throw new Error('example CV has no experience section')
  const bullet = section.employers[0].roles[0].bullets[0]
  return [{ kind: 'bullet', section, key: bullet.id, bullet, text: bullet.text }]
}

const page = (number: number, main: number, sidebar = 0): CvPageData => ({
  number, sidebar: sidebar ? overflowed() : [], main: main ? overflowed() : [], fill: { sidebar, main },
})

function roles(document: CvDocument): CvRole[] {
  return document.sections.flatMap((section) => section.kind === 'experience'
    ? section.employers.flatMap((employer) => employer.roles) : [])
}

function setup(document: CvDocument, pages: CvPageData[] | null = [page(1, 1)]) {
  const onEdit = vi.fn<CvDraftEdit>()
  render(<CvTailorPanel document={document} pages={pages} onEdit={onEdit} />)
  // Apply the recorded edit to a clone, the way the draft hook would.
  const applied = () => {
    const clone = structuredClone(document)
    for (const [change] of onEdit.mock.calls) change(clone)
    return clone
  }
  return { onEdit, applied, user: userEvent.setup() }
}

describe('CvTailorPanel', () => {
  it('hides exactly the unchecked bullet', async () => {
    const document = createExampleCv()
    const { user, onEdit, applied } = setup(document)
    const role = screen.getByRole('group', { name: /Staff Software Engineer/ })
    const boxes = within(role).getAllByRole('checkbox')
    expect(boxes).toHaveLength(7)
    await user.click(boxes[1])
    expect(onEdit).toHaveBeenCalledTimes(1)
    const hidden = roles(applied()).flatMap((item) => item.bullets).filter((bullet) => bullet.hidden)
    expect(hidden.map((bullet) => bullet.id)).toEqual(['staff-engineer-bullet-2'])
  })

  it('"Dölj alla" hides every bullet in that role only', async () => {
    const document = createExampleCv()
    const { user, applied } = setup(document)
    const role = screen.getByRole('group', { name: /Staff Software Engineer/ })
    await user.click(within(role).getByRole('button', { name: 'Dölj alla' }))
    const after = roles(applied())
    expect(after[0].bullets.every((bullet) => bullet.hidden)).toBe(true)
    for (const other of after.slice(1)) expect(other.bullets.every((bullet) => !bullet.hidden)).toBe(true)
  })

  it('shows how many bullets of a role are visible and tags hidden ones', () => {
    const document = createExampleCv()
    roles(document)[0].bullets[0].hidden = true
    setup(document)
    const role = screen.getByRole('group', { name: /Staff Software Engineer/ })
    expect(within(role).getByText('6 av 7 visas')).toBeInTheDocument()
    expect(within(role).getByText('Dold')).toBeInTheDocument()
    expect(within(role).getAllByRole('checkbox')[0]).not.toBeChecked()
  })

  it('warns when the last page is mostly empty', () => {
    setup(createExampleCv(), [page(1, 1), page(2, 0.1)])
    expect(screen.getByRole('status')).toHaveTextContent('2 sidor')
    expect(screen.getByText(/Sida 2 används bara till 10 %/)).toHaveTextContent('Dölj några punkter för att få plats på 1 sida.')
  })

  it('points at the overflowing column when hiding bullets cannot help', () => {
    // Only the sidebar spilled, and the example CV keeps its bullets in the main column.
    setup(createExampleCv(), [page(1, 1, 1), page(2, 0, 0.1)])
    const warning = screen.getByText(/Sida 2 används bara till 10 %/)
    expect(warning).toHaveTextContent('Sidokolumnen får inte plats på 1 sida. Korta texten eller flytta en sektion under Innehåll.')
    expect(warning).not.toHaveTextContent('Dölj några punkter')
  })

  it('does not warn when the last page is reasonably full', () => {
    setup(createExampleCv(), [page(1, 1), page(2, 0.5)])
    expect(screen.queryByText(/används bara till/)).not.toBeInTheDocument()
  })

  it('shows the page count', () => {
    setup(createExampleCv(), [page(1, 1)])
    expect(screen.getByRole('status')).toHaveTextContent('1 sida')
  })

  it('shows a calculating state while pages are unknown', () => {
    setup(createExampleCv(), null)
    expect(screen.getByRole('status')).toHaveTextContent('Beräknar sidor…')
  })

  it('shows the copy tip on a master only', () => {
    setup(createExampleCv())
    expect(screen.getByText(/skapa en anpassad kopia innan du döljer/)).toBeInTheDocument()
  })

  it('omits the copy tip on a tailored copy', () => {
    setup({ ...createExampleCv(), kind: 'tailored' })
    expect(screen.queryByText(/skapa en anpassad kopia innan du döljer/)).not.toBeInTheDocument()
  })

  it('shows an empty state without an experience section', () => {
    const document = createExampleCv()
    document.sections = document.sections.filter((section) => section.kind !== 'experience')
    setup(document)
    expect(screen.getByText('Lägg till arbetslivserfarenhet under Innehåll för att välja punkter här.')).toBeInTheDocument()
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  })
})
