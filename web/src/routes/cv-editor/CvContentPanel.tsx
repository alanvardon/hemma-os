import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { CV_CONTACT_KINDS, safeCvHref, type CvContact, type CvDocument, type CvRichText, type CvRun, type CvSection } from '../../lib/cv'
import { canMoveCvItem, contactLabels, cvContentItems, cvContentLabel, makeCvSection, moveCvItem, sectionLabels, type CvContentItem } from './cv-content'
import type { CvPreviewSelection } from './CvPage'
import type { CvDraftEdit } from './useCvDraft'

function TextField({ label, value, onChange, field }: {
  label: string
  value: string
  onChange: (value: string) => void
  field?: string
}) {
  return (
    <label className="cv-field">
      {label}
      <input type="text" value={value} onChange={(event) => onChange(event.currentTarget.value)} data-cv-field={field} />
    </label>
  )
}

function LinkField({ label, href, onChange }: { label: string; href?: string; onChange: (href?: string) => void }) {
  const errorId = useId()
  const committed = href ?? ''
  const [draft, setDraft] = useState({ base: committed, value: committed })
  if (draft.base !== committed) setDraft({ base: committed, value: committed })
  const value = draft.base === committed ? draft.value : committed
  const invalid = Boolean(value.trim()) && !safeCvHref(value)
  function commit() {
    const next = safeCvHref(value)
    if (invalid) return
    setDraft({ base: committed, value: next ?? '' })
    if ((next ?? '') !== committed) onChange(next)
  }
  return (
    <label className="cv-field">
      {label}
      <input
        type="text"
        inputMode="url"
        value={value}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => setDraft({ base: committed, value: event.currentTarget.value })}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit() } }}
      />
      {invalid && <small id={errorId}>Ange en giltig adress som börjar med https://, mailto: eller tel:.</small>}
    </label>
  )
}

function CheckField({ children, checked, onChange }: {
  children: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="cv-check">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      {children}
    </label>
  )
}

function RichFields({ runs, onChange }: { runs: CvRichText; onChange: (value: CvRichText, group?: string) => void }) {
  const [linkFields, setLinkFields] = useState(false)
  const visibleRuns = runs.length ? runs : [{ text: '' }]
  function update(index: number, patch: Partial<CvRun>, group?: string) {
    onChange(visibleRuns.map((run, i) => i === index ? { ...run, ...patch } : run), group)
  }

  return (
    <div className="cv-rich-fields">
      {visibleRuns.map((run, index) => (
        <div className="cv-rich-run" key={index}>
          <label className="cv-field">
            {visibleRuns.length === 1 ? 'Text' : `Textavsnitt ${index + 1}`}
            <textarea rows={run.text.length > 140 ? 4 : 2} value={run.text} onChange={(event) => {
              update(index, { text: event.currentTarget.value }, `text-${index}`)
            }} />
          </label>
          <div className="cv-actions cv-rich-actions">
            <CheckField checked={run.bold === true} onChange={(bold) => update(index, { bold })}>Fetstil</CheckField>
            {runs.length > 1 && (
              <button type="button" className="btn btn-ghost" aria-label={`Ta bort textavsnitt ${index + 1}`}
                onClick={() => onChange(runs.filter((_, i) => i !== index))}>Ta bort avsnitt</button>
            )}
          </div>
          {(linkFields || run.href) && (
            <LinkField label={`Länk för textavsnitt ${index + 1}`} href={run.href} onChange={(href) => update(index, { href }, `href-${index}`)} />
          )}
        </div>
      ))}
      <div className="cv-actions">
        <button type="button" className="btn btn-ghost" onClick={() => onChange([...visibleRuns, { text: '' }])}>Lägg till textavsnitt</button>
        {!linkFields && visibleRuns.some((run) => !run.href) && (
          <button type="button" className="btn btn-ghost" onClick={() => setLinkFields(true)}>Lägg till textlänk</button>
        )}
      </div>
    </div>
  )
}

type LeafSelection = Extract<CvPreviewSelection, { id: string }>

interface CvContentPanelProps {
  document: CvDocument
  selection: CvPreviewSelection
  onSelect: (selection: CvPreviewSelection) => void
  onEdit: CvDraftEdit
  onStyle: (selection: CvPreviewSelection) => void
  onDeleted: (message: string) => void
}

