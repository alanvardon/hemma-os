// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LanguageProvider } from '../../components/LanguageProvider'
import { cloneCv } from '../../lib/cv'
import { createExampleCv } from '../../lib/cv-example'
import CvDiffDialog from './CvDiffDialog'

function renderDialog(lang: 'sv' | 'en') {
  const master = createExampleCv()
  const copy = cloneCv(master, '0c69113e-fe1c-4fce-80f3-dbf1c3c40b0e', master.title)
  copy.header.name = 'Someone Else'
  const section = copy.sections.find((item) => item.kind === 'experience')
  if (section?.kind !== 'experience') throw new Error('missing experience section')
  section.employers[0].roles[0].bullets[0].hidden = true
  render(
    <LanguageProvider initial={lang}>
      <CvDiffDialog master={master} copy={copy} onClose={() => undefined} onSelect={() => undefined} />
    </LanguageProvider>,
  )
}

describe('CvDiffDialog', () => {
  it('renders in Swedish by default', () => {
    renderDialog('sv')
    expect(screen.getByRole('heading', { name: 'Jämför med master' })).toBeTruthy()
    expect(screen.getByText(/2 ändringar jämfört med/)).toBeTruthy()
    expect(screen.getByText('Dold')).toBeTruthy()
    expect(screen.getByText('Namn')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stäng' })).toBeTruthy()
  })

  it('renders every piece of chrome in English', () => {
    renderDialog('en')
    expect(screen.getByRole('heading', { name: 'Compare with master' })).toBeTruthy()
    expect(screen.getByText(/2 changes compared with/)).toBeTruthy()
    expect(screen.getByText('Hidden')).toBeTruthy()
    expect(screen.getByText('Changed')).toBeTruthy()
    expect(screen.getByText('Name')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Page header' })).toBeTruthy()
    expect(screen.queryByText('Stäng')).toBeNull()
  })
})
