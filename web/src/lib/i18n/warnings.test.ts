// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { errorsFor } from './errors'
import { PERSISTENCE_ERROR_EVENT, reportPersistenceError, reportPersistenceWarning } from '../persistence-error'

function capture(run: () => void): string {
  let message = ''
  const on = (e: Event) => { message = (e as CustomEvent<{ message: string }>).detail.message }
  window.addEventListener(PERSISTENCE_ERROR_EVENT, on)
  try { run() } finally { window.removeEventListener(PERSISTENCE_ERROR_EVENT, on) }
  return message
}

describe('persistence warnings are bilingual', () => {
  afterEach(() => { document.documentElement.lang = '' })
  const sv = errorsFor('sv').warnings
  const en = errorsFor('en').warnings

  it('reportPersistenceError follows <html lang>', () => {
    expect(capture(() => reportPersistenceError({ status: 401 }))).toBe('Din session har gått ut. Logga in igen.')
    document.documentElement.lang = 'en'
    expect(capture(() => reportPersistenceError({ status: 401 }))).toBe('Your session has expired. Sign in again.')
  })

  it('reportPersistenceWarning resolves the builder in the document language', () => {
    expect(capture(() => reportPersistenceWarning((w) => w.emailStatus))).toBe('Kunde inte läsa mejlstatus för månaderna.')
    document.documentElement.lang = 'en'
    expect(capture(() => reportPersistenceWarning((w) => w.emailStatus))).toBe('Couldn’t read the email status for the months.')
  })

  it('mortgage / month-end', () => {
    expect(sv.mortgage('cloud')).toBe('Några sparade bolåneuppgifter kunde inte läsas från molnet. Övriga sparade uppgifter finns kvar.')
    expect(en.mortgage('cache')).toBe('Some saved mortgage data couldn’t be read from the cache. Your other saved data is kept.')
    expect(sv.monthEnd('cache')).toBe('Några sparade månadsavslut kunde inte läsas från cachen. Övriga sparade uppgifter finns kvar.')
    expect(en.monthEnd('backup')).toContain('from the backup')
  })

  it('rejected records with plurals', () => {
    expect(sv.rejected('scenariosBackup', 1)).toBe('Några sparade scenarier från säkerhetskopian kunde inte läsas (1 post). Övriga sparade uppgifter finns kvar.')
    expect(sv.rejected('salary', 2)).toBe('Några sparade löneunderlag kunde inte läsas (2 poster). Övriga sparade uppgifter finns kvar.')
    expect(en.rejected('preferences', 1)).toBe('Some saved settings couldn’t be read (1 record). Your other saved data is kept.')
    expect(en.rejected('driftYearly', 3)).toContain('(3 records)')
  })

  it('tool-store and salary drafts', () => {
    expect(sv.toolInvalid('konsultkalkyl', 'backup')).toBe('Sparade uppgifter för Konsultkalkyl kunde inte läsas från säkerhetskopian. Övriga sparade uppgifter finns kvar.')
    expect(en.toolInvalid('konsultkalkyl', 'cloud')).toBe('Saved data for Contractor calculator couldn’t be read from the cloud. Your other saved data is kept.')
    expect(sv.drafts('all')).toContain('försök igen senare')
    expect(sv.drafts('month')).not.toMatch(/Couldn/)
    expect(en.drafts('all')).toContain('try again later')
    expect(en.drafts('month')).toContain('showing the usual prefill')
  })
})
