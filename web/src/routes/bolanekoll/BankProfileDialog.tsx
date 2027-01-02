import { useEffect, useState } from 'react'
import DialogShell from '../../components/DialogShell'
import Segmented from '../../components/Segmented'
import type { Bank, CatalogBank, EffectiveBankProfile, EffectiveConvention } from '../../lib/mortgage'
import BankPicker, { type BankSelection } from './BankPicker'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { m, saveErrorText, type BolanekollMessages } from './messages'

// What a profile save intends: which bank the agreement points at (null = keep
// the current one) and the household's convention locks. Opening the modal never
// saves — the parent commits this on the explicit Spara press.
// A field is present only when the owner changed its control, so a save never
// touches the ones they left alone.
export interface BankProfileSaveInput {
  selection: BankSelection
  year_basis?: 360 | 365 | null
  billing?: 'month-end' | 'fixed' | null
  charge_basis?: 'days' | 'monthly' | null
}

type YearBasisChoice = 'auto' | '360' | '365'
type BillingChoice = 'auto' | 'month-end' | 'fixed'
type ChargeBasisChoice = 'auto' | 'days' | 'monthly'

// What the forecast uses now and where it comes from, so that Auto is never a
// riddle: "Bankens regler: 30 dagar/mån".
function inUse(c: EffectiveConvention<keyof BolanekollMessages['profile']['values']>, t: BolanekollMessages): string {
  return t.profile.inUse(t.profile.sources[c.source], t.profile.values[c.value])
}

// The bank-profile modal owns bank selection and the household's own choices.
// Auto follows the bank's rules (lib/bank-rules.ts), which are read-only here.
export default function BankProfileDialog({
  open, bank, banks, catalogBanks, effective, agreementCount, onSave, onClose,
}: {
  open: boolean
  bank: Bank | null
  banks: Bank[]
  catalogBanks: CatalogBank[]
  effective: EffectiveBankProfile | null
  agreementCount: number
  onSave: (input: BankProfileSaveInput) => Promise<void>
  onClose: () => void
}) {
  const t = useMessages(m)
  const { lang } = useLang()
  const p = t.profile
  const [selection, setSelection] = useState<BankSelection>(null)
  const [customLabel, setCustomLabel] = useState('')
  const [yearBasis, setYearBasis] = useState<YearBasisChoice>('auto')
  const [billing, setBilling] = useState<BillingChoice>('auto')
  const [chargeBasis, setChargeBasis] = useState<ChargeBasisChoice>('auto')
  // The choice each control opened on, so `submit` can tell what the owner changed.
  const [initialYearBasis, setInitialYearBasis] = useState<YearBasisChoice>('auto')
  const [initialBilling, setInitialBilling] = useState<BillingChoice>('auto')
  const [initialChargeBasis, setInitialChargeBasis] = useState<ChargeBasisChoice>('auto')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Reset the form from the current bank each time the modal opens — opening
  // must never mutate anything (plan 109 decision: opening never saves).
  useEffect(() => {
    if (!open) return
    setSelection(bank ? { kind: 'existing', bankId: bank.id } : null)
    setCustomLabel('')
    const yb = bank?.year_basis_source === 'declared' && (bank.year_basis === 360 || bank.year_basis === 365)
      ? (String(bank.year_basis) as YearBasisChoice) : 'auto'
    const bi = bank?.billing_source === 'declared' && (bank.billing === 'month-end' || bank.billing === 'fixed')
      ? bank.billing : 'auto'
    const cb = bank?.charge_basis_source === 'declared' && (bank.charge_basis === 'days' || bank.charge_basis === 'monthly')
      ? bank.charge_basis : 'auto'
    setYearBasis(yb); setInitialYearBasis(yb)
    setBilling(bi); setInitialBilling(bi)
    setChargeBasis(cb); setInitialChargeBasis(cb)
    setSaving(false)
    setError(null)
  }, [open, bank])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const input: BankProfileSaveInput = { selection }
      if (yearBasis !== initialYearBasis) input.year_basis = yearBasis === 'auto' ? null : (Number(yearBasis) as 360 | 365)
      if (billing !== initialBilling) input.billing = billing === 'auto' ? null : billing
      if (chargeBasis !== initialChargeBasis) input.charge_basis = chargeBasis === 'auto' ? null : chargeBasis
      await onSave(input)
      onClose()
    } catch (err) {
      // The modal STAYS OPEN and shows the failure — a throwing store is not
      // enough; the user must see the save didn't land (plan write-semantics gate).
      setError(saveErrorText(err, lang))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogShell open={open} onClose={onClose} className="bk-dialog" ariaLabel={p.title}>
      <form className="dialog-body" onSubmit={submit}>
        <h3 className="dialog-title">{p.title}</h3>

        <div className="form-grid">
          <BankPicker banks={banks} catalogBanks={catalogBanks} selection={selection}
            customLabel={customLabel} onChange={setSelection} onCustomLabel={setCustomLabel} />
        </div>

        {agreementCount > 1 && (
          <p className="form-hint" role="note">
            {p.sharedBy(agreementCount)}
          </p>
        )}

        <div className="bankprofil-section">
          <div className="bankprofil-row-head">
            <span className="bankprofil-label">{p.yearBasis}</span>
            {effective && <span className="bankprofil-source">{inUse(effective.year_basis, t)}</span>}
          </div>
          <Segmented<YearBasisChoice>
            value={yearBasis}
            ariaLabel={p.yearBasis}
            onChange={setYearBasis}
            options={[
              { v: 'auto', label: p.auto },
              { v: '360', label: p.seg360 },
              { v: '365', label: p.seg365 },
            ]}
          />
        </div>

        <div className="bankprofil-section">
          <div className="bankprofil-row-head">
            <span className="bankprofil-label">{p.billing}</span>
            {effective && <span className="bankprofil-source">{inUse(effective.billing, t)}</span>}
          </div>
          <Segmented<BillingChoice>
            value={billing}
            ariaLabel={p.billing}
            onChange={setBilling}
            options={[
              { v: 'auto', label: p.auto },
              { v: 'month-end', label: p.monthEnd },
              { v: 'fixed', label: p.fixedDay },
            ]}
          />
        </div>

        <div className="bankprofil-section">
          <div className="bankprofil-row-head">
            <span className="bankprofil-label">{p.chargeBasis}</span>
            {effective && <span className="bankprofil-source">{inUse(effective.charge_basis, t)}</span>}
          </div>
          <Segmented<ChargeBasisChoice>
            value={chargeBasis}
            ariaLabel={p.chargeBasis}
            onChange={setChargeBasis}
            options={[
              { v: 'auto', label: p.auto },
              { v: 'days', label: p.perDay },
              { v: 'monthly', label: p.fixedMonth },
            ]}
          />
        </div>

        <p className="form-hint">
          {p.hint}
        </p>

        {error && <p className="dialog-error" role="alert">{error}</p>}

        <div className="dialog-actions">
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t.common.cancel}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t.common.saving : t.common.save}</button>
        </div>
      </form>
    </DialogShell>
  )
}
