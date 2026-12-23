import { useEffect, useState } from 'react'
import DialogShell from '../../components/DialogShell'
import FormField from '../../components/FormField'
import Segmented from '../../components/Segmented'
import type { MonthEndSettings } from '../../lib/manadsavslut'
import { useMessages } from '../../components/LanguageProvider'
import { clean } from './shared'
import { m } from './messages'
import SecondFactorSettings from './SecondFactorSettings'
import SecondFactorSetupDialog from './SecondFactorSetupDialog'
import { useSecondFactorSettings } from './useSecondFactorSettings'

interface SetDlgProps {
  open: boolean; settings: MonthEndSettings
  /** Plan 111: once bound, canonical household names replace the editable A/B
      name fields with a link to the household dialog. Legacy fields persist as a
      fallback for unmapped households (they still save on submit). */
  bound?: boolean; boundNames?: { a: string; b: string }; onManagePeople?: () => void
  onSave: (patch: Partial<MonthEndSettings>) => void; onClose: () => void
  onExport: () => void; onImport: (e: React.ChangeEvent<HTMLInputElement>) => void
  /** Plan 169: opens the Bankkopplingar dialog. Plan 170: with it, the extra code
      for bank purchases is offered as well. */
  onOpenBank?: () => void
}
export default function SettingsDialog({ open, settings, bound, boundNames, onManagePeople, onSave, onClose, onExport, onImport, onOpenBank }: SetDlgProps) {
  const t = useMessages(m)
  const [form, setForm] = useState({ ...settings })
  useEffect(() => { if (open) setForm({ ...settings }) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const secondFactor = useSecondFactorSettings(open && onOpenBank !== undefined)
  function submit(e: React.FormEvent) {
    e.preventDefault()
    onSave({ person_a_name: clean(form.person_a_name) || 'Person A', person_b_name: clean(form.person_b_name) || 'Person B', currency: form.currency || 'SEK', default_split: !!form.default_split })
  }
  return (
    <>
      <DialogShell open={open} onClose={onClose} className="ma-dialog">
        <form className="dialog-body" onSubmit={submit}>
          <h3 className="dialog-title">{t.settings.title}</h3>
          <div className="form-grid">
            {bound ? (
              <div className="form-field form-wide">
                <span>{t.settings.people}</span>
                <p className="config-note">{t.settings.fromHousehold(boundNames?.a ?? '', boundNames?.b ?? '')}</p>
                <button type="button" className="link-btn" onClick={() => { onClose(); onManagePeople?.() }}>{t.settings.manage}</button>
              </div>
            ) : (
              <>
                <FormField label={t.settings.nameA}><input type="text" autoComplete="off" value={form.person_a_name} onChange={e => setForm(p => ({ ...p, person_a_name: e.target.value }))} /></FormField>
                <FormField label={t.settings.nameB}><input type="text" autoComplete="off" value={form.person_b_name} onChange={e => setForm(p => ({ ...p, person_b_name: e.target.value }))} /></FormField>
              </>
            )}
            <div className="form-field form-wide">
              <span>{t.settings.defaultTreatment}</span>
              <Segmented value={form.default_split ? 'split' : 'full'} onChange={v => setForm(p => ({ ...p, default_split: v === 'split' }))} options={[{ v: 'split' as const, label: t.treat.split5050 }, { v: 'full' as const, label: t.treat.owesAll }]} />
            </div>
            <FormField label={t.settings.currency} wide>
              <select className="select" value={form.currency} onChange={e => setForm(p => ({ ...p, currency: e.target.value }))}>
                <option value="SEK">SEK · kr</option><option value="NOK">NOK · kr</option><option value="DKK">DKK · kr</option>
                <option value="EUR">EUR · €</option><option value="USD">USD · $</option><option value="GBP">GBP · £</option>
              </select>
            </FormField>
            {onOpenBank && (
              <div className="form-field form-wide">
                <span>{t.settings.bank}</span>
                <button type="button" className="btn btn-ghost" onClick={onOpenBank}>{t.settings.manageBank}</button>
                <p className="config-note">{t.settings.bankNote}</p>
              </div>
            )}
            {onOpenBank && <SecondFactorSettings {...secondFactor} />}
            <div className="form-field form-wide">
              <span>{t.settings.backup}</span>
              <div className="settings-data-row">
                <button type="button" className="btn btn-ghost" onClick={onExport}>{t.settings.export}</button>
                <label className="btn btn-ghost" style={{ cursor: 'pointer' }}>{t.settings.import}
                  <input type="file" accept=".json,application/json" hidden onChange={onImport} />
                </label>
              </div>
              <p className="config-note">{t.settings.backupNote}</p>
            </div>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>{t.common.cancel}</button>
            <button type="submit" className="btn btn-primary">{t.common.save}</button>
          </div>
        </form>
      </DialogShell>
      <SecondFactorSetupDialog open={secondFactor.setupOpen} setup={secondFactor.setup} confirm={secondFactor.confirmSetup}
        onConfirmed={secondFactor.finishSetup} onClose={secondFactor.closeSetup} />
    </>
  )
}
