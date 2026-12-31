import { useEffect, useId, useState } from 'react'
import { withDecimals } from '../lib/format'
import { burialFee, churchFee, type ChurchChoice, type FeeChoice } from '../lib/municipal-fees'
import AmountCell from './AmountCell'
import { m } from './ChurchFee.messages'
import { useMessages } from './LanguageProvider'

/** 0,77 % or 0,293 %: a third decimal only when there is one. */
const rate = (value: number) => withDecimals(value, Math.round(value * 1000) % 10 ? 3 : 2) + '\u00a0%'

/** The fees beside the kommun's tax: the burial fee, which everyone pays, and the church
 *  fee for those who are members. The parish is chosen only where it matters. */
export default function ChurchFee({ kommun, church, year, other, onChange }: FeeChoice & {
  year: number
  /** Another tool, whose parish can be used here too. */
  other: { name: string; load: () => Promise<FeeChoice | null> }
  onChange: (church: ChurchChoice | undefined) => void
}) {
  const t = useMessages(m)
  const about = useId()
  const burial = burialFee(kommun, year)
  const fee = churchFee({ kommun, church }, year)
  const choosing = !!fee?.parishes.length && fee.pct === null

  const [found, setFound] = useState<FeeChoice | null>(null)
  const { load, name } = other
  useEffect(() => {
    if (!choosing) return
    let alive = true
    // Only a shortcut: without it the parish is chosen in the list.
    load().then((saved) => { if (alive) setFound(saved) }, () => {})
    return () => { alive = false }
  }, [choosing, load])
  const same = choosing && found?.kommun === kommun ? fee.parishes.find((one) => one.name === found?.church?.parish) : undefined

  const says = fee?.pct != null && fee.year !== null && (fee.missing ? t.missing(year, fee.year, rate(fee.pct)) : (fee.parishes.length ? t.follows : t.same)(rate(fee.pct), fee.year))
  return (
    <div className="church-fee">
      <p className="panel-note">{burial.missing ? t.burialMissing(year, burial.year, rate(burial.pct)) : t.burial(rate(burial.pct), burial.year)}</p>
      <label className="setting-row">
        <span><b>{t.member}</b><small>{t.memberText}</small></span>
        <input type="checkbox" role="switch" className="switch" checked={!!church} onChange={(event) => onChange(event.target.checked ? {} : undefined)} />
      </label>
      {fee && fee.parishes.length > 0 && (
        <div className="church-parish">
          <label htmlFor={about + '-parish'}>{t.parish}</label>
          <select id={about + '-parish'} className="select" aria-describedby={about} value={fee.pct === null ? '' : church?.parish} onChange={(event) => onChange({ parish: event.target.value })}>
            {fee.pct === null && <option value="" disabled>{t.choose}</option>}
            {fee.parishes.map((one) => <option key={one.name} value={one.name}>{one.name} · {rate(one.pct)}</option>)}
          </select>
          {same && <button type="button" className="link-btn" onClick={() => onChange({ parish: same.name })}>{t.use(same.name, name)}</button>}
        </div>
      )}
      {fee && fee.year === null && (
        <div className="setting-row">
          <span><b>{t.written}</b><small>{t.writtenText}</small></span>
          <AmountCell label={t.written} unit="%" decimals max={100} value={fee.pct ?? 0} onChange={(pct) => onChange({ pct })} />
        </div>
      )}
      <p id={about} role="status" className={'panel-note' + (choosing ? ' is-warn' : '')}>
        {choosing ? (fee.gone && church?.parish ? t.gone(church.parish, fee.year ?? year) : t.unknown) : says}
      </p>
    </div>
  )
}
