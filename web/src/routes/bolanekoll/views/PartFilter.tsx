import Segmented from '../../../components/Segmented'
import { SHEET_QUERY } from '../../../components/sheetQuery'
import { useMedia } from '../../../lib/useMedia'

/** Chooses one loan part, or all: a dropdown on a phone, where the names would
 *  wrap over several rows, else buttons. Only one of them is ever on the page. */
export default function PartFilter({ value, options, onChange, ariaLabel }: {
  value: string; options: { v: string; label: string }[]; onChange: (v: string) => void; ariaLabel: string
}) {
  const phone = useMedia(SHEET_QUERY)
  if (!phone) return <Segmented value={value} options={options} onChange={onChange} ariaLabel={ariaLabel} />
  return (
    <select className="select part-filter" value={value} aria-label={ariaLabel} onChange={e => onChange(e.target.value)}>
      {options.map(o => <option key={o.v} value={o.v}>{o.label}</option>)}
    </select>
  )
}
