// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeCv } from '../../lib/cv'
import { createExampleCv } from '../../lib/cv-example'
import CvExportActions from './CvExportActions'

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
})

describe('CV JSON export button', () => {
  it('downloads the current draft as <title>.json even before pagination', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:cv')
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toMatch(/\.json$/)
    })
    const cv = createExampleCv()
    render(<CvExportActions document={cv} pages={null} />)

    await userEvent.setup().click(screen.getByRole('button', { name: 'Exportera JSON' }))

    expect(click).toHaveBeenCalledTimes(1)
    const blob = createObjectURL.mock.calls[0][0]
    expect(blob.type).toBe('application/json')
    expect(decodeCv(JSON.parse(await blob.text()))).toEqual({ ...cv, revision: 0 })
  })

  it('shows a Swedish alert when the download fails', async () => {
    Object.assign(URL, {
      createObjectURL: () => { throw new Error('no blob urls') },
      revokeObjectURL: vi.fn(),
    })
    render(<CvExportActions document={createExampleCv()} pages={null} />)

    await userEvent.setup().click(screen.getByRole('button', { name: 'Exportera JSON' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Kunde inte exportera CV:t. Försök igen.')
  })
})
