import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { formatCvRichText, normalizeCvRichText, parseCvRichText } from '../../lib/cv-richtext'
import { CV_CONTACT_KINDS, safeCvHref, type CvContact, type CvDocument, type CvRichText, type CvSection } from '../../lib/cv'
import { CV_RICHTEXT_ERRORS } from '../../lib/cv-richtext'
import { canMoveCvItem, contactLabelsFor, cvContentItems, cvContentLabel, makeCvSection, moveCvItem, sectionLabelsFor, type CvContentItem } from './cv-content'
import { m, type CvRichTextErrorKey } from './messages'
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
  const t = useMessages(m).content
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
      {invalid && <small id={errorId}>{t.linkInvalid}</small>}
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

type RichDraft = { base: string; value: string; error?: string }

// The parser reports its (Swedish) message; show the one for the current language.
function richError(error: string, texts: Record<CvRichTextErrorKey, string>) {
  const key = (Object.keys(CV_RICHTEXT_ERRORS) as CvRichTextErrorKey[]).find((name) => CV_RICHTEXT_ERRORS[name] === error)
  return key ? texts[key] : error
}

function RichFields({ runs, onChange }: { runs: CvRichText; onChange: (value: CvRichText, group?: string) => void }) {
  const t = useMessages(m).content
  const hintId = useId()
  const errorId = useId()
  const textarea = useRef<HTMLTextAreaElement>(null)
  const pendingSelection = useRef<[number, number] | null>(null)
  const committed = formatCvRichText(runs)
  const [draft, setDraft] = useState<RichDraft>({ base: committed, value: committed })
  // The committed text changed from outside (undo, reload): drop the draft.
  if (draft.base !== committed) setDraft({ base: committed, value: committed })
  const current = draft.base === committed ? draft : { base: committed, value: committed }

  useLayoutEffect(() => {
    const selection = pendingSelection.current
    if (!selection || !textarea.current) return
    pendingSelection.current = null
    textarea.current.focus()
    textarea.current.setSelectionRange(selection[0], selection[1])
  })

  function edit(value: string) {
    const parsed = parseCvRichText(value)
    if (!parsed.ok) {
      // Keep what the user typed; the document keeps the last valid runs.
      setDraft({ base: committed, value, error: parsed.error })
      return
    }
    const next = formatCvRichText(parsed.runs)
    setDraft({ base: next, value })
    if (JSON.stringify(parsed.runs) !== JSON.stringify(normalizeCvRichText(runs))) onChange(parsed.runs, 'text')
  }

  function wrap(before: string, after: string, caretInTarget: boolean) {
    const field = textarea.current
    if (!field) return
    const { selectionStart: start, selectionEnd: end, value } = field
    const selected = value.slice(start, end)
    const inserted = before + selected + after
    // Bold keeps its selection; a link puts the caret after "https://", or in
    // the empty label when nothing was selected.
    const afterOpen = start + before.length
    const caret: [number, number] = caretInTarget
      ? (selected ? [afterOpen + selected.length + 2 + 'https://'.length, afterOpen + selected.length + 2 + 'https://'.length] : [afterOpen, afterOpen])
      : [afterOpen, afterOpen + selected.length]
    pendingSelection.current = caret
    edit(value.slice(0, start) + inserted + value.slice(end))
  }
  const bold = () => wrap('**', '**', false)
  const link = () => wrap('[', '](https://)', true)
  // Keep the caret and the mobile keyboard in the textarea when tapping a button.
  const keepFocus = (event: MouseEvent) => event.preventDefault()

  const lines = current.value.split('\n').length
  const rows = Math.min(10, Math.max(current.value.length > 140 ? 4 : 2, lines))
  return (
    <div className="cv-rich-editor">
      <label className="cv-field">
        {t.text}
        <textarea ref={textarea} rows={rows} value={current.value}
          aria-invalid={current.error ? true : undefined}
          aria-describedby={current.error ? `${errorId} ${hintId}` : hintId}
          onChange={(event) => edit(event.currentTarget.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'b') {
              event.preventDefault()
              bold()
            }
          }} />
      </label>
      <div className="cv-actions">
        <button type="button" className="btn btn-ghost cv-rich-bold" aria-label={t.bold} onMouseDown={keepFocus} onClick={bold}><b>B</b></button>
        <button type="button" className="btn btn-ghost" onMouseDown={keepFocus} onClick={link}>{t.link}</button>
      </div>
      <div className="cv-rich-note">
        {current.error && <p id={errorId} className="cv-error" role="alert">{richError(current.error, t.richErrors)}</p>}
        <p id={hintId} className="cv-rich-hint"><code>{t.boldHint}</code> · <code>{t.linkHint}</code></p>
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
  const { lang } = useLang()
  const t = useMessages(m).content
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
  const styleIcon = () => addButton(t.changeIcon, () => onStyle({ type: 'icon', id }))

  switch (row.type) {
    case 'section': {
      const section = row.item
      return (
        <>
          <TextField label={t.sectionHeading} value={section.heading} onChange={(heading) => patch({ heading }, 'heading')} />
          <label className="cv-field">
            {t.column}
            <select value={section.column} onChange={(event) => patch({ column: event.currentTarget.value as CvSection['column'] })}>
              <option value="main">{t.main}</option>
              <option value="sidebar">{t.sidebar}</option>
            </select>
          </label>
          <CheckField checked={section.pageBreakBefore ?? false} onChange={(pageBreakBefore) => patch({ pageBreakBefore })}>{t.pageBreak}</CheckField>
          <div className="cv-actions">
            {styleIcon()}
            {section.kind === 'profile' && addButton(t.addParagraph, () => add('paragraph', (target, id) => {
              if (target.type === 'section' && target.item.kind === 'profile') target.item.paragraphs.push({ id, text: [{ text: '' }] })
            }))}
            {section.kind === 'contacts' && addButton(t.addContact, () => add('contact', (target, id) => {
              if (target.type === 'section' && target.item.kind === 'contacts') target.item.contacts.push({ id, kind: 'link', text: '' })
            }))}
            {section.kind === 'experience' && addButton(t.addEmployer, () => add('employer', (target, id) => {
              if (target.type === 'section' && target.item.kind === 'experience') target.item.employers.push({ id, name: '', roles: [] })
            }))}
            {'entries' in section && addButton(t.addEntry, () => add('entry', (target, id) => {
              if (target.type === 'section' && 'entries' in target.item) target.item.entries.push({ id, heading: '', text: [] })
            }))}
          </div>
        </>
      )
    }
    case 'employer':
      return (
        <>
          <TextField label={t.employerName} value={row.item.name} onChange={(name) => patch({ name }, 'name')} />
          <div className="cv-actions">
            {addButton(t.addRole, () => add('role', (target, id) => {
              if (target.type === 'employer') target.item.roles.push({ id, title: '', dates: '', location: '', bullets: [] })
            }))}
            {addButton(t.changeEmployerColor, () => onStyle({ type: 'employer', id }))}
          </div>
        </>
      )
    case 'role':
      return (
        <>
          <TextField label={t.roleTitle} value={row.item.title} onChange={(title) => patch({ title }, 'title')} />
          <TextField label={t.date} value={row.item.dates} onChange={(dates) => patch({ dates }, 'dates')} />
          <TextField label={t.place} value={row.item.location} onChange={(location) => patch({ location }, 'location')} />
          <div className="cv-actions">{addButton(t.addBullet, () => add('bullet', (target, id) => {
            if (target.type === 'role') target.item.bullets.push({ id, text: [{ text: '' }], hidden: false })
          }))}</div>
        </>
      )
    case 'contact':
      return (
        <>
          <label className="cv-field">
            {t.contactType}
            <select value={row.item.kind} onChange={(event) => patch({ kind: event.currentTarget.value as CvContact['kind'] })}>
              {CV_CONTACT_KINDS.map((kind) => <option value={kind} key={kind}>{contactLabelsFor(lang)[kind]}</option>)}
            </select>
          </label>
          <TextField label={t.displayText} value={row.item.text} onChange={(text) => patch({ text }, 'text')} />
          <LinkField label={t.linkAddress} href={row.item.href} onChange={(href) => patch({ href }, 'href')} />
          <div className="cv-actions">{styleIcon()}</div>
        </>
      )
    default:
      return (
        <>
          {row.type === 'entry' && <>
            <TextField label={t.heading} value={row.item.heading} onChange={(heading) => patch({ heading }, 'heading')} />
            <TextField label={t.organization} value={row.item.organization ?? ''} onChange={(organization) => patch({ organization }, 'organization')} />
            <TextField label={t.place} value={row.item.location ?? ''} onChange={(location) => patch({ location }, 'location')} />
            <TextField label={t.date} value={row.item.dates ?? ''} onChange={(dates) => patch({ dates }, 'dates')} />
          </>}
          {row.type === 'bullet' && <CheckField checked={row.item.hidden} onChange={(hidden) => patch({ hidden })}>{t.hideBullet}</CheckField>}
          <RichFields runs={row.item.text} onChange={(text, group) => patch({ text }, group)} />
        </>
      )
  }
}

