import type { ReactNode } from 'react'
import AmountCell from '../../components/AmountCell'
import DialogShell from '../../components/DialogShell'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import type { StudentLoanInputs } from '../../lib/studentloan'
import { m } from '../StudentLoan.messages'

/** The earliest a loan written off after 25 years could be due: it was lent after 1 September 2006. */
const FIRST_DUE = 2007

/** What is seldom changed: the loan's terms, the limit and the exchange rate. */
export default function RulesPanel({ open, inputs, writeoffYear, thisYear, onEdit, onClose, toasts }: {
  open: boolean
  inputs: StudentLoanInputs
  writeoffYear: number
  thisYear: number
  onEdit: (change: Partial<StudentLoanInputs>) => void
  onClose: () => void
  toasts?: ReactNode
}) {
  const t = useMessages(m).rules
  const row = (label: string, hint: string, field: ReactNode) => <div className="setting-row"><span><b>{label}</b><small>{hint}</small></span>{field}</div>
  const number = (label: string, hint: string, key: 'interest_rate' | 'se_threshold_gbp' | 'fx_sek_per_gbp' | 'salary_growth_pct', rest: { unit: string; decimals?: boolean; min?: number }) =>
    row(label, hint, <AmountCell label={label} value={inputs[key]} onChange={(value) => onEdit({ [key]: value })} {...rest} />)
  const years = Array.from({ length: thisYear + 2 - FIRST_DUE }, (_, n) => FIRST_DUE + n)
  // A saved year is always there, also one outside the list.
  if (!years.includes(inputs.first_due_year)) years.push(inputs.first_due_year)
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose}>
      <PanelHeader title={t.title} />
      <PanelBody>
        {row(t.firstDue, t.firstDueHint(writeoffYear),
          <select className="select" aria-label={t.firstDue} value={inputs.first_due_year} onChange={(event) => onEdit({ first_due_year: Number(event.target.value) })}>
            {years.sort((a, b) => b - a).map((year) => <option key={year} value={year}>{year}</option>)}
          </select>)}
        {number(t.rate, t.rateHint, 'interest_rate', { unit: '%', decimals: true })}
        {number(t.threshold, t.thresholdHint, 'se_threshold_gbp', { unit: t.perYear })}
        <label className="setting-row sl-switch">
          <span><b>{t.flat}</b><small>{t.flatHint}</small></span>
          <input type="checkbox" role="switch" className="switch" checked={inputs.hold_threshold_flat} onChange={(event) => onEdit({ hold_threshold_flat: event.target.checked })} />
        </label>
        {number(t.fx, t.fxHint, 'fx_sek_per_gbp', { unit: 'kr', decimals: true, min: 0.01 })}
        {number(t.growth, t.growthHint, 'salary_growth_pct', { unit: '%', decimals: true })}
        {row(t.letter, t.letterHint, <AmountCell label={t.letter} unit={t.perMonth} value={inputs.slc_monthly_gbp ?? 0} onChange={(value) => onEdit({ slc_monthly_gbp: value || undefined })} />)}
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{t.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}
