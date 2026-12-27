// The Finishes tray (plan 212): floor, ceiling panelling, rafters and walls as
// samples to pick, and the knee walls and insulation bay by bay. A sample under
// the mouse, or with the keyboard on it, is shown in the room before it is
// chosen. The scene owns the real textures; the samples lay a grey picture of
// the same grain (public/vindsplanen/swatch) over the option's colour.

import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { Geometry } from '../../../lib/husplanen/attic'
import { MATERIAL_OPTIONS, type MaterialCategory } from '../../../lib/husplanen/items'
import type { Materials, PlanV2 } from '../../../lib/husplanen/plan'
import { mu } from '../menuMessages'
import { m } from '../messages'
import BayGrid from './BayGrid'
import { Tray } from './Surface'

// flat swatch colour per option id (v41 MATS); the names are in messages.ts.
const COLOR: Record<MaterialCategory, Record<string, string>> = {
  floor: { oak: '#b98c5a', whiteoak: '#dcc8a8', pine: '#d6aa72', smoked: '#6e4b31', grey: '#aba59c', lino: '#8e9f88', chip: '#c8a679' },
  panel: { pine: '#dcc093', white: '#efede7', grey: '#cdd2ce', green: '#3e5a4b', board: '#f2f0eb' },
  rafter: { natural: '#ae8864', white: '#efece6', black: '#2b2826', ceiling: '#d8d4cc' },
  walls: { white: '#eeebe5', warm: '#ece2d3', sage: '#a8b49f', clay: '#c79f86', navy: '#36455c', pine: '#dcc093' },
}

type Grain = 'oak' | 'pine' | 'panel' | 'chip'
/** The grain an option shows; none for what is plain: lino, plasterboard and painted walls. */
const GRAIN: Record<MaterialCategory, Record<string, Grain>> = {
  floor: { oak: 'oak', whiteoak: 'oak', pine: 'pine', smoked: 'pine', grey: 'oak', chip: 'chip' },
  panel: { pine: 'panel', white: 'panel', grey: 'panel', green: 'panel' },
  rafter: { natural: 'pine' },
  walls: { pine: 'panel' },
}
const sample = (cat: MaterialCategory, key: string) => {
  const grain = GRAIN[cat][key]
  return {
    backgroundColor: COLOR[cat][key] ?? '#ccc',
    ...(grain && { backgroundImage: `url(${import.meta.env.BASE_URL}vindsplanen/swatch/${grain}.jpg)` }),
  }
}

type TabId = MaterialCategory | 'build'
const TABS: readonly TabId[] = [...(Object.keys(MATERIAL_OPTIONS) as MaterialCategory[]), 'build']

export default function FinishesTray({ geo, plan, onChange, onPreview, onCost }: {
  geo: Geometry
  plan: PlanV2
  onChange: (next: PlanV2) => void
  /** Show these finishes in the room without choosing them; null for the plan's own. */
  onPreview: (materials: Materials | null) => void
  onCost: () => void
}) {
  const t = useMessages(mu)
  const tm = useMessages(m).materials
  const [tab, setTab] = useState<TabId>('floor')
  const id = useId()
  useEffect(() => () => onPreview(null), [tab, onPreview])

  /** The arrow keys go between the tabs, as in any row of tabs. */
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]
    setTab(next)
    e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus()
  }

  return (
    <Tray label={t.finishes.aria} className="vp-finishes">
      <div className="vp-tray-top">
        <div className="vp-tabs" role="tablist" aria-label={t.finishes.aria} onKeyDown={onKeyDown}>
          {TABS.map((v) => (
            <button
              key={v} type="button" role="tab" data-tab={v} id={`${id}-${v}`}
              aria-selected={v === tab} aria-controls={`${id}-panel`} tabIndex={v === tab ? 0 : -1}
              onClick={() => setTab(v)}
            >
              {v === 'build' ? t.finishes.build : tm.category[v]}
            </button>
          ))}
        </div>
        <button type="button" className="vp-text" onClick={onCost}>{t.drawers.cost}</button>
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === 'build' ? (
          <BayGrid geo={geo} plan={plan} onChange={onChange} />
        ) : (
          <div className="vp-swatches" onPointerLeave={() => onPreview(null)}>
            {MATERIAL_OPTIONS[tab].map((key) => {
              const on = plan.materials[tab] === key
              const materials = { ...plan.materials, [tab]: key }
              return (
                <button
                  key={key} type="button" aria-pressed={on}
                  onPointerEnter={(e) => { if (e.pointerType === 'mouse') onPreview(on ? null : materials) }}
                  onFocus={() => onPreview(on ? null : materials)}
                  onBlur={() => onPreview(null)}
                  onClick={() => { onPreview(null); if (!on) onChange({ ...plan, materials }) }}
                >
                  <i style={sample(tab, key)} aria-hidden="true" />
                  {tm.option[tab]?.[key] ?? key}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </Tray>
  )
}
