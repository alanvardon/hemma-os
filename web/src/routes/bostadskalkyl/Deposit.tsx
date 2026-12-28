import AmountSlider from '../../components/AmountSlider'
import { useMessages } from '../../components/LanguageProvider'
import { m } from '../Bostadskalkyl.messages'
import { kr, pct, type Shown } from './shared'

/** The down payment, and whether it is as much as it has to be. */
export default function Deposit({ shown: { inputs, constants, figures: f, setField } }: { shown: Shown }) {
  const t = useMessages(m).month
  const least = constants.minDownPaymentPct
  const low = inputs.newPrice > 0 && f.depositPct < least
  return (
    <AmountSlider label={t.deposit} value={inputs.deposit} onChange={(value) => setField('deposit', value)} least={2_000_000} round={500_000} step={10_000}>
      <p>{t.depositOf(pct(f.depositPct))} · <span className={low ? 'is-warn' : undefined}>{low ? t.depositLow(least, kr(inputs.newPrice * least / 100)) : t.depositMin(least)}</span></p>
    </AmountSlider>
  )
}
