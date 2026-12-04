// Plan tab: add menu, the selected item's editor, the item list with warning
// counts, and the rooms the partition walls make (v41 Layout tab).

import type { ReactNode } from 'react'
import type { Geometry } from '../../lib/husplanen/attic'
import { ADD_ORDER } from '../../lib/husplanen/items'
import type { Item, ItemType, PlanV2 } from '../../lib/husplanen/plan'
import type { Zones } from '../../lib/husplanen/zones'
import type { RuleResult } from '../../lib/husplanen/rules'
import { realWarnings, type Warning } from '../../lib/husplanen/warnings'
import { useMessages } from '../../components/LanguageProvider'
import { fmt } from './fmt'
import ItemEditor from './ItemEditor'
import { typeLabel, describeItem } from './itemText'
import { m } from './messages'
import { mt } from './textMessages'
import RulesPanel from './RulesPanel'

export default function LayoutPanel({
  geo, plan, zones, warnings, rules, holesOk, selectedId, onSelect, onAdd, onPatch, onDuplicate, onDelete,
  onLocate, onLocateRule, located, fixList,
}: {
  geo: Geometry
  plan: PlanV2
  zones: Zones
  warnings: Record<string, Warning[]>
  rules: readonly RuleResult[]
  holesOk: ReadonlySet<string>
  selectedId: string | null
  onSelect: (id: string | null) => void
  onAdd: (type: ItemType) => void
  onPatch: (id: string, patch: Record<string, unknown>) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  /** "Show where" on a warning of the selected item. */
  onLocate?: (itemId: string, w: Warning) => void
  /** "Show where" on a rules row. */
  onLocateRule?: (r: RuleResult) => void
  /** What is shown now: a warning's code on an item, or a rules row's `ruleKey`. */
  located?: { itemId?: string; code?: string; ruleKey?: string } | null
  /** Suggested fixes for what is shown now (plan 152): under its warning, or its rules row. */
  fixList?: ReactNode
}) {
  const t = useMessages(m).layout
  const tt = useMessages(mt)
  const selected: Item | undefined = plan.items.find((i) => i.id === selectedId)
  const area = (n: number) => fmt(n * zones.cellArea, 1)
  return (
    <div className="vp-pane">
      <div className="vp-group">
        <h2>{t.add}</h2>
        <div className="vp-adds">
          {ADD_ORDER.map((type) => (
            <button key={type} type="button" className="btn btn-ghost" onClick={() => onAdd(type)}>
              + {typeLabel(type, tt)}
            </button>
          ))}
        </div>
      </div>

      {selected && (
        <ItemEditor
          key={selected.id}
          geo={geo}
          plan={plan}
          item={selected}
          warnings={warnings[selected.id] ?? []}
          holesOk={holesOk}
          onPatch={(patch) => onPatch(selected.id, patch)}
          onDone={() => onSelect(null)}
          onDuplicate={() => onDuplicate(selected.id)}
          onDelete={() => onDelete(selected.id)}
          onLocate={onLocate && ((w) => onLocate(selected.id, w))}
          locatedCode={located?.itemId === selected.id ? located.code : null}
          fixList={located?.code ? fixList : undefined}
        />
      )}

      <div className="vp-group">
        <h2>{t.inPlan}</h2>
        {plan.items.length === 0 ? (
          <p className="vp-note">{t.empty}</p>
        ) : (
          <ul className="vp-list">
            {plan.items.map((it) => {
              const n = realWarnings(warnings[it.id] ?? []).length
              return (
                <li key={it.id}>
                  <button type="button" aria-current={it.id === selectedId} onClick={() => onSelect(it.id)}>
                    <span className="vp-list-name">{typeLabel(it.type, tt)}</span>
                    <span className="vp-list-meta">{describeItem(geo, plan, it, tt)}</span>
                    {n > 0 && (
                      <span className="vp-badge" title={t.hasWarnings}>
                        {t.warnings(n)}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <div className="vp-group">
        <h2>{t.rooms}</h2>
        <div className="vp-rooms">
          {zones.segs.map((s, i) => (
            <div key={i}>
              <span>
                {t.room(i + 1, fmt(s.a), fmt(s.b))}
              </span>
              <span>
                {t.roomArea(area(s.boa), area(s.stand))}
              </span>
            </div>
          ))}
        </div>
      </div>

      <RulesPanel rules={rules} items={plan.items} selectedId={selectedId} onSelect={onSelect} onLocate={onLocateRule} locatedKey={located?.ruleKey ?? null} fixList={located?.ruleKey ? fixList : undefined} />
    </div>
  )
}
