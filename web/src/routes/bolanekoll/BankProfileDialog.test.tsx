// @vitest-environment jsdom
// The Bankprofil modal: what the forecast uses now, and the owner's own choices.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import BankProfileDialog from './BankProfileDialog'
import { effectiveBankProfile } from '../../lib/mortgage'
import type { Bank, CatalogBank, EffectiveBankProfile } from '../../lib/mortgage'

const bank: Bank = {
  id: 'b1', created_at: '2026-01-01', label: 'Danske',
  year_basis: null, year_basis_source: null,
  billing: null, billing_source: null,
  charge_basis: null, charge_basis_source: null,
  catalog_id: null,
}

const catalogBanks: CatalogBank[] = []

function effectiveWith(overrides: Partial<{
  year_basis_source: EffectiveBankProfile['year_basis']['source']
  billing_source: EffectiveBankProfile['billing']['source']
  charge_basis_source: EffectiveBankProfile['charge_basis']['source']
}> = {}): EffectiveBankProfile {
  return {
    year_basis: { value: 365, source: overrides.year_basis_source ?? 'default' },
    billing: { value: 'month-end', source: overrides.billing_source ?? 'default' },
    charge_basis: { value: 'days', source: overrides.charge_basis_source ?? 'default' },
    banking_days: false,
  }
}

function renderDialog(overrides: {
  bank?: Bank
  effective?: EffectiveBankProfile | null
} = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined)
  render(
    <BankProfileDialog
      open
      bank={overrides.bank ?? bank}
      banks={[overrides.bank ?? bank]}
      catalogBanks={catalogBanks}
      effective={overrides.effective === undefined ? effectiveWith() : overrides.effective}
      agreementCount={1}
      onSave={onSave}
      onClose={() => {}}
    />,
  )
  return { onSave }
}

function dialog() {
  return screen.getByRole('dialog', { name: 'Bankprofil' })
}

describe('BankProfileDialog — Räntemodell control', () => {
  it.each([
    ['declared', 'Ditt val: ränta per dag'],
    ['bank', 'Bankens regler: ränta per dag'],
    ['default', 'Standard: ränta per dag'],
  ] as const)('shows the %s provenance chip for charge_basis', (source, label) => {
    renderDialog({ effective: effectiveWith({ charge_basis_source: source }) })
    const section = screen.getByText('Räntemodell').closest('.bankprofil-section')!
    expect(within(section as HTMLElement).getByText(label)).toBeInTheDocument()
  })

  it('says what the rules of a known bank are', () => {
    renderDialog({ effective: effectiveBankProfile({ ...bank, catalog_id: 'catalog-danske' }) })
    expect(screen.getByText('Bankens regler: 30 dagar/mån')).toBeInTheDocument()
    expect(screen.getByText('Bankens regler: månadsslut')).toBeInTheDocument()
  })

  it('renders the Auto/Ränta per dag/Fast månad options', () => {
    renderDialog()
    const group = screen.getByRole('radiogroup', { name: 'Räntemodell' })
    expect(within(group).getByRole('radio', { name: 'Auto' })).toBeInTheDocument()
    expect(within(group).getByRole('radio', { name: 'Ränta per dag' })).toBeInTheDocument()
    expect(within(group).getByRole('radio', { name: 'Fast månad' })).toBeInTheDocument()
  })

  it('pre-selects the declared value when opening on a bank with a declared charge_basis', () => {
    renderDialog({ bank: { ...bank, charge_basis: 'monthly', charge_basis_source: 'declared' } })
    const group = screen.getByRole('radiogroup', { name: 'Räntemodell' })
    expect(within(group).getByRole('radio', { name: 'Fast månad' })).toHaveAttribute('aria-checked', 'true')
  })

  it('pre-selects the declared 360 year_basis and month-end billing exactly as before (regression)', () => {
    renderDialog({
      bank: { ...bank, year_basis: 360, year_basis_source: 'declared', billing: 'month-end', billing_source: 'declared' },
    })
    expect(within(dialog()).getByRole('radio', { name: 'faktisk/360' })).toHaveAttribute('aria-checked', 'true')
    expect(within(dialog()).getByRole('radio', { name: 'Månadsslut' })).toHaveAttribute('aria-checked', 'true')
  })

  it('does not pre-select a value whose source is not declared (e.g. detected)', () => {
    renderDialog({ bank: { ...bank, charge_basis: 'monthly', charge_basis_source: 'detected' } })
    const group = screen.getByRole('radiogroup', { name: 'Räntemodell' })
    expect(within(group).getByRole('radio', { name: 'Auto' })).toHaveAttribute('aria-checked', 'true')
    expect(within(group).getByRole('radio', { name: 'Fast månad' })).toHaveAttribute('aria-checked', 'false')
  })

  it('touching nothing submits no field, so a save never clears a saved one', async () => {
    const user = userEvent.setup()
    const { onSave } = renderDialog()
    await user.click(within(dialog()).getByRole('button', { name: 'Spara' }))
    expect(onSave).toHaveBeenCalledTimes(1)
    const input = onSave.mock.calls[0][0]
    expect(input).not.toHaveProperty('year_basis')
    expect(input).not.toHaveProperty('billing')
    expect(input).not.toHaveProperty('charge_basis')
  })

  it('touching only Räntemodell submits charge_basis alone, leaving year_basis/billing untouched', async () => {
    const user = userEvent.setup()
    const { onSave } = renderDialog()
    await user.click(within(dialog()).getByRole('radio', { name: 'Ränta per dag' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Spara' }))
    expect(onSave).toHaveBeenCalledTimes(1)
    const input = onSave.mock.calls[0][0]
    expect(input.charge_basis).toBe('days')
    expect(input).not.toHaveProperty('year_basis')
    expect(input).not.toHaveProperty('billing')
  })

  it('submits the selected charge_basis, and year_basis/billing still submit correctly (regression)', async () => {
    const user = userEvent.setup()
    const { onSave } = renderDialog()
    await user.click(within(dialog()).getByRole('radio', { name: 'Ränta per dag' }))
    await user.click(within(dialog()).getByRole('radio', { name: 'faktisk/360' }))
    await user.click(within(dialog()).getByRole('radio', { name: 'Fast dag' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Spara' }))
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0][0]).toMatchObject({ year_basis: 360, billing: 'fixed', charge_basis: 'days' })
  })
})
