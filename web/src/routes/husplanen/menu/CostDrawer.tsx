// "Quantities and cost" (plan 150, new form in plan 212): the areas of the
// finishes, a price per m² for each, and what they come to. The numbers come
// from lib/husplanen/quantities.ts; a price that cannot be read is never
// corrected: the text stays, with a message, and the stored price is untouched.

import { useMemo, useState } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { Geometry } from '../../../lib/husplanen/attic'
import { PRICES_NONE, type PlanV2, type PriceKey } from '../../../lib/husplanen/plan'
import { costLines, costTotal, quantities, ZERO_M2 } from '../../../lib/husplanen/quantities'
import { fmt, fmtKr } from '../fmt'
import { mu } from '../menuMessages'
import { m } from '../messages'

/** Parses a price as typed: "450", "450,5", "1 250". '' = not entered (null); invalid = undefined (never corrected). */
function parsePrice(text: string): number | null | undefined {
  const t = text.replace(/\s/g, '').replace(',', '.')
  if (t === '') return null
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) return undefined
  const v = Number(t)
  return Number.isFinite(v) ? v : undefined
}

function PriceRow({ k, m2, price, kr, onPrice }: { k: PriceKey; m2: number; price: number | null; kr: number | null; onPrice: (v: number | null) => void }) {
  const t = useMessages(m).materials
  const tc = useMessages(mu).cost
  const id = `vp-price-${k}`
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && parsePrice(draft) === undefined
  const commit = () => {
    if (draft === null) return
    const v = parsePrice(draft)
    if (v === undefined) return // keep the text and the message; the stored price is untouched
    setDraft(null)
    if (v !== price) onPrice(v)
  }
  return (
    <div className="vp-costline" data-line={k}>
      <label htmlFor={id}>{t.line[k].label}</label>
      <small>{fmt(m2, 1)}&nbsp;m²</small>
      <span className="vp-box">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-err` : `${id}-unit`}
          value={draft ?? (price === null ? '' : String(price).replace('.', ','))}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
        />
        <span className="vp-unit" id={`${id}-unit`}>{tc.perM2}</span>
      </span>
      <output htmlFor={id} className={kr === null ? 'is-none' : undefined}>{kr === null ? tc.noPrice : fmtKr(kr)}</output>
      {invalid && <p id={`${id}-err`} role="alert">{t.invalid}</p>}
    </div>
  )
}

export default function CostDrawer({ geo, plan, onChange }: { geo: Geometry; plan: PlanV2; onChange: (next: PlanV2) => void }) {
  const t = useMessages(m).materials
  const tc = useMessages(mu).cost
  const lines = useMemo(() => costLines(quantities(geo, plan), plan.prices), [geo, plan])
  const shown = lines.filter((l) => Math.abs(l.m2) >= ZERO_M2)
  const total = costTotal(lines)
  // No priced line with area: the total would be a meaningless 0 kr, so show no figure.
  const nothingPriced = total.missing.length > 0 && shown.every((l) => l.kr === null)
  return (
    <div className="vp-cost">
      {shown.map((l) => (
        <PriceRow
          key={l.key}
          k={l.key}
          m2={l.m2}
          price={l.price}
          kr={l.kr}
          onPrice={(v) => onChange({ ...plan, prices: { ...PRICES_NONE, ...plan.prices, [l.key]: v } })}
        />
      ))}
      {nothingPriced ? (
        <p className="vp-lead">{tc.enter}</p>
      ) : (
        <>
          <p className="vp-total"><span>{tc.total}</span><b>{fmtKr(total.kr)}</b></p>
          {total.missing.length > 0 && <p className="vp-quiet">{tc.missing(total.missing.map((k) => t.line[k].word).join(', '))}</p>}
        </>
      )}
      <p className="vp-quiet">{tc.vat}</p>
      <details>
        <summary>{t.counted}</summary>
        <ul>
          {shown.map((l) => <li key={l.key}><b>{t.line[l.key].label}.</b> {t.line[l.key].counts}</li>)}
        </ul>
        <p className="vp-quiet">{t.gross}</p>
      </details>
    </div>
  )
}
