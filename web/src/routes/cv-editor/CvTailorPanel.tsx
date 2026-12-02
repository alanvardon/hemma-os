import { AlertTriangle } from 'lucide-react'
import type { CvBullet, CvDocument, CvRole } from '../../lib/cv'
import { cvSpill, cvSpillHasVisibleBullets, type CvPageData, type CvSpill } from '../../lib/cv-pagination'
import type { CvDraftEdit } from './useCvDraft'

interface CvTailorPanelProps {
  document: CvDocument
  pages: CvPageData[] | null
  onEdit: CvDraftEdit
}

const pageWord = (count: number) => (count === 1 ? 'sida' : 'sidor')
const bulletText = (bullet: CvBullet) => bullet.text.map((run) => run.text).join('')

function spillMessage(document: CvDocument, spill: CvSpill) {
  const used = `Sida ${spill.page} används bara till ${Math.round(spill.fill * 100)} %.`
  const target = `${spill.page - 1} ${pageWord(spill.page - 1)}`
  if (cvSpillHasVisibleBullets(document.sections, spill)) return `${used} Dölj några punkter för att få plats på ${target}.`
  // Hiding bullets cannot help here, so point at the column that overflows instead.
  const where = spill.columns.length > 1 ? 'Innehållet' : spill.columns[0] === 'sidebar' ? 'Sidokolumnen' : 'Huvudkolumnen'
  return `${used} ${where} får inte plats på ${target}. Korta texten eller flytta en sektion under Innehåll.`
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
        <p className="cv-tailor-pages">{pages ? `${pages.length} ${pageWord(pages.length)}` : 'Beräknar sidor…'}</p>
        {spill && (
          <p className="cv-tailor-spill">
            <AlertTriangle size={16} aria-hidden />
            <span>{spillMessage(document, spill)}</span>
          </p>
        )}
      </div>
      {document.kind === 'master' && (
        <p className="cv-tailor-tip">Tips: skapa en anpassad kopia innan du döljer punkter för en ansökan.</p>
      )}
      {sections.length === 0 && (
        <p className="cv-tailor-empty">Lägg till arbetslivserfarenhet under Innehåll för att välja punkter här.</p>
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
                      <span className="cv-tailor-count">{shown} av {role.bullets.length} visas</span>
                      <span className="cv-actions">
                        <button type="button" className="btn btn-ghost" disabled={shown === role.bullets.length}
                          onClick={() => setAll(role.id, false)}>Visa alla</button>
                        <button type="button" className="btn btn-ghost" disabled={shown === 0}
                          onClick={() => setAll(role.id, true)}>Dölj alla</button>
                      </span>
                    </div>
                    <ul className="cv-tailor-bullets">
                      {role.bullets.map((bullet) => (
                        <li key={bullet.id}>
                          <label className="cv-tailor-bullet" data-hidden={bullet.hidden}>
                            <input type="checkbox" checked={!bullet.hidden}
                              onChange={(event) => setBullet(role.id, bullet.id, !event.currentTarget.checked)} />
                            <span className="cv-tailor-bullet-text">{bulletText(bullet) || 'Tom punkt'}</span>
                            {bullet.hidden && <small>Dold</small>}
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
