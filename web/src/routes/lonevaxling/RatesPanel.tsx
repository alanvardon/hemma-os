import type { ReactNode } from 'react'
import AmountCell from '../../components/AmountCell'
import ChurchFee from '../../components/ChurchFee'
import DialogShell from '../../components/DialogShell'
import KommunPicker from '../../components/KommunPicker'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import { kr } from '../../lib/format'
import type { LonevaxlingInputs } from '../../lib/lonevaxling'
import { load as loadOther } from '../../lib/konsult-store'
import { writtenChurch } from '../../lib/municipal-fees'
import { ownRate, type KommunTax } from '../../lib/municipal-tax'
import type { SwedishFigures } from '../../lib/yearly-figures'
import { m } from '../Lonevaxling.messages'

/** The two rates that are seldom changed. */
export default function RatesPanel({ open, inputs, figures, year, taxYear, onEdit, onKommun, onClose, toasts }: {
  open: boolean
  inputs: LonevaxlingInputs
  figures: SwedishFigures
  year: number
  /** The year of the kommun's tax: this one, whatever `figures` are for. */
  taxYear: number
  onEdit: (change: Partial<LonevaxlingInputs>) => void
  onKommun: (kommun: KommunTax) => void
  onClose: () => void
  toasts?: ReactNode
}) {
  const t = useMessages(m).rates
  const other = { name: t.otherTool, load: loadOther }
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
        <KommunPicker kommun={inputs.kommun} ratePct={inputs.municipalTaxPct} year={taxYear} onPick={onKommun} />
        {row(t.municipal, t.municipalHint, inputs.municipalTaxPct, (rate) => { if (rate !== inputs.municipalTaxPct) onEdit({ ...ownRate(rate), ...writtenChurch(inputs, taxYear) }) })}
        <ChurchFee kommun={inputs.kommun} church={inputs.church} year={taxYear} other={other} onChange={(church) => onEdit({ church })} />
        <p className="panel-note lv-rate-note">{t.stateNote(kr(figures.skiktgrans), year)}</p>
        {row(t.uplift, t.upliftHint, inputs.upliftPct, (upliftPct) => onEdit({ upliftPct }))}
        <p className="panel-note lv-rate-note">{t.upliftNote}</p>
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{t.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}
