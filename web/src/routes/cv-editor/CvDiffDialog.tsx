import { useMemo } from 'react'
import DialogShell from '../../components/DialogShell'
import type { CvDocument } from '../../lib/cv'
import { diffCv, type CvChange } from '../../lib/cv-diff'
import { cvContentItems } from './cv-content'
import type { CvPreviewSelection } from './CvPreview'

const badges: Record<CvChange['type'], string> = {
  added: 'Tillagd', removed: 'Borttagen', edited: 'Ändrad', hidden: 'Dold', shown: 'Visas',
}

const fieldNames: Record<string, string> = {
  title: 'Titel', location: 'Ort', dates: 'Datum', name: 'Namn', heading: 'Rubrik', organization: 'Organisation',
  text: 'Text', kind: 'Typ', href: 'Länk', column: 'Kolumn', pageBreakBefore: 'Sidbrytning',
}
const headerFieldNames: Record<string, string> = { name: 'Namn', title: 'Yrkesrubrik' }

function fieldList(change: CvChange & { type: 'edited' }) {
  const names = change.id === 'header' ? headerFieldNames : fieldNames
  return change.fields.map((field) => names[field] ?? field).join(', ')
}

/** Maps a change to the content-panel selection, or null when the item is not in the copy. */
function selectionForChange(change: CvChange, copy: CvDocument): CvPreviewSelection | null {
  if (change.type === 'removed') return null
  if (change.id === 'header') {
    return { type: 'header', field: change.type === 'edited' && change.fields[0] === 'title' ? 'title' : 'name' }
  }
  const row = cvContentItems(copy).find((item) => item.item.id === change.id)
  return row ? { type: row.type, id: change.id } : null
}

export default function CvDiffDialog({ master, copy, onClose, onSelect }: {
  master: CvDocument
  copy: CvDocument
  onClose: () => void
  onSelect: (selection: CvPreviewSelection) => void
}) {
  const changes = useMemo(() => diffCv(master, copy), [master, copy])
  const groups = useMemo(() => {
    const result: { heading: string; changes: CvChange[] }[] = []
    for (const change of changes) {
      const heading = change.path.length ? change.path.join(' › ') : change.label
      const last = result[result.length - 1]
      if (last && last.heading === heading) last.changes.push(change)
      else result.push({ heading, changes: [change] })
    }
    return result
  }, [changes])
  const masterTitle = master.title.trim() || 'Namnlöst CV'
  const summary = changes.length === 0 ? `Inga skillnader mot ${masterTitle}.`
    : `${changes.length} ${changes.length === 1 ? 'ändring' : 'ändringar'} jämfört med ${masterTitle}`

  return (
    <DialogShell open onClose={onClose} className="cv-dialog cv-diff-dialog" ariaLabel="Jämför med master">
      <div className="cv-dialog-body">
        <h2>Jämför med master</h2>
        <p className="cv-diff-summary">{summary}</p>
        {groups.length > 0 && (
          <div className="cv-diff-groups">
            {groups.map((group, index) => (
              <section key={`${group.heading}-${index}`} className="cv-diff-group" aria-label={group.heading}>
                <h3>{group.heading}</h3>
                <ul>
                  {group.changes.map((change, position) => {
                    const target = selectionForChange(change, copy)
                    const body = (
                      <>
                        <span className="cv-diff-badge" data-change={change.type}>{badges[change.type]}</span>
                        <span className="cv-diff-label">{change.label}</span>
                        {change.type === 'edited' && <small className="cv-diff-fields">{fieldList(change)}</small>}
                      </>
                    )
                    return (
                      <li key={`${change.type}-${change.id}-${position}`}>
                        {target
                          ? <button type="button" className="cv-diff-item" onClick={() => { onClose(); onSelect(target) }}>{body}</button>
                          : <div className="cv-diff-item">{body}</div>}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
        <div className="cv-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>Stäng</button>
        </div>
      </div>
    </DialogShell>
  )
}
