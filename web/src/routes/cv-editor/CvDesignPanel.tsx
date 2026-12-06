import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Pencil, RotateCcw, Trash2, Undo2 } from 'lucide-react'
import {
  CV_BUILT_IN_PRESETS, CV_COLOR_KEYS, CV_FONTS, CV_ICON_SYMBOLS, CV_THEME_LIMITS, NAVY_GOLD,
  defaultCvIcon, resolveCvIcon,
  type CvContact, type CvDocument, type CvIcon, type CvIconSymbol,
  type CvSection, type CvTheme, type CvThemeNumber, type CvThemePreset,
} from '../../lib/cv'
import type { Lang } from '../../lib/i18n/lang'
import { CvStoreError, type SavedCvTheme } from '../../lib/cv-store'
import { useConfirm } from '../../components/useConfirm'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { CvIconMark, type CvPreviewSelection } from './CvPage'
import { contactLabelsFor, sectionLabelsFor } from './cv-content'
import { m } from './messages'
import './cv-design.css'

interface CvDesignPanelProps {
  document: CvDocument
  presets: SavedCvTheme[]
  selection: CvPreviewSelection
  onChangeTheme: (theme: CvTheme) => void
  onSavePreset: (preset: CvThemePreset & { revision?: number }) => Promise<SavedCvTheme>
  onDeletePreset: (preset: SavedCvTheme) => Promise<void>
  onUndo: () => void
  canUndo: boolean
}

const NUMBER_FIELDS: { key: CvThemeNumber; unit: 'pt' | 'mm' }[] = [
  { key: 'nameSize', unit: 'pt' },
  { key: 'titleSize', unit: 'pt' },
  { key: 'headingSize', unit: 'pt' },
  { key: 'bodySize', unit: 'pt' },
  { key: 'bulletSpacing', unit: 'mm' },
  { key: 'sidebarWidth', unit: 'mm' },
  { key: 'cornerRadius', unit: 'mm' },
]

function ResetSetting({ label, disabled, onReset }: { label: string; disabled: boolean; onReset: () => void }) {
  const action = useMessages(m).design.resetAction(label)
  return (
    <button className="btn btn-ghost cv-design-reset" type="button" aria-label={action} title={action}
      disabled={disabled} onClick={onReset}>
      <RotateCcw size={15} aria-hidden />
    </button>
  )
}

function normalizeHex(input: string) {
  const match = /^#?([0-9a-f]{6})$/i.exec(input.trim())
  return match ? `#${match[1].toUpperCase()}` : null
}

function ColorField({ label, value, defaultValue, onChange, control, disabled = false, help }: {
  label: string
  value: string
  defaultValue: string
  onChange: (value: string) => void
  control?: string
  disabled?: boolean
  help?: string
}) {
  const t = useMessages(m).design
  const id = useId()
  const [draft, setDraft] = useState<{ input: string; value: string } | null>(null)
  const input = draft?.value === value ? draft.input : value.toUpperCase()
  const invalid = draft?.value === value && !normalizeHex(input)

  function update(input: string) {
    const color = normalizeHex(input)
    setDraft({ input, value: color ?? value })
    if (color && color !== value.toUpperCase()) onChange(color)
  }

  return (
    <div className="cv-design-field">
      <label className="cv-design-label" htmlFor={id}>{label}</label>
      <div className="cv-design-color">
        <input className="cv-design-swatch" type="color" value={value} disabled={disabled}
          aria-label={t.pickColor(label)}
          onChange={(event) => {
            setDraft(null)
            onChange(event.currentTarget.value.toUpperCase())
          }} />
        <div className="cv-field">
          <input id={id} className="cv-design-hex" value={input} type="text" disabled={disabled}
            spellCheck={false} autoCapitalize="characters" autoComplete="off"
            aria-invalid={invalid || undefined} aria-describedby={invalid ? `${id}-error` : help ? `${id}-help` : undefined}
            data-cv-design-control={control}
            onChange={(event) => update(event.currentTarget.value)} onBlur={() => setDraft(null)} />
        </div>
        <ResetSetting label={label} disabled={disabled || value.toUpperCase() === defaultValue.toUpperCase()}
          onReset={() => {
            setDraft(null)
            onChange(defaultValue)
          }} />
      </div>
      {help && <p id={`${id}-help`} className="cv-design-help">{help}</p>}
      {invalid && <p id={`${id}-error`} className="cv-error">{t.hexInvalid}</p>}
    </div>
  )
}

