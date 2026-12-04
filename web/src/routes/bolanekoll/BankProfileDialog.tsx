import { useEffect, useState } from 'react'
import DialogShell from '../../components/DialogShell'
import Segmented from '../../components/Segmented'
import { money } from '../../lib/format'
import type { Bank, CatalogBank, EffectiveBankProfile, BankProfileSuggestion, ConventionSource, ConventionDriftWarning, ProfileFit } from '../../lib/mortgage'
import BankPicker, { type BankSelection } from './BankPicker'
import { useLang, useMessages } from '../../components/LanguageProvider'
import { m, saveErrorText, type BolanekollMessages } from './messages'

// What a profile save intends: which bank the agreement points at (null = keep
// the current one) and the household's convention locks. Opening the modal never
// saves — the parent commits this on the explicit Spara press.
// A field is present only when the owner actually touched its control this
// session — see the touched-vs-initial diff in `submit` below. Omitting an
// untouched field (rather than sending its Auto-mapped null) matters the
// moment a control shows Auto because the stored value is merely 'detected',
// not 'declared': a save that resent every field unconditionally would erase
// that undeclared-but-fitted value back to null, silently undoing plan 128's
// write-once guarantee for the two fields the owner never meant to touch.
export interface BankProfileSaveInput {
  selection: BankSelection
  year_basis?: 360 | 365 | null
  billing?: 'month-end' | 'fixed' | null
  charge_basis?: 'days' | 'monthly' | null
}

type YearBasisChoice = 'auto' | '360' | '365'
type BillingChoice = 'auto' | 'month-end' | 'fixed'
type ChargeBasisChoice = 'auto' | 'days' | 'monthly'

function sourceLabel(src: ConventionSource, t: BolanekollMessages): string {
  return t.profile.sources[src]
}

function conventionValueLabel(v: ConventionDriftWarning['held'], t: BolanekollMessages): string {
  const l = t.profile.values
  switch (v) {
    case 360: return l.y360
    case 365: return l.y365
    case 'month-end': return l.monthEnd
    case 'fixed': return l.fixed
    case 'days': return l.days
    case 'monthly': return l.monthly
  }
}

// Which profile the fresh evidence contradicts (t.profile.against). 'detected'
// is a value a previous load FITTED AND STORED (plan 128) — it is the
// household's own record, not the catalogue's, and must not be attributed to
// the catalogue.
function driftLabel(d: ConventionDriftWarning, t: BolanekollMessages): string {
  return t.profile.drift(
    t.profile.fields[d.field],
    t.profile.against[d.against],
    conventionValueLabel(d.held, t),
    conventionValueLabel(d.observed, t),
    conventionValueLabel(d.effective, t),
  )
}

// The bank-profile modal owns bank selection and the convention locks. Catalogue
// values are read-only identity; the household's own locks are the only editable
// controls. Drift (fresh evidence contradicting a lock or the catalogue value)
// is explained here in full — the card only badges it.
export default function BankProfileDialog({
  open, bank, banks, catalogBanks, effective, suggestion, agreementCount, fit, onSave, onClose,
}: {
  open: boolean
  bank: Bank | null
  banks: Bank[]
  catalogBanks: CatalogBank[]
  effective: EffectiveBankProfile | null
  suggestion: BankProfileSuggestion | null
  agreementCount: number
  fit: ProfileFit | null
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
  // The choice each control opened on, so `submit` can tell an owner EDIT
  // apart from a field that merely rendered as Auto because it holds an
  // undeclared 'detected'/'catalog'/'default' value — see BankProfileSaveInput.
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

  // "Lås detta" — the learner is confident and the current value isn't already
  // locked to it. Only offered for a /360 year-basis reading (365 is the default
  // and needs no lock).
  const suggestYb = suggestion?.year_basis
  const offerLockYb = !!suggestYb && suggestYb.confident && suggestYb.value === 360 && yearBasis !== '360'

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
            {effective && <span className="bankprofil-source">{sourceLabel(effective.year_basis.source, t)}</span>}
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
          {offerLockYb && (
            <p className="bankprofil-suggest">
              {p.suggests360}
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setYearBasis('360')}>{p.lock}</button>
            </p>
          )}
        </div>

        <div className="bankprofil-section">
          <div className="bankprofil-row-head">
            <span className="bankprofil-label">{p.billing}</span>
            {effective && <span className="bankprofil-source">{sourceLabel(effective.billing.source, t)}</span>}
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
            {effective && <span className="bankprofil-source">{sourceLabel(effective.charge_basis.source, t)}</span>}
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

        {fit && (
          <p className="bankprofil-evidence">
            {fit.proven
              ? p.proven(fit.covered, money(fit.residual))
              : p.unproven(fit.covered, money(fit.residual))}
          </p>
        )}

        {effective && effective.drift.length > 0 && (
          <div className="bankprofil-drift" role="status">
            {effective.drift.map((d, i) => <p key={i}>⚠ {driftLabel(d, t)}</p>)}
          </div>
        )}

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