function ItemFields({ row, onEdit, onSelect, onStyle }: {
  row: CvContentItem
  onEdit: CvDraftEdit
  onSelect: (selection: CvPreviewSelection) => void
  onStyle: (selection: CvPreviewSelection) => void
}) {
  const id = row.item.id
  function change(mutate: (item: CvContentItem) => void, group?: string) {
    onEdit((draft) => {
      const target = cvContentItems(draft).find((entry) => entry.item.id === id)
      if (target) mutate(target)
    }, group && `${id}-${group}`)
  }
  function patch(fields: Partial<CvContentItem['item']>, group?: string) {
    change((target) => Object.assign(target.item, fields), group)
  }
  function add(type: LeafSelection['type'], mutate: (item: CvContentItem, id: string) => void) {
    const id = crypto.randomUUID()
    change((target) => mutate(target, id))
    onSelect({ type, id })
  }
  const addButton = (label: string, action: () => void) => (
    <button className="btn btn-ghost" type="button" onClick={action}>{label}</button>
  )
  const styleIcon = () => addButton('Ändra ikon', () => onStyle({ type: 'icon', id }))

  switch (row.type) {
    case 'section': {
      const section = row.item
      return (
        <>
          <TextField label="Sektionsrubrik" value={section.heading} onChange={(heading) => patch({ heading }, 'heading')} />
          <label className="cv-field">
            Kolumn
            <select value={section.column} onChange={(event) => patch({ column: event.currentTarget.value as CvSection['column'] })}>
              <option value="main">Huvudkolumn</option>
              <option value="sidebar">Sidokolumn</option>
            </select>
          </label>
          <CheckField checked={section.pageBreakBefore ?? false} onChange={(pageBreakBefore) => patch({ pageBreakBefore })}>Börja på ny sida</CheckField>
          <div className="cv-actions">
            {styleIcon()}
            {section.kind === 'profile' && addButton('Lägg till stycke', () => add('paragraph', (target, id) => {
              if (target.type === 'section' && target.item.kind === 'profile') target.item.paragraphs.push({ id, text: [{ text: '' }] })
            }))}
            {section.kind === 'contacts' && addButton('Lägg till kontaktuppgift', () => add('contact', (target, id) => {
              if (target.type === 'section' && target.item.kind === 'contacts') target.item.contacts.push({ id, kind: 'link', text: '' })
            }))}
            {section.kind === 'experience' && addButton('Lägg till arbetsgivare', () => add('employer', (target, id) => {
              if (target.type === 'section' && target.item.kind === 'experience') target.item.employers.push({ id, name: '', roles: [] })
            }))}
            {'entries' in section && addButton('Lägg till post', () => add('entry', (target, id) => {
              if (target.type === 'section' && 'entries' in target.item) target.item.entries.push({ id, heading: '', text: [] })
            }))}
          </div>
        </>
      )
    }
    case 'employer':
      return (
        <>
          <TextField label="Arbetsgivarens namn" value={row.item.name} onChange={(name) => patch({ name }, 'name')} />
          <div className="cv-actions">
            {addButton('Lägg till roll', () => add('role', (target, id) => {
              if (target.type === 'employer') target.item.roles.push({ id, title: '', dates: '', location: '', bullets: [] })
            }))}
            {addButton('Ändra arbetsgivarfärg', () => onStyle({ type: 'employer', id }))}
          </div>
        </>
      )
    case 'role':
      return (
        <>
          <TextField label="Rolltitel" value={row.item.title} onChange={(title) => patch({ title }, 'title')} />
          <TextField label="Datum" value={row.item.dates} onChange={(dates) => patch({ dates }, 'dates')} />
          <TextField label="Ort" value={row.item.location} onChange={(location) => patch({ location }, 'location')} />
          <div className="cv-actions">{addButton('Lägg till punkt', () => add('bullet', (target, id) => {
            if (target.type === 'role') target.item.bullets.push({ id, text: [{ text: '' }], hidden: false })
          }))}</div>
        </>
      )
    case 'contact':
      return (
        <>
          <label className="cv-field">
            Typ av kontaktuppgift
            <select value={row.item.kind} onChange={(event) => patch({ kind: event.currentTarget.value as CvContact['kind'] })}>
              {CV_CONTACT_KINDS.map((kind) => <option value={kind} key={kind}>{contactLabels[kind]}</option>)}
            </select>
          </label>
          <TextField label="Visningstext" value={row.item.text} onChange={(text) => patch({ text }, 'text')} />
          <LinkField label="Länkadress" href={row.item.href} onChange={(href) => patch({ href }, 'href')} />
          <div className="cv-actions">{styleIcon()}</div>
        </>
      )
    default:
      return (
        <>
          {row.type === 'entry' && <>
            <TextField label="Rubrik" value={row.item.heading} onChange={(heading) => patch({ heading }, 'heading')} />
            <TextField label="Organisation" value={row.item.organization ?? ''} onChange={(organization) => patch({ organization }, 'organization')} />
            <TextField label="Ort" value={row.item.location ?? ''} onChange={(location) => patch({ location }, 'location')} />
            <TextField label="Datum" value={row.item.dates ?? ''} onChange={(dates) => patch({ dates }, 'dates')} />
          </>}
          {row.type === 'bullet' && <CheckField checked={row.item.hidden} onChange={(hidden) => patch({ hidden })}>Dölj punkt</CheckField>}
          <RichFields runs={row.item.text} onChange={(text, group) => patch({ text }, group)} />
        </>
      )
  }
}

