// Material: floor, ceiling panelling, rafters and walls (v41 Materials tab).
// The scene owns the real textures; the swatches here are flat colours that
// only hint at the choice. The ids are the plan's (lib/husplanen/items.ts).

import { useMemo, useState } from 'react'
import type { Geometry } from '../../lib/husplanen/attic'
import { MATERIAL_OPTIONS, type MaterialCategory } from '../../lib/husplanen/items'
import { PRICES_NONE, type PlanV2, type PriceKey } from '../../lib/husplanen/plan'
import { costLines, costTotal, quantities, ZERO_M2 } from '../../lib/husplanen/quantities'
import { useMessages } from '../../components/LanguageProvider'
import { fmt, fmtKr } from './fmt'
import { m } from './messages'
import BedroomModels from './BedroomModels'
import RoomFilePanel from './realistic/RoomFilePanel'
import type { RealisticRoomFile } from './realistic/useRealisticRoom'
import type { BedroomPack } from './useBedroomPack'

// flat swatch colour per option id (v41 MATS); the names are in messages.ts.
const COLOR: Record<MaterialCategory, Record<string, string>> = {
  floor: { oak: '#b98c5a', whiteoak: '#dcc8a8', pine: '#d6aa72', smoked: '#6e4b31', grey: '#aba59c', lino: '#8e9f88', chip: '#c8a679' },
  panel: { pine: '#dcc093', white: '#efede7', grey: '#cdd2ce', green: '#3e5a4b', board: '#f2f0eb' },
  rafter: { natural: '#ae8864', white: '#efece6', black: '#2b2826', ceiling: '#d8d4cc' },
  walls: { white: '#eeebe5', warm: '#ece2d3', sage: '#a8b49f', clay: '#c79f86', navy: '#36455c', pine: '#dcc093' },
}

/** Parses a price as typed: "450", "450,5", "1 250". '' = not entered (null); invalid = undefined (never corrected). */
function parsePrice(text: string): number | null | undefined {
  const t = text.replace(/[\s ]/g, '').replace(',', '.')
  if (t === '') return null
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) return undefined
  const v = Number(t)
  return Number.isFinite(v) ? v : undefined
}

function PriceRow({ k, m2, price, kr, onPrice }: { k: PriceKey; m2: number; price: number | null; kr: number | null; onPrice: (v: number | null) => void }) {
  const t = useMessages(m).materials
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
    <div className="vp-cost-line" data-line={k}>
      <label htmlFor={id}>{t.line[k].label}</label>
      <span className="vp-cost-area">{fmt(m2, 1)}&nbsp;m²</span>
      <span className="vp-cost-input">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-err` : undefined}
          value={draft ?? (price === null ? '' : String(price).replace('.', ','))}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
        />
        <span className="vp-unit">kr/m²</span>
      </span>
      <output className="vp-cost-amount" htmlFor={id}>
        {kr === null ? <span className="vp-cost-missing">{t.priceMissing}</span> : fmtKr(kr)}
      </output>
      {invalid && (
        <p className="vp-cost-err" id={`${id}-err`} role="alert">
          {t.invalid}
        </p>
      )}
    </div>
  )
}

function CostGroup({ geo, plan, onChange }: { geo: Geometry; plan: PlanV2; onChange: (next: PlanV2) => void }) {
  const t = useMessages(m).materials
  const lines = useMemo(() => costLines(quantities(geo, plan), plan.prices), [geo, plan])
  const total = costTotal(lines)
  // No priced line with area: the total would be a meaningless 0 kr, so show no figure.
  const noEstimate = total.missing.length > 0 && lines.every((l) => l.kr === null || Math.abs(l.m2) < ZERO_M2)
  return (
    <div className="vp-group" role="group" aria-labelledby="vp-cost-h">
      <h2 id="vp-cost-h">{t.title}</h2>
      <div className="vp-cost">
        {lines.map((l) => (
          <PriceRow
            key={l.key}
            k={l.key}
            m2={l.m2}
            price={l.price}
            kr={l.kr}
            onPrice={(v) => onChange({ ...plan, prices: { ...PRICES_NONE, ...plan.prices, [l.key]: v } })}
          />
        ))}
      </div>
      {noEstimate ? (
        <p className="vp-cost-total">{t.enterPrices}</p>
      ) : (
        <div className="vp-cost-total">
          <p>
            {t.estimated}<b>{fmtKr(total.kr)}</b>
          </p>
          {total.missing.length > 0 && <p className="vp-note">{t.missingFor(total.missing.map((k) => t.line[k].word).join(', '))}</p>}
        </div>
      )}
      <p className="vp-note">{t.vat}</p>
      <details className="vp-cost-counts">
        <summary>{t.counted}</summary>
        <ul>
          {lines.map((l) => (
            <li key={l.key}>
              <b>{t.line[l.key].label}.</b> {t.line[l.key].counts}
            </li>
          ))}
        </ul>
        <p className="vp-note">{t.gross}</p>
      </details>
    </div>
  )
}

export default function MaterialsPanel({ geo, plan, onChange, bedroom, room }: { bedroom?: BedroomPack; room?: RealisticRoomFile; geo: Geometry; plan: PlanV2; onChange: (next: PlanV2) => void }) {
  const t = useMessages(m).materials
  return (
    <div className="vp-pane">
      {bedroom && <BedroomModels bedroom={bedroom} />}
      {room && <RoomFilePanel room={room} />}
      {(Object.keys(MATERIAL_OPTIONS) as MaterialCategory[]).map((cat) => (
        <div className="vp-group" key={cat} role="group" aria-labelledby={`vp-mat-${cat}`}>
          <h2 id={`vp-mat-${cat}`}>{t.category[cat]}</h2>
          <div className="vp-swatches">
            {MATERIAL_OPTIONS[cat].map((key) => {
              const name = t.option[cat]?.[key] ?? key
              const color = COLOR[cat][key] ?? '#ccc'
              const on = plan.materials[cat] === key
              return (
                <button
                  key={key}
                  type="button"
                  className="vp-swatch"
                  aria-pressed={on}
                  onClick={() => {
                    if (!on) onChange({ ...plan, materials: { ...plan.materials, [cat]: key } })
                  }}
                >
                  <i style={{ background: color }} aria-hidden="true" />
                  <span>{name}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
      <CostGroup geo={geo} plan={plan} onChange={onChange} />
    </div>
  )
}
