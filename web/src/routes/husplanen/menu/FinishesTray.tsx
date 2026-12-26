// The Finishes tray (plan 212): floor, ceiling panelling, rafters and walls as
// colours to pick, and the knee walls and insulation bay by bay. The scene
// owns the real textures; the swatches only hint at them.

import { useId, useState, type KeyboardEvent } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { Geometry } from '../../../lib/husplanen/attic'
import { MATERIAL_OPTIONS, type MaterialCategory } from '../../../lib/husplanen/items'
import type { PlanV2 } from '../../../lib/husplanen/plan'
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

type TabId = MaterialCategory | 'build'
const TABS: readonly TabId[] = [...(Object.keys(MATERIAL_OPTIONS) as MaterialCategory[]), 'build']

export default function FinishesTray({ geo, plan, onChange, onCost }: { geo: Geometry; plan: PlanV2; onChange: (next: PlanV2) => void; onCost: () => void }) {
  const t = useMessages(mu)
  const tm = useMessages(m).materials
  const [tab, setTab] = useState<TabId>('floor')
  const id = useId()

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
          <div className="vp-swatches">
            {MATERIAL_OPTIONS[tab].map((key) => {
              const on = plan.materials[tab] === key
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => { if (!on) onChange({ ...plan, materials: { ...plan.materials, [tab]: key } }) }}>
                  <i style={{ background: COLOR[tab][key] ?? '#ccc' }} aria-hidden="true" />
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