const headerFields = ['name', 'title'] as const
const sectionKinds = ['profile', 'contacts', 'skills', 'education', 'earlier', 'experience'] as const satisfies readonly CvSection['kind'][]

// Descendants are counted from the flattened outline: the rows right after the
// deleted one that are nested deeper. They can be bullets, roles, entries or
// paragraphs, so the message uses the neutral word "underposter" / "sub-items".
function descendantCount(rows: CvContentItem[], picked: CvContentItem) {
  const start = rows.findIndex((row) => row.item.id === picked.item.id)
  let count = 0
  while (start >= 0 && (rows[start + 1 + count]?.depth ?? 0) > picked.depth) count++
  return count
}

export default function CvContentPanel({ document, selection, onSelect, onEdit, onStyle, onDeleted }: CvContentPanelProps) {
  const { lang } = useLang()
  const t = useMessages(m).content
  const [kind, setKind] = useState<CvSection['kind']>('profile')
  const rows = cvContentItems(document)
  const selected = 'id' in selection ? rows.find((row) => row.item.id === selection.id) : undefined
  const itemLabel = selected ? cvContentLabel(selected, lang) : t.pageHeader

  function changeItem(action: (row: CvContentItem) => void) {
    onEdit((draft) => {
      const row = cvContentItems(draft).find((row) => row.item.id === selected?.item.id)
      if (row) action(row)
    })
  }

  function addSection() {
    const section = makeCvSection(kind, lang)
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
                onClick={() => changeItem((row) => moveCvItem(row, -1))}>{t.moveUp}</button>
              <button type="button" className="btn btn-ghost" disabled={!canMoveCvItem(selected, 1)}
                onClick={() => changeItem((row) => moveCvItem(row, 1))}>{t.moveDown}</button>
              <button type="button" className="btn btn-ghost cv-delete" aria-label={t.removeAria(itemLabel)}
                onClick={() => {
                  const message = t.removed(itemLabel, descendantCount(rows, selected))
                  changeItem((row) => { row.siblings.splice(row.siblings.findIndex((item) => item.id === row.item.id), 1) })
                  onSelect({ type: 'header', field: 'name' })
                  onDeleted(message)
                }}>{t.remove}</button>
            </div>
          </>
        ) : headerFields.map((field) => (
          <TextField key={field} label={t.headerFields[field]} field={field} value={document.header[field]}
            onChange={(value) => onEdit((draft) => { draft.header[field] = value }, `header-${field}`)} />
        ))}
      </section>
      <nav className="cv-content-nav" aria-label={t.navLabel}>
        <h3>{t.pickContent}</h3>
        <button type="button" className="cv-outline-button" aria-current={!selected || undefined}
          onClick={() => onSelect({ type: 'header', field: 'name' })}>{t.pageHeader}</button>
        {rows.map((row) => (
          <button type="button" className="cv-outline-button" key={row.item.id} aria-current={isPicked(row) || undefined}
            style={{ '--cv-outline-depth': row.depth } as CSSProperties} title={cvContentLabel(row, lang)}
            onClick={() => onSelect({ type: row.type, id: row.item.id })}>
            <span>{cvContentLabel(row, lang)}</span>
            {row.type === 'bullet' && row.item.hidden && <small>{t.hidden}</small>}
          </button>
        ))}
      </nav>
      <div className="cv-add-section">
        <label className="cv-field">
          {t.newSection}
          <select value={kind} onChange={(event) => setKind(event.currentTarget.value as CvSection['kind'])}>
            {sectionKinds.map((kind) => <option value={kind} key={kind}>{sectionLabelsFor(lang)[kind]}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-ghost" onClick={addSection}>{t.addSection}</button>
      </div>
    </div>
  )
}
