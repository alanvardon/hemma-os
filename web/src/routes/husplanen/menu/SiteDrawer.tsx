// "Compass and place" (plan 144, new form in plan 212): which way the garden
// end of the house points, and roughly where the house is. The real sun uses
// both. Shared with the household, like the rest of the plan.

import { useId } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { PlanV2, Site } from '../../../lib/husplanen/plan'
import { mu } from '../menuMessages'
import { patchSite } from '../planOps'
import NumBox from './NumBox'

/** The nearest of the eight points of the compass, 0 = north. */
const pointOf = (bearing: number) => Math.round((((bearing % 360) + 360) % 360) / 45) % 8

export default function SiteDrawer({ plan, onChange }: { plan: PlanV2; onChange: (next: PlanV2) => void }) {
  const t = useMessages(mu).site
  const id = useId()
  const { ridgeBearing, lat, lon } = plan.options.site
  const set = (patch: Partial<Site>) => onChange(patchSite(plan, patch))
  const says = `${t.compass[pointOf(ridgeBearing)]}, ${ridgeBearing}°`
  return (
    <div className="vp-site">
      <p className="vp-quiet">{t.intro}</p>
      <svg className="vp-compass" viewBox="-110 -110 220 220" width="220" height="220" aria-hidden="true">
        <circle className="is-ring" r="84" />
        {[[0, -94], [98, 4], [0, 102], [-98, 4]].map(([x, y], i) => (
          <text key={i} x={x} y={y} textAnchor="middle" className={i ? undefined : 'is-north'}>{t.letters[i]}</text>
        ))}
        {Array.from({ length: 24 }, (_, i) => <path key={i} className="is-tick" d={`M0 -84v${i % 6 ? 5 : 10}`} transform={`rotate(${i * 15})`} />)}
        <g className="is-house" transform={`rotate(${ridgeBearing})`}>
          <rect x="-22" y="-52" width="44" height="104" rx="3" />
          <path d="M0 -52V52" />
          <path className="is-arrow" d="M-8 -60L0 -72L8 -60" />
          <g transform={`translate(0 -30) rotate(${-ridgeBearing})`}><text y="4" textAnchor="middle">{t.garden}</text></g>
        </g>
      </svg>
      <div className="vp-slide">
        <label htmlFor={id}>{t.points}</label>
        <output htmlFor={id}>{says}</output>
        <input id={id} type="range" min={0} max={359} step={1} value={ridgeBearing} aria-valuetext={says} onChange={(e) => set({ ridgeBearing: Number(e.target.value) })} />
      </div>
      <h3>{t.place}</h3>
      <div className="vp-nums">
        <NumBox label={t.lat} value={lat} min={55} max={69} decimals={1} unit="°N" onChange={(v) => set({ lat: v })} />
        <NumBox label={t.lon} value={lon} min={10} max={25} decimals={1} unit="°E" onChange={(v) => set({ lon: v })} />
      </div>
      <p className="vp-quiet">{t.note}</p>
    </div>
  )
}
