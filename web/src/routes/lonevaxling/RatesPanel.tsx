import type { ReactNode } from 'react'
import AmountCell from '../../components/AmountCell'
import DialogShell from '../../components/DialogShell'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import { kr } from '../../lib/format'
import type { LonevaxlingInputs } from '../../lib/lonevaxling'
import type { SwedishFigures } from '../../lib/yearly-figures'
import { m } from '../Lonevaxling.messages'

/** The two rates that are seldom changed. */
export default function RatesPanel({ open, inputs, figures, year, onEdit, onClose, toasts }: {
  open: boolean
  inputs: LonevaxlingInputs
  figures: SwedishFigures
  year: number
  onEdit: (change: Partial<LonevaxlingInputs>) => void
  onClose: () => void
  toasts?: ReactNode
}) {
  const t = useMessages(m).rates
  const row = (label: string, hint: string, value: number, set: (value: number) => void) => (
    <div className="setting-row">
      <span><b>{label}</b><small>{hint}</small></span>
      <AmountCell label={label} unit="%" decimals max={100} value={value} onChange={set} />
    </div>
  )
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose}>
      <PanelHeader title={t.title} />
      <PanelBody>
        {row(t.municipal, t.municipalHint, inputs.municipalTaxPct, (municipalTaxPct) => onEdit({ municipalTaxPct }))}
        <p className="panel-note lv-rate-note">{t.stateNote(kr(figures.skiktgrans), year)}</p>
        {row(t.uplift, t.upliftHint, inputs.upliftPct, (upliftPct) => onEdit({ upliftPct }))}
        <p className="panel-note lv-rate-note">{t.upliftNote}</p>
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{t.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}
