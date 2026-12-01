import { describe, expect, it } from 'vitest'
import { cloneCv, cvToJson, decodeCv, decodeCvTheme, NAVY_GOLD, resolveCvIcon, safeCvHref, visibleCv, WINE_GOLD } from './cv'
import { createExampleCv } from './cv-example'

describe('CV document model', () => {
  it('round-trips the example with nine ordered roles and 24 bullets', () => {
    const cv = createExampleCv()
    const experience = cv.sections.find(section => section.kind === 'experience')
    const roles = cv.sections.flatMap(section => section.kind === 'experience'
      ? section.employers.flatMap(employer => employer.roles)
      : [])
    const earlier = cv.sections.find(section => section.kind === 'earlier')
    expect(roles).toHaveLength(5)
    expect(earlier?.entries).toHaveLength(4)
    expect(roles.flatMap(role => role.bullets)).toHaveLength(24)
    expect(experience?.employers[0].roles).toHaveLength(2)
    expect(roles[0].bullets[0].text.some(run => run.bold)).toBe(true)
    expect(earlier?.pageBreakBefore).toBe(true)
    expect(decodeCv(JSON.parse(JSON.stringify(cv)))).toEqual(cv)
  })

  it('clones with separate content, visibility, layout and theme snapshots', () => {
    const master = createExampleCv()
    const original = structuredClone(master)
    master.revision = 3
    const tailored = cloneCv(master, 'application-1', 'Application')
    const section = tailored.sections.find(section => section.kind === 'experience')!
    const role = section.employers[0].roles[0]
    role.dates = '2020–2025'
    role.bullets[0].hidden = true
    role.bullets[0].text[0].text = 'Tailored wording'
    role.bullets.reverse()
    tailored.theme.colors.banner = WINE_GOLD.colors.banner
    tailored.layout.zoom = 1.25

    expect(tailored).toMatchObject({ id: 'application-1', kind: 'tailored', sourceId: master.id, revision: 0 })
    expect(master).toEqual({ ...original, revision: 3 })
    expect(visibleCv(tailored).sections.find(section => section.kind === 'experience')?.employers[0].roles[0].bullets)
      .toEqual(role.bullets.filter(bullet => !bullet.hidden))
    expect(decodeCv(tailored)).toEqual(tailored)
    expect(role.bullets.some(bullet => bullet.hidden)).toBe(true)
  })

  it('defaults missing fields while preserving valid legacy text, links and emphasis', () => {
    const cv = createExampleCv()
    const legacy = { ...cv, schemaVersion: undefined, revision: undefined, theme: { colors: { banner: '#123456' } }, layout: undefined }
    const experience = legacy.sections.find(section => section.kind === 'experience')!
    Reflect.deleteProperty(experience.employers[0].roles[0].bullets[0], 'hidden')
    const decoded = decodeCv(legacy)

    expect(decoded?.theme.colors.banner).toBe('#123456')
    expect(decoded?.theme.colors.employer).toBe(NAVY_GOLD.colors.employer)
    expect(decoded?.schemaVersion).toBe(1)
    expect(decoded?.revision).toBe(0)
    expect(decoded?.layout.zoom).toBe(1)
    expect(decoded?.sections).toEqual(createExampleCv().sections)
    expect(decodeCv(decoded)).toEqual(decoded)
  })

  it('rejects unsupported versions and malformed or duplicate content identities', () => {
    const cv = createExampleCv()
    expect(decodeCv({ ...cv, schemaVersion: 99 })).toBeNull()
    expect(decodeCv({ ...cv, sections: [...cv.sections, cv.sections[0]] })).toBeNull()
    expect(decodeCv({ ...cv, sections: [{ ...cv.sections[0], paragraphs: [false] }] })).toBeNull()
    expect(decodeCv({ ...cv, revision: '1' })).toBeNull()
    expect(decodeCv({ ...cv, revision: null })).toBeNull()
    const experience = cv.sections.find(section => section.kind === 'experience')!
    Object.assign(experience.employers[0].roles[0].bullets[0], { hidden: 'true' })
    expect(decodeCv(cv)).toBeNull()
  })

  it('keeps contact destinations independent from custom icons', () => {
    const cv = createExampleCv()
    const contact = cv.sections.find(section => section.kind === 'contacts')!.contacts[0]
    const href = contact.href
    cv.theme.icons[contact.id] = { symbol: 'link', visible: false, color: '#124578', inheritEmployer: false }
    expect(resolveCvIcon(cv.theme, contact)).toMatchObject({ symbol: 'link', visible: false })
    expect(contact.href).toBe(href)
    expect(decodeCv(cv)?.sections).toEqual(cv.sections)
  })

  it('follows employer colour only for linked icon slots', () => {
    const cv = createExampleCv()
    const section = cv.sections.find(section => section.kind === 'profile')!
    const contact = cv.sections.find(section => section.kind === 'contacts')!.contacts[0]
    const contactColor = resolveCvIcon(cv.theme, contact).color
    cv.theme.matchSectionIcons = true
    cv.theme.colors.employer = '#AB1234'

    expect(resolveCvIcon(cv.theme, section).color).toBe('#AB1234')
    expect(resolveCvIcon(cv.theme, contact).color).toBe(contactColor)
    cv.theme.icons[section.id] = { ...resolveCvIcon(cv.theme, section), inheritEmployer: false, color: '#458912' }
    cv.theme.colors.employer = '#3546AB'
    expect(resolveCvIcon(cv.theme, section).color).toBe('#458912')
  })

  it('defaults invalid persisted theme settings and preserves supported values', () => {
    expect(decodeCvTheme({
      fontFamily: 'hostile; url(fake.example)',
      sidebarWidth: -1,
      bodySize: 12.5,
      colors: { body: 'inherit', banner: '#123456' },
      icons: { 'broken-slot': { symbol: 'unknown' }, 'valid-slot': { symbol: 'briefcase', color: '#173355', visible: true, inheritEmployer: true } },
    })).toEqual({
      ...NAVY_GOLD,
      bodySize: 12.5,
      colors: { ...NAVY_GOLD.colors, banner: '#123456' },
      icons: { 'valid-slot': { symbol: 'briefcase', color: '#173355', visible: true, inheritEmployer: true } },
    })
  })

  it('permits document links with ordinary destinations and filters executable links', () => {
    expect(safeCvHref('https://portfolio.example/alex?a=1&b=2')).toBe('https://portfolio.example/alex?a=1&b=2')
    expect(safeCvHref('mailto:alex@portfolio.example')).toBe('mailto:alex@portfolio.example')
    expect(safeCvHref('tel:+46700000123')).toBe('tel:+46700000123')
    for (const href of ['JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,test', '/relative', 'mailto:', 'https://']) {
      expect(safeCvHref(href)).toBeUndefined()
    }
  })
})

describe('CV JSON export', () => {
  function withHiddenBullet() {
    const doc = { ...createExampleCv(), revision: 7 }
    const section = doc.sections.find(s => s.kind === 'experience')!
    section.employers[0].roles[0].bullets[0].hidden = true
    return doc
  }

  it('round-trips losslessly, keeps hidden bullets and drops the revision', () => {
    const doc = withHiddenBullet()
    const json = cvToJson(doc)
    expect(JSON.parse(json)).not.toHaveProperty('revision')
    const decoded = decodeCv(JSON.parse(json))
    expect(decoded).toEqual({ ...doc, revision: 0 })
    const section = decoded!.sections.find(s => s.kind === 'experience')!
    expect(section.employers[0].roles[0].bullets[0].hidden).toBe(true)
  })

  it('refuses to export a document that fails decoding', () => {
    const doc = createExampleCv()
    doc.sections[1].id = doc.sections[0].id
    expect(decodeCv(JSON.parse(JSON.stringify(doc)))).toBeNull()
    expect(() => cvToJson(doc)).toThrow('Cannot export an invalid CV')
  })
})
