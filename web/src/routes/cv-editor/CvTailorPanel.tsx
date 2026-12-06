import { AlertTriangle } from 'lucide-react'
import { useMessages } from '../../components/LanguageProvider'
import type { CvBullet, CvDocument, CvRole } from '../../lib/cv'
import { cvSpill, cvSpillHasVisibleBullets, type CvPageData, type CvSpill } from '../../lib/cv-pagination'
import type { Messages } from '../../lib/i18n/lang'
import type { CvDraftEdit } from './useCvDraft'
import { m } from './messages'

interface CvTailorPanelProps {
  document: CvDocument
  pages: CvPageData[] | null
  onEdit: CvDraftEdit
}

const bulletText = (bullet: CvBullet) => bullet.text.map((run) => run.text).join('')

function spillMessage(document: CvDocument, spill: CvSpill, t: Messages<typeof m.sv>['tailor']) {
  const used = t.used(spill.page, Math.round(spill.fill * 100))
  const target = spill.page - 1
  if (cvSpillHasVisibleBullets(document.sections, spill)) return `${used} ${t.hideSome(target)}`
  // Hiding bullets cannot help here, so point at the column that overflows instead.
  const where = spill.columns.length > 1 ? 'all' : spill.columns[0] === 'sidebar' ? 'sidebar' : 'main'
  return `${used} ${t.overflow(where, target)}`
}

function findRole(draft: CvDocument, roleId: string): CvRole | undefined {
  for (const section of draft.sections) {
    if (section.kind !== 'experience') continue
    for (const employer of section.employers) {
      const role = employer.roles.find((item) => item.id === roleId)
      if (role) return role
    }
  }
  return undefined
}

export default function CvTailorPanel({ document, pages, onEdit }: CvTailorPanelProps) {
  const t = useMessages(m).tailor
  const spill = pages ? cvSpill(pages) : null
  const sections = document.sections.filter((section) => section.kind === 'experience')

  function setBullet(roleId: string, bulletId: string, hidden: boolean) {
    onEdit((draft) => {
      const bullet = findRole(draft, roleId)?.bullets.find((item) => item.id === bulletId)
      if (bullet) bullet.hidden = hidden
    })
  }

  function setAll(roleId: string, hidden: boolean) {
    onEdit((draft) => {
      for (const bullet of findRole(draft, roleId)?.bullets ?? []) bullet.hidden = hidden
    })
  }

  return (
    <div className="cv-tailor-panel">
      <div className="cv-tailor-summary" role="status" aria-live="polite">
        <p className="cv-tailor-pages">{pages ? t.pages(pages.length) : t.measuring}</p>
        {spill && (
          <p className="cv-tailor-spill">
            <AlertTriangle size={16} aria-hidden />
            <span>{spillMessage(document, spill, t)}</span>
          </p>
        )}
      </div>
      {document.kind === 'master' && (
        <p className="cv-tailor-tip">{t.tip}</p>
      )}
      {sections.length === 0 && (
        <p className="cv-tailor-empty">{t.empty}</p>
      )}
      {sections.map((section) => section.kind === 'experience' && (
        <section key={section.id} className="cv-tailor-section" aria-labelledby={`cv-tailor-${section.id}`}>
          <h3 id={`cv-tailor-${section.id}`}>{section.heading}</h3>
          {section.employers.map((employer) => (
            <div key={employer.id} className="cv-tailor-section">
              <h4 className="cv-tailor-employer">{employer.name}</h4>
              {employer.roles.map((role) => {
                const shown = role.bullets.filter((bullet) => !bullet.hidden).length
                return (
                  <fieldset key={role.id} className="cv-tailor-role">
                    <legend>{role.title}{role.dates && <span className="cv-tailor-dates"> · {role.dates}</span>}</legend>
                    <div className="cv-tailor-role-bar">
                      <span className="cv-tailor-count">{t.shown(shown, role.bullets.length)}</span>
                      <span className="cv-actions">
                        <button type="button" className="btn btn-ghost" disabled={shown === role.bullets.length}
                          onClick={() => setAll(role.id, false)}>{t.showAll}</button>
                        <button type="button" className="btn btn-ghost" disabled={shown === 0}
                          onClick={() => setAll(role.id, true)}>{t.hideAll}</button>
                      </span>
                    </div>
                    <ul className="cv-tailor-bullets">
                      {role.bullets.map((bullet) => (
                        <li key={bullet.id}>
                          <label className="cv-tailor-bullet" data-hidden={bullet.hidden}>
                            <input type="checkbox" checked={!bullet.hidden}
                              onChange={(event) => setBullet(role.id, bullet.id, !event.currentTarget.checked)} />
                            <span className="cv-tailor-bullet-text">{bulletText(bullet) || t.emptyBullet}</span>
                            {bullet.hidden && <small>{t.hidden}</small>}
                          </label>
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                )
              })}
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
