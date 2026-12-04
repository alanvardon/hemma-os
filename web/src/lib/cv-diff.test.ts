import { describe, expect, it } from 'vitest'
import { cloneCv, type CvDocument, type CvSection } from './cv'
import { diffCv } from './cv-diff'
import { createExampleCv } from './cv-example'

const COPY_ID = '0c69113e-fe1c-4fce-80f3-dbf1c3c40b0e'

function setup() {
  const master = createExampleCv()
  const copy = cloneCv(master, COPY_ID, master.title)
  return { master, copy }
}

function experience(doc: CvDocument, id = 'engineering-experience') {
  const section = doc.sections.find((item) => item.id === id)
  if (section?.kind !== 'experience') throw new Error('missing experience section')
  return section
}

describe('diffCv', () => {
  it('reports nothing for an identical clone', () => {
    const { master, copy } = setup()
    expect(diffCv(master, copy)).toEqual([])
  })

  it('ignores a different document title, theme, layout and revision', () => {
    const { master, copy } = setup()
    copy.title = 'Tailored for Acme'
    copy.theme.fontFamily = 'Georgia'
    copy.layout.zoom = 1.5
    copy.revision = 7
    expect(diffCv(master, copy)).toEqual([])
  })

  it('reports one hidden change for a hidden bullet, with a breadcrumb path', () => {
    const { master, copy } = setup()
    const role = experience(copy).employers[0].roles[0]
    role.bullets[1].hidden = true
    expect(diffCv(master, copy)).toEqual([{
      type: 'hidden',
      path: ['Engineering experience', 'Tern Harbor Labs', 'Staff Software Engineer'],
      label: role.bullets[1].text.map((run) => run.text).join(''),
      id: role.bullets[1].id,
    }])
  })

  it('reports shown when the copy unhides a bullet the master hides', () => {
    const { master, copy } = setup()
    experience(master).employers[0].roles[0].bullets[0].hidden = true
    expect(diffCv(master, copy).map((change) => change.type)).toEqual(['shown'])
  })

  it('reports an edited role title with only that field', () => {
    const { master, copy } = setup()
    experience(copy).employers[0].roles[0].title = 'Principal Engineer'
    expect(diffCv(master, copy)).toEqual([{
      type: 'edited',
      path: ['Engineering experience', 'Tern Harbor Labs'],
      label: 'Principal Engineer',
      id: 'staff-engineer',
      fields: ['title'],
    }])
  })

  it('reports a bullet text edit and a hide flip as two changes', () => {
    const { master, copy } = setup()
    const bullet = experience(copy).employers[0].roles[0].bullets[2]
    bullet.text = [{ text: 'Rewritten' }]
    bullet.hidden = true
    const result = diffCv(master, copy)
    expect(result.map((change) => change.type)).toEqual(['edited', 'hidden'])
    expect(result[0]).toMatchObject({ fields: ['text'], label: 'Rewritten' })
  })

  it('reports one removed change when the copy lacks an employer, not one per child', () => {
    const { master, copy } = setup()
    experience(copy).employers.splice(0, 1)
    expect(diffCv(master, copy)).toEqual([{
      type: 'removed',
      path: ['Engineering experience'],
      label: 'Tern Harbor Labs',
      id: 'tern-harbor',
    }])
  })

  it('reports one added change for a new bullet', () => {
    const { master, copy } = setup()
    const role = experience(copy).employers[0].roles[1]
    role.bullets.push({ id: 'new-bullet', text: [{ text: 'Brand new' }], hidden: false })
    expect(diffCv(master, copy)).toEqual([{
      type: 'added',
      path: ['Engineering experience', 'Tern Harbor Labs', 'Senior Software Engineer'],
      label: 'Brand new',
      id: 'new-bullet',
    }])
  })

  it('does not treat reordering as a change', () => {
    const { master, copy } = setup()
    experience(copy).employers[0].roles[0].bullets.reverse()
    experience(copy).employers[0].roles.reverse()
    copy.sections.reverse()
    expect(diffCv(master, copy)).toEqual([])
  })

  it('reports a header name change on the document itself', () => {
    const { master, copy } = setup()
    copy.header.name = 'Alex Berg'
    expect(diffCv(master, copy)).toEqual([{
      type: 'edited', path: [], label: 'Sidtopp', id: 'header', fields: ['name'],
    }])
  })

  it('reports header name and title together as one change', () => {
    const { master, copy } = setup()
    copy.header = { name: 'Alex Berg', title: 'Designer' }
    expect(diffCv(master, copy)).toEqual([{
      type: 'edited', path: [], label: 'Sidtopp', id: 'header', fields: ['name', 'title'],
    }])
  })

  it('does not report equivalent run splits of the same rich text', () => {
    const { master, copy } = setup()
    const bullet = experience(copy).employers[0].roles[0].bullets[0]
    const [first, ...rest] = bullet.text
    bullet.text = [
      { text: first.text.slice(0, 5), bold: first.bold },
      { text: first.text.slice(5), bold: first.bold },
      { text: '' },
      ...rest,
    ]
    expect(diffCv(master, copy)).toEqual([])
  })

  it('reports changed rich text styling', () => {
    const { master, copy } = setup()
    const bullet = experience(copy).employers[0].roles[0].bullets[1]
    bullet.text = bullet.text.map((run) => ({ ...run, bold: true }))
    expect(diffCv(master, copy).map((change) => change.type)).toEqual(['edited'])
  })

  it('describes how the copy differs: master-only sections are removed', () => {
    const { master, copy } = setup()
    copy.sections.splice(copy.sections.findIndex((section) => section.id === 'education'), 1)
    expect(diffCv(master, copy)).toEqual([{ type: 'removed', path: [], label: 'Education', id: 'education' }])
  })

  it('reports section fields and entry fields', () => {
    const { master, copy } = setup()
    const education = copy.sections.find((section): section is Extract<CvSection, { kind: 'education' }> => section.id === 'education')!
    education.heading = 'Studies'
    education.column = education.column === 'main' ? 'sidebar' : 'main'
    education.entries[0].dates = '1999'
    expect(diffCv(master, copy)).toEqual([
      { type: 'edited', path: [], label: 'Studies', id: 'education', fields: ['heading', 'column'] },
      { type: 'edited', path: ['Studies'], label: education.entries[0].heading, id: education.entries[0].id, fields: ['dates'] },
    ])
  })

  it('keeps output deterministic and places removed items by master position', () => {
    const { master, copy } = setup()
    experience(copy, 'analytics-experience').employers.splice(1, 1)
    experience(copy).employers[0].roles[0].title = 'Changed'
    const first = diffCv(master, copy)
    expect(first.map((change) => change.type)).toEqual(['edited', 'removed'])
    expect(diffCv(master, copy)).toEqual(first)
  })

  it('does not mutate its inputs', () => {
    const { master, copy } = setup()
    copy.header.name = 'Alex Berg'
    const before = structuredClone({ master, copy })
    diffCv(master, copy)
    expect({ master, copy }).toEqual(before)
  })

  it('labels untitled items and the page header in the requested language', () => {
    const { master, copy } = setup()
    copy.header.name = 'Someone Else'
    const role = experience(copy).employers[0].roles[0]
    role.bullets[0].text = [{ text: '' }]
    role.bullets[0].hidden = true
    const sv = diffCv(master, copy)
    const en = diffCv(master, copy, 'en')
    expect(sv[0]).toMatchObject({ type: 'edited', label: 'Sidtopp', id: 'header' })
    expect(en[0]).toMatchObject({ type: 'edited', label: 'Page header', id: 'header' })
    expect(sv.map((change) => change.label)).toContain('Punkt')
    expect(en.map((change) => change.label)).toContain('Bullet')
    expect(en.map((change) => change.type)).toEqual(sv.map((change) => change.type))
  })
})
