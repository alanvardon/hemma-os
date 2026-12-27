import { useEffect, useState } from 'react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import Segmented from '../../components/Segmented'
import { usePersonNames } from '../../components/usePersonNames'
import type { MortgageSettings, Owner } from '../../lib/mortgage'
import { useMessages } from '../../components/LanguageProvider'
import { m } from './messages'

interface SetDlgProps {
  open: boolean; settings: MortgageSettings
  /** Plan 111: once Bolånekoll is bound, canonical household names replace the
      editable owner-name fields (and the "which owner am I?" perspective toggle,
      which the account mapping now decides) with a link to the household dialog.
      Legacy name/i_am fields persist as a fallback for unmapped households. */
  bound?: boolean; mapped?: boolean; boundNames?: { a: string; b: string }; onManagePeople?: () => void
  onSave: (patch: Partial<MortgageSettings>) => void; onClose: () => void
  onExportJSON: () => void; onExportCSV: () => void; onImportJSON: (e: React.ChangeEvent<HTMLInputElement>) => void
}
export default function SettingsDialog({ open, settings, bound, mapped, boundNames, onManagePeople, onSave, onClose, onExportJSON, onExportCSV, onImportJSON }: SetDlgProps) {
  const t = useMessages(m)
  const d = t.settingsDlg
  const [form, setForm] = useState({ ...settings })
  useEffect(() => { if (open) setForm({ ...settings }) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const f = (k: keyof MortgageSettings) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value
    setForm(p => ({ ...p, [k]: v }))
  }
  function submit(e: React.FormEvent) { e.preventDefault(); onSave({ ...form, owner_a_ownership_pct: Number(form.owner_a_ownership_pct), household_income_yearly: form.household_income_yearly ? Number(form.household_income_yearly) : null }) }
  const { a: aNameLegacy, b: bNameLegacy } = usePersonNames(form.owner_a_name, form.owner_b_name)
  const aName = bound ? (boundNames?.a ?? aNameLegacy) : aNameLegacy
  const bName = bound ? (boundNames?.b ?? bNameLegacy) : bNameLegacy
  return (
    <DialogShell open={open} onClose={onClose} className="bk-dialog" ariaLabel={d.title}>
      <form className="dialog-body" onSubmit={submit}>
        <h3 className="dialog-title">{d.title}</h3>
        <div className="form-grid">
          <FormField label={d.propertyName} wide><input type="text" placeholder={d.propertyPlaceholder} value={form.property_name} onChange={f('property_name')} /></FormField>
          {bound ? (
            <div className="form-field form-wide">
              <span>{d.owners}</span>
              <p className="config-note">{d.ownersFromHousehold(aName, bName)}</p>
              <button type="button" className="link-btn" onClick={() => { onClose(); onManagePeople?.() }}>{d.managePeople}</button>
            </div>
          ) : (
            <>
              <FormField label={d.ownerA}><input type="text" value={form.owner_a_name} onChange={f('owner_a_name')} /></FormField>
              <FormField label={d.ownerB}><input type="text" value={form.owner_b_name} onChange={f('owner_b_name')} /></FormField>
            </>
          )}
          {/* The ownership split is a person-independent financial fact (plan
              111): the control names owner A explicitly instead of "my
              ownership", and owner B is always the exact complement. */}
          <FormField label={d.ownership(aName)}><input type="text" inputMode="decimal" placeholder="50" value={form.owner_a_ownership_pct} onChange={f('owner_a_ownership_pct')} /></FormField>
          {/* The account's household-person mapping decides "me" once bound; the
              legacy i_am toggle stays only as the unmapped fallback. */}
          {!mapped && (
            <div className="form-field">
              <span>{d.whichOwner}</span>
              <Segmented value={(form.i_am as Owner) || 'a'} onChange={v => setForm(p => ({ ...p, i_am: v }))}
                options={[{ v: 'a' as Owner, label: aName }, { v: 'b' as Owner, label: bName }]} />
            </div>
          )}
          <FormField label={d.currency}>
            <select className="select" value={form.currency} onChange={f('currency')}>
              <option value="SEK">SEK · kr</option><option value="NOK">NOK · kr</option><option value="DKK">DKK · kr</option>
              <option value="EUR">EUR · €</option><option value="USD">USD · $</option><option value="GBP">GBP · £</option>
            </select>
          </FormField>
          <FormField label={d.income}><input type="text" inputMode="decimal" placeholder={d.incomePlaceholder} value={form.household_income_yearly ?? ''} onChange={f('household_income_yearly')} /></FormField>
          <label className="form-field checkbox-field form-wide">
            <input type="checkbox" checked={form.ranteavdrag} onChange={f('ranteavdrag')} />
            <span>{d.ranteavdrag}</span>
          </label>
          <label className="form-field checkbox-field form-wide">
            <input type="checkbox" checked={form.track_contributions} onChange={f('track_contributions')} />
            <span>{d.track}</span>
          </label>
          <div className="form-field form-wide">
            <span>{d.backup}</span>
            <div className="settings-data-row">
              <button type="button" className="btn btn-ghost" onClick={onExportJSON}>{d.exportJson}</button>
              <button type="button" className="btn btn-ghost" onClick={onExportCSV}>{d.exportCsv}</button>
              <label className="btn btn-ghost" style={{ cursor: 'pointer' }}>{d.importJson}
                <input type="file" accept=".json,application/json" hidden onChange={onImportJSON} />
              </label>
            </div>
            <p className="config-note">{d.backupNote}</p>
          </div>
        </div>
        <div className="dialog-actions">
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t.common.cancel}</button>
          <button type="submit" className="btn btn-primary">{d.save}</button>
        </div>
      </form>
    </DialogShell>
  )
}
