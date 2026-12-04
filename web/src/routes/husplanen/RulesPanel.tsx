// Rules check (plan 146): the plan against the few Boverket building rules the
// model can grade, then the rules that are judged case by case. A collapsible
// group at the bottom of the Plan tab (a sixth tab would not fit the tab bar at
// 320 px); the summary line shows the tally while it is closed. Status is
// always an icon plus a word, never colour alone. Rows tied to a plan item are
// buttons that select it, like the item list; rows that point at a place
// (`ruleLocatable`) also show it in 3D ("Show where").

import { LocateFixed } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Item } from '../../lib/husplanen/plan'
import type { RuleResult, RuleStatus } from '../../lib/husplanen/rules'
import { useMessages } from '../../components/LanguageProvider'
import { ruleLocatable } from '../../lib/husplanen/warningFocus'
import { typeLabel } from './itemText'
import { m } from './messages'
import { ruleKey, ruleText, rulesSummary, statusLabel } from './rulesText'
import { mt } from './textMessages'

const ICON: Record<RuleStatus, string> = { ok: '✓', fail: '✕', unknown: '?', info: 'i' }

function Row({
  r, item, selectedId, onSelect, onLocate, located, fixList,
}: {
  r: RuleResult
  item?: Item
  selectedId: string | null
  onSelect: (id: string) => void
  onLocate?: (r: RuleResult) => void
  located: boolean
  fixList?: ReactNode
}) {
  const t = useMessages(m).rulesPanel
  const tt = useMessages(mt)
  const status = statusLabel(r.status, tt)
  const text = `${item ? `${typeLabel(item.type, tt)}. ` : ''}${ruleText(r, tt)}`
  const locate = onLocate && ruleLocatable(r) && (!r.itemId || item)
  const body = (
    <>
      <span className={`vp-rule-status is-${r.status}`}>
        <span aria-hidden="true">{ICON[r.status]}</span> {status}
      </span>
      <span className="vp-rule-text">
        {item && <b>{typeLabel(item.type, tt)}. </b>}
        {ruleText(r, tt)}
      </span>
      <span className="vp-rule-ref">{r.ref}</span>
      {locate && <LocateFixed className="vp-locate-icon vp-rule-locate" size={16} strokeWidth={1.75} aria-hidden />}
    </>
  )
  return (
    <li>
      {locate ? (
        <button
          type="button"
          className="vp-rule vp-rule-locatable"
          aria-current={!!item && item.id === selectedId}
          aria-pressed={located}
          aria-label={t.showWhere(status, text, r.ref)}
          title={t.showWhereTitle}
          onClick={() => onLocate(r)}
        >
          {body}
        </button>
      ) : item ? (
        <button type="button" className="vp-rule" aria-current={item.id === selectedId} onClick={() => onSelect(item.id)}>
          {body}
        </button>
      ) : (
        <div className="vp-rule">{body}</div>
      )}
      {located && fixList}
    </li>
  )
}

export default function RulesPanel({
  rules, items, selectedId, onSelect, onLocate, locatedKey, fixList,
}: {
  rules: readonly RuleResult[]
  items: readonly Item[]
  selectedId: string | null
  onSelect: (id: string) => void
  /** "Show where": select the row's item and point the 3D view at the spot. */
  onLocate?: (r: RuleResult) => void
  /** `ruleKey` of the row whose spot is shown now. */
  locatedKey?: string | null
  /** Suggested fixes for the row shown now (plan 152), under it. */
  fixList?: ReactNode
}) {
  const t = useMessages(m).rulesPanel
  const tt = useMessages(mt)
  const byId = new Map(items.map((i) => [i.id, i]))
  const checked = rules.filter((r) => r.status !== 'info')
  const caseByCase = rules.filter((r) => r.status === 'info')
  const list = (rs: readonly RuleResult[]) => (
    <ul className="vp-rules-list">
      {rs.map((r, i) => (
        <Row
          key={`${r.id}-${r.itemId ?? ''}-${i}`}
          r={r}
          item={r.itemId ? byId.get(r.itemId) : undefined}
          selectedId={selectedId}
          onSelect={onSelect}
          onLocate={onLocate}
          located={!!locatedKey && locatedKey === ruleKey(r)}
          fixList={fixList}
        />
      ))}
    </ul>
  )
  return (
    <details className="vp-group vp-rules">
      <summary>
        <span className="vp-rules-title">{t.title}</span>
        <span className="vp-rules-tally">{rulesSummary(rules, tt)}</span>
      </summary>
      <div className="vp-rules-body">
        <h3 className="vp-sub">{t.checkable}</h3>
        {list(checked)}
        <h3 className="vp-sub">{t.caseByCase}</h3>
        {list(caseByCase)}
        <p className="vp-note">{t.source}</p>
      </div>
    </details>
  )
}
