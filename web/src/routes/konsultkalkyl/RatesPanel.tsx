import type { ReactNode } from 'react'
import AmountCell from '../../components/AmountCell'
import ChurchFee from '../../components/ChurchFee'
import DialogShell from '../../components/DialogShell'
import KommunPicker from '../../components/KommunPicker'
import { useMessages } from '../../components/LanguageProvider'
import { PanelBody, PanelFooter, PanelHeader } from '../../components/PanelParts'
import type { KonsultInputs, KonsultNumber } from '../../lib/konsult'
import { load as loadOther } from '../../lib/lonevaxling-store'
import { writtenChurch } from '../../lib/municipal-fees'
import { ownRate, type KommunTax } from '../../lib/municipal-tax'
import { m } from '../Konsultkalkyl.messages'

/** The rates of the year. Only the kommun is often changed. */
export default function RatesPanel({ open, inputs, year, taxYear, onEdit, onKommun, onClose, toasts }: {
  open: boolean
  inputs: KonsultInputs
  /** The income year of the figures. */
  year: number
  /** The year of the kommun's tax: this one, whatever the figures are for. */
  taxYear: number
  onEdit: (change: Partial<KonsultInputs>) => void
  onKommun: (kommun: KommunTax) => void
  onClose: () => void
  toasts?: ReactNode
}) {
  const t = useMessages(m).rates
  const other = { name: t.otherTool, load: loadOther }
  const row = (label: string, hint: string, key: KonsultNumber, set = (value: number) => onEdit({ [key]: value } as Partial<KonsultInputs>)) => (
    <div className="setting-row">
      <span><b>{label}</b><small>{hint}</small></span>
      {key === 'dividendAllowance' ? <AmountCell label={label} value={inputs[key]} onChange={set} /> : <AmountCell label={label} unit="%" decimals max={100} value={inputs[key]} onChange={set} />}
    </div>
  )
  return (
    <DialogShell variant="panel" modal={false} open={open} onClose={onClose}>
      <PanelHeader title={t.title(year)} />
      <PanelBody>
        <KommunPicker kommun={inputs.kommun} ratePct={inputs.municipalTaxPct} year={taxYear} onPick={onKommun} />
        {row(t.municipal, t.municipalHint, 'municipalTaxPct', (rate) => { if (rate !== inputs.municipalTaxPct) onEdit({ ...ownRate(rate), ...writtenChurch(inputs, taxYear) }) })}
        <ChurchFee kommun={inputs.kommun} church={inputs.church} year={taxYear} other={other} onChange={(church) => onEdit({ church })} />
        <p className="panel-note kk-rate-note">{t.note(year)}</p>
        {row(t.employerFee, t.employerFeeHint, 'employerFeePct')}
        {row(t.sarskild, t.sarskildHint, 'sarskildLoneskattPct')}
        {row(t.corporate, t.corporateHint, 'corporateTaxPct')}
        {row(t.allowance, t.allowanceHint, 'dividendAllowance')}
        {row(t.dividend, t.dividendHint, 'dividendTaxPct')}
      </PanelBody>
      <PanelFooter><button type="button" className="btn btn-primary" onClick={onClose}>{t.done}</button></PanelFooter>
      {toasts}
    </DialogShell>
  )
}