const headers = { name: 'Namn', title: 'Yrkesrubrik' } as const
const sectionKinds = Object.keys(sectionLabels) as CvSection['kind'][]

// Descendants are counted from the flattened outline: the rows right after the
// deleted one that are nested deeper. They can be bullets, roles, entries or
// paragraphs, so the message uses the neutral word "underposter".
function deleteMessage(rows: CvContentItem[], picked: CvContentItem, label: string) {
  const start = rows.findIndex((row) => row.item.id === picked.item.id)
  let count = 0
  while (start >= 0 && (rows[start + 1 + count]?.depth ?? 0) > picked.depth) count++
  return count ? `Tog bort ${label} och ${count} ${count === 1 ? 'underpost' : 'underposter'}` : `Tog bort ${label}`
}

export default function CvContentPanel({ document, selection, onSelect, onEdit, onStyle, onDeleted }: CvContentPanelProps) {
  const [kind, setKind] = useState<CvSection['kind']>('profile')
  const rows = cvContentItems(document)
  const selected = 'id' in selection ? rows.find((row) => row.item.id === selection.id) : undefined
  const itemLabel = selected ? cvContentLabel(selected) : 'Sidtopp'

  function changeItem(action: (row: CvContentItem) => void) {
    onEdit((draft) => {
      const row = cvContentItems(draft).find((row) => row.item.id === selected?.item.id)
      if (row) action(row)
    })
  }

  function addSection() {
    const section = makeCvSection(kind)
    onEdit((draft) => { draft.sections.push(section) })
    onSelect({ type: 'section', id: section.id })
  }

  const isPicked = (row: CvContentItem) => selected?.item.id === row.item.id
  return (
    <div className="cv-content-panel">
      <section className="cv-inspector" aria-labelledby="cv-content-heading">
        <h2 id="cv-content-heading" tabIndex={-1}>{itemLabel}</h2>
        {selected ? (
          <>
            <ItemFields key={selected.item.id} row={selected} onEdit={onEdit} onSelect={onSelect} onStyle={onStyle} />
            <div className="cv-actions cv-order-actions">
              <button type="button" className="btn btn-ghost" disabled={!canMoveCvItem(selected, -1)}
                onClick={() => changeItem((row) => moveCvItem(row, -1))}>Flytta upp</button>
              <button type="button" className="btn btn-ghost" disabled={!canMoveCvItem(selected, 1)}
                onClick={() => changeItem((row) => moveCvItem(row, 1))}>Flytta ned</button>
              <button type="button" className="btn btn-ghost cv-delete" aria-label={`Ta bort ${itemLabel}`}
                onClick={() => {
                  const message = deleteMessage(rows, selected, itemLabel)
                  changeItem((row) => { row.siblings.splice(row.siblings.findIndex((item) => item.id === row.item.id), 1) })
                  onSelect({ type: 'header', field: 'name' })
                  onDeleted(message)
                }}>Ta bort</button>
            </div>
          </>
        ) : (Object.entries(headers) as [keyof typeof headers, string][]).map(([field, label]) => (
          <TextField key={field} label={label} field={field} value={document.header[field]}
            onChange={(value) => onEdit((draft) => { draft.header[field] = value }, `header-${field}`)} />
        ))}
      </section>
      <nav className="cv-content-nav" aria-label="CV-innehåll">
        <h3>Välj innehåll</h3>
        <button type="button" className="cv-outline-button" aria-current={!selected || undefined}
          onClick={() => onSelect({ type: 'header', field: 'name' })}>Sidtopp</button>
        {rows.map((row) => (
          <button type="button" className="cv-outline-button" key={row.item.id} aria-current={isPicked(row) || undefined}
            style={{ '--cv-outline-depth': row.depth } as CSSProperties} title={cvContentLabel(row)}
            onClick={() => onSelect({ type: row.type, id: row.item.id })}>
            <span>{cvContentLabel(row)}</span>
            {row.type === 'bullet' && row.item.hidden && <small>Dold</small>}
          </button>
        ))}
      </nav>
      <div className="cv-add-section">
        <label className="cv-field">
          Ny sektion
          <select value={kind} onChange={(event) => setKind(event.currentTarget.value as CvSection['kind'])}>
            {sectionKinds.map((kind) => <option value={kind} key={kind}>{sectionLabels[kind]}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-ghost" onClick={addSection}>Lägg till sektion</button>
      </div>
    </div>
  )
}