function NumberField({ field, value, defaultValue, onChange }: {
  field: typeof NUMBER_FIELDS[number]
  value: number
  defaultValue: number
  onChange: (value: number) => void
}) {
  const t = useMessages(m).design
  const label = t.numbers[field.key]
  const id = useId()
  const limits = CV_THEME_LIMITS[field.key]
  const [draft, setDraft] = useState<{ input: string; value: number } | null>(null)
  const input = draft?.value === value ? draft.input : String(value)
  const asNumber = input ? Number(input) : NaN
  const invalid = !Number.isFinite(asNumber) || asNumber < limits.min || asNumber > limits.max

  return (
    <div className="cv-design-field">
      <label className="cv-design-label" htmlFor={id}>{label}</label>
      <div className="cv-design-value">
        <div className="cv-field">
          <input id={id} type="number" inputMode="decimal" {...limits} value={input}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${id}-error` : `${id}-unit`}
            onChange={(event) => {
              const { value: input, valueAsNumber, validity } = event.currentTarget
              const next = Number.isFinite(valueAsNumber) && !validity.rangeUnderflow && !validity.rangeOverflow
                ? valueAsNumber : value
              setDraft({ input, value: next })
              if (next !== value) onChange(next)
            }} onBlur={() => setDraft(null)} />
        </div>
        <span className="cv-design-unit" id={`${id}-unit`}>{field.unit}</span>
        <ResetSetting label={label} disabled={value === defaultValue} onReset={() => {
          setDraft(null)
          onChange(defaultValue)
        }} />
      </div>
      {invalid && <p id={`${id}-error`} className="cv-error">{t.rangeInvalid(limits.min, limits.max, field.unit)}</p>}
    </div>
  )
}

function ToggleSetting({ label, checked, defaultChecked, onChange }: {
  label: string
  checked: boolean
  defaultChecked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="cv-design-toggle">
      <label className="cv-check">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
        {label}
      </label>
      <ResetSetting label={label} disabled={checked === defaultChecked} onReset={() => onChange(defaultChecked)} />
    </div>
  )
}

type IconItem = CvSection | CvContact

function storedIcon(theme: CvTheme, item: IconItem) {
  return Object.hasOwn(theme.icons, item.id) ? theme.icons[item.id] : defaultCvIcon(theme, item)
}

function iconLabel(item: IconItem, lang: Lang) {
  return 'column' in item ? item.heading || sectionLabelsFor(lang)[item.kind] : item.text || contactLabelsFor(lang)[item.kind]
}

function IconSettings({ document, selection, baseline, onChangeTheme }: {
  document: CvDocument
  selection: CvPreviewSelection
  baseline: CvTheme
  onChangeTheme: CvDesignPanelProps['onChangeTheme']
}) {
  const { lang } = useLang()
  const t = useMessages(m).design
  const ti = t.icon
  const { sections, theme } = document
  const contacts = sections.flatMap((section) => section.kind === 'contacts' ? section.contacts : [])
  const requested = selection.type === 'icon' ? selection.id : undefined
  const [picked, setPicked] = useState<{ selection: CvPreviewSelection; id: string }>()
  const id = picked?.selection === selection ? picked.id : requested
  const items = [...contacts, ...sections]
  const item = items.find((candidate) => candidate.id === id) ?? items[0]
  const symbolId = useId()
  const slotId = useId()

  function matchSections(checked: boolean) {
    const icons = { ...theme.icons }
    for (const section of sections) {
      if (Object.hasOwn(icons, section.id)) {
        icons[section.id] = { ...icons[section.id], inheritEmployer: checked }
      }
    }
    onChangeTheme({ ...theme, icons, matchSectionIcons: checked })
  }

  const local = item && storedIcon(theme, item)
  const defaults = item && storedIcon(baseline, item)
  const resolved = item && resolveCvIcon(theme, item)

  function patchIcon(patch: Partial<CvIcon>) {
    if (item && local) onChangeTheme({ ...theme, icons: { ...theme.icons, [item.id]: { ...local, ...patch } } })
  }

  return (
    <details className="cv-design-group">
      <summary>{ti.summary}</summary>
      <div className="cv-design-group-body">
        <ToggleSetting label={ti.matchSections}
          checked={theme.matchSectionIcons} defaultChecked={baseline.matchSectionIcons} onChange={matchSections} />
        {item && local && defaults && resolved ? (
          <>
            <div className="cv-field">
              <label htmlFor={slotId}>{ti.slot}</label>
              <select id={slotId} value={item.id} onChange={(event) => setPicked({ selection, id: event.currentTarget.value })}>
                {contacts.length > 0 && <optgroup label={ti.contacts}>
                  {contacts.map((contact) => <option key={contact.id} value={contact.id}>{iconLabel(contact, lang)}</option>)}
                </optgroup>}
                {sections.length > 0 && <optgroup label={ti.sections}>
                  {sections.map((section) => <option key={section.id} value={section.id}>{iconLabel(section, lang)}</option>)}
                </optgroup>}
              </select>
            </div>
            <div className="cv-design-field">
              <label className="cv-design-label" htmlFor={symbolId}>{ti.symbol}</label>
              <div className="cv-design-color">
                <span className="cv-design-icon-preview" aria-hidden="true">
                  <CvIconMark symbol={local.symbol} />
                </span>
                <div className="cv-field">
                  <select id={symbolId} value={local.symbol} data-cv-design-control="icon"
                    onChange={(event) => patchIcon({ symbol: event.currentTarget.value as CvIconSymbol })}>
                    {CV_ICON_SYMBOLS.map((symbol) => <option key={symbol} value={symbol}>{t.icons[symbol]}</option>)}
                  </select>
                </div>
                <ResetSetting label={ti.symbol} disabled={local.symbol === defaults.symbol}
                  onReset={() => patchIcon({ symbol: defaults.symbol })} />
              </div>
            </div>
            <ToggleSetting label={ti.show} checked={local.visible} defaultChecked={defaults.visible}
              onChange={(visible) => patchIcon({ visible })} />
            <ToggleSetting label={ti.inheritEmployer}
              checked={local.inheritEmployer} defaultChecked={defaults.inheritEmployer}
              onChange={(inheritEmployer) => patchIcon({ inheritEmployer })} />
            <ColorField key={item.id} label={ti.color} value={resolved.color} defaultValue={defaults.color}
              disabled={local.inheritEmployer} onChange={(color) => patchIcon({ color })}
              help={local.inheritEmployer ? ti.followsEmployer : undefined} />
          </>
        ) : <p className="cv-design-help">{ti.empty}</p>}
      </div>
    </details>
  )
}

type PresetWrite = CvThemePreset & { revision?: number }

function PresetControls({ theme, presets, activeId, onApply, onSavePreset, onDeletePreset, onSaved }: {
  theme: CvTheme
  presets: SavedCvTheme[]
  activeId: string
  onApply: (preset: CvThemePreset | undefined) => void
  onSavePreset: CvDesignPanelProps['onSavePreset']
  onDeletePreset: CvDesignPanelProps['onDeletePreset']
  onSaved: (preset: SavedCvTheme) => void
}) {
  const t = useMessages(m).design.presets
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PresetWrite>()
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string; conflict?: boolean }>()
  const saving = useRef(false)
  const selected = presets.find((preset) => preset.id === activeId)
  const all = [...CV_BUILT_IN_PRESETS, ...presets]
  const selectId = useId()
  const nameId = useId()
  const renameId = useId()
  const confirm = useConfirm()
  const [renaming, setRenaming] = useState<{ id: string; name: string }>()
  const [manageError, setManageError] = useState('')
  const [managing, setManaging] = useState(false)
  const renameOpen = selected !== undefined && renaming?.id === selected.id

  async function rename(event: FormEvent) {
    event.preventDefault()
    const trimmed = (renaming?.name ?? '').trim()
    if (!selected || !trimmed || managing) return
    setManaging(true)
    setManageError('')
    try {
      // Only the name changes: the stored theme and revision are sent back as-is.
      await onSavePreset({ ...selected, name: trimmed, theme: selected.theme })
      setRenaming(undefined)
    } catch (error) {
      setManageError(error instanceof CvStoreError && error.kind === 'conflict'
        ? t.renameConflict
        : t.renameFailed)
    } finally {
      setManaging(false)
    }
  }

  async function removePreset() {
    if (!selected || managing) return
    if (!await confirm({
      title: t.deleteTitle(selected.name),
      message: t.deleteMessage,
      confirmLabel: t.deleteConfirm,
    })) return
    setManaging(true)
    setManageError('')
    try {
      await onDeletePreset(selected)
      onApply(undefined)
      setRenaming(undefined)
    } catch (error) {
      setManageError(error instanceof CvStoreError && error.kind === 'conflict'
        ? t.deleteConflict
        : t.deleteFailed)
    } finally {
      setManaging(false)
    }
  }

  async function write(preset: PresetWrite) {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    setFeedback(undefined)
    setPending(preset)
    try {
      const saved = await onSavePreset(preset)
      onSaved(saved)
      setName('')
      setPending(undefined)
      setFeedback({ type: 'success', text: t.saved(saved.name) })
    } catch (error) {
      const conflict = error instanceof CvStoreError && error.kind === 'conflict'
      setFeedback({
        type: 'error',
        text: conflict
          ? t.saveConflict
          : t.saveFailed,
        conflict,
      })
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  function create(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    const retry = pending?.revision === undefined && pending?.name === trimmed
      && JSON.stringify(pending.theme) === JSON.stringify(theme)
    if (retry) void write(pending)
    else void write({ id: crypto.randomUUID(), name: trimmed, theme: structuredClone(theme) })
  }

  return (
    <div className="cv-design-presets">
      <div className="cv-field">
        <label htmlFor={selectId}>{t.template}</label>
        <select id={selectId} value={activeId}
          onChange={(event) => onApply(all.find((preset) => preset.id === event.currentTarget.value))}>
          <option value="">{t.pickTemplate}</option>
          <optgroup label={t.builtIn}>
            {CV_BUILT_IN_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </optgroup>
          {presets.length > 0 && <optgroup label={t.mine}>
            {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </optgroup>}
        </select>
        {selected && (
          renameOpen ? (
            <form className="cv-design-rename" onSubmit={(event) => void rename(event)}>
              <div className="cv-field">
                <label htmlFor={renameId}>{t.newName}</label>
                <input id={renameId} autoFocus value={renaming?.name ?? ''} required maxLength={120} disabled={managing}
                  onChange={(event) => setRenaming({ id: selected.id, name: event.currentTarget.value })} />
              </div>
              <div className="cv-actions">
                <button className="btn btn-primary" type="submit" disabled={managing || !renaming?.name.trim()}>{t.save}</button>
                <button className="btn btn-ghost" type="button" disabled={managing}
                  onClick={() => { setRenaming(undefined); setManageError('') }}>{t.cancel}</button>
              </div>
            </form>
          ) : (
            <div className="cv-actions">
              <button className="btn btn-ghost" type="button" disabled={managing} onClick={() => setRenaming({ id: selected.id, name: selected.name })}>
                <Pencil size={15} aria-hidden />{t.rename}</button>
              <button className="btn btn-ghost" type="button" disabled={managing} onClick={() => void removePreset()}>
                <Trash2 size={15} aria-hidden />{t.remove}</button>
            </div>
          )
        )}
        {manageError && <p role="alert" className="cv-error">{manageError}</p>}
      </div>
      <details className="cv-design-group">
        <summary>{t.saveTheme}</summary>
        <div className="cv-design-group-body">
          <form className="cv-design-preset-form" onSubmit={create}>
            <div className="cv-field">
              <label htmlFor={nameId}>{t.themeName}</label>
              <input id={nameId} value={name} required maxLength={120} onChange={(event) => setName(event.currentTarget.value)} />
            </div>
            <div className="cv-actions">
              <button className="btn btn-primary" type="submit" disabled={busy || !name.trim()}>{t.saveAs}</button>
              {selected && (
                <button className="btn btn-ghost" type="button" disabled={busy}
                  onClick={() => void write({ ...selected, theme: structuredClone(theme) })}>{t.update}</button>
              )}
            </div>
          </form>
          {busy && <p role="status" className="cv-design-help">{t.saving}</p>}
          {feedback && (
            <p role={feedback.type === 'error' ? 'alert' : 'status'}
              className={feedback.type === 'error' ? 'cv-error' : 'cv-design-help'}>{feedback.text}</p>
          )}
          {pending && feedback?.type === 'error' && !feedback.conflict && (
            <div className="cv-actions">
              <button className="btn btn-ghost" type="button" onClick={() => void write(pending)}>{t.retry}</button>
            </div>
          )}
        </div>
      </details>
    </div>
  )
}

export default function CvDesignPanel({ document, presets, selection, onChangeTheme, onSavePreset, onDeletePreset, onUndo, canUndo }: CvDesignPanelProps) {
  const t = useMessages(m).design
  const { theme } = document
  const panel = useRef<HTMLDivElement>(null)
  const [activePresetId, setActivePresetId] = useState('')
  const activePreset = [...CV_BUILT_IN_PRESETS, ...presets].find((preset) => preset.id === activePresetId)
  const baseline = activePreset?.theme ?? NAVY_GOLD
  const fontId = useId()

  useLayoutEffect(() => {
    if (selection.type !== 'employer' && selection.type !== 'icon') return
    const control = selection.type === 'employer' ? 'employer' : 'icon'
    const field = panel.current?.querySelector<HTMLElement>(`[data-cv-design-control="${control}"]`)
    if (!field) return
    const group = field.closest('details')
    if (group) group.open = true
    field.focus()
  }, [selection])

  function apply(preset: CvThemePreset | undefined) {
    setActivePresetId(preset?.id ?? '')
    if (preset) onChangeTheme(structuredClone(preset.theme))
  }

  return (
    <div className="cv-design-panel" ref={panel}>
      <div className="cv-design-heading">
        <h2>{t.heading}</h2>
        <button type="button" className="btn btn-ghost" disabled={!canUndo} onClick={onUndo}>
          <Undo2 size={15} aria-hidden />{t.undoChange}
        </button>
      </div>
      <PresetControls theme={theme} presets={presets} activeId={activePreset?.id ?? ''} onApply={apply}
        onSavePreset={onSavePreset} onDeletePreset={onDeletePreset} onSaved={(preset) => setActivePresetId(preset.id)} />
      <details className="cv-design-group" open>
        <summary>{t.colorsGroup}</summary>
        <div className="cv-design-group-body cv-design-color-fields">
          {CV_COLOR_KEYS.map((key) => (
            <ColorField key={key} label={t.colors[key]} value={theme.colors[key]}
              defaultValue={baseline.colors[key]} control={key}
              help={key === 'employer' ? t.employerHelp : undefined}
              onChange={(value) => onChangeTheme({ ...theme, colors: { ...theme.colors, [key]: value } })} />
          ))}
        </div>
      </details>
      <details className="cv-design-group">
        <summary>{t.typography}</summary>
        <div className="cv-design-group-body">
          <div className="cv-design-field">
            <label className="cv-design-label" htmlFor={fontId}>{t.font}</label>
            <div className="cv-design-value">
              <div className="cv-field">
                <select id={fontId} value={theme.fontFamily}
                  onChange={(event) => onChangeTheme({ ...theme, fontFamily: event.currentTarget.value as CvTheme['fontFamily'] })}>
                  {CV_FONTS.map((font) => <option key={font} value={font}>{font}</option>)}
                </select>
              </div>
              <ResetSetting label={t.font} disabled={theme.fontFamily === baseline.fontFamily}
                onReset={() => onChangeTheme({ ...theme, fontFamily: baseline.fontFamily })} />
            </div>
          </div>
          <div className="cv-design-numbers">
            {NUMBER_FIELDS.map((field) => (
              <NumberField key={field.key} field={field} value={theme[field.key]} defaultValue={baseline[field.key]}
                onChange={(value) => onChangeTheme({ ...theme, [field.key]: value })} />
            ))}
          </div>
        </div>
      </details>
      <IconSettings document={document} selection={selection} baseline={baseline} onChangeTheme={onChangeTheme} />
    </div>
  )
}
