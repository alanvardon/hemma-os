// "Building rules" (plan 146, new form in plan 212): the plan against the few
// Boverket building rules the model can grade, what fails first, then what is
// judged case by case. The heading over each group says how it went, in words.
// A row that points at a place (`ruleLocatable`) shows it in 3D; rows that say
// the same thing about the same kind of thing are one row, and pressing it
// again goes to the next of them.

import { ChevronDown } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { useMessages } from '../../../components/LanguageProvider'
import type { Item } from '../../../lib/husplanen/plan'
import type { RuleResult, RuleStatus } from '../../../lib/husplanen/rules'
import { ruleLocatable } from '../../../lib/husplanen/warningFocus'
import { typeLabel } from '../itemText'
import { mu } from '../menuMessages'
import { m } from '../messages'
import { ruleKey, ruleText } from '../rulesText'
import { mt } from '../textMessages'

const ORDER: readonly RuleStatus[] = ['fail', 'unknown', 'ok', 'info']

interface Line { who: string; text: string; ref: string; rows: RuleResult[] }

export default function RulesDrawer({ rules, items, selectedId, onSelect, onLocate, locatedKey, fixList }: {
  rules: readonly RuleResult[]
  items: readonly Item[]
  selectedId: string | null
  onSelect: (id: string) => void
  /** "Show where": select the row's item and point the 3D view at the spot; the same row again hides it. */
  onLocate: (r: RuleResult) => void
  /** `ruleKey` of the row whose spot is shown now. */
  locatedKey?: string | null
  /** Suggested fixes for the row shown now (plan 152), under it. */
  fixList?: ReactNode
}) {
  const t = useMessages(mu).rules
  const tp = useMessages(m).rulesPanel
  const tt = useMessages(mt)
  const [open, setOpen] = useState<ReadonlySet<RuleStatus>>(new Set(['fail', 'unknown']))
  const id = useId()
  const itemOf = (r: RuleResult) => items.find((i) => i.id === r.itemId)

  const lines = (status: RuleStatus): Line[] => {
    const out: Line[] = []
    for (const r of rules) {
      if (r.status !== status) continue
      const item = itemOf(r)
      const line = { who: item ? typeLabel(item.type, tt) : '', text: ruleText(r, tt), ref: r.ref, rows: [r] }
      const same = out.find((o) => o.who === line.who && o.text === line.text && o.ref === line.ref)
      if (same) same.rows.push(r)
      else out.push(line)
    }
    return out
  }

  const row = (l: Line, status: RuleStatus) => {
    const places = l.rows.filter((r) => ruleLocatable(r) && (!r.itemId || itemOf(r)))
    const at = places.findIndex((r) => ruleKey(r) === locatedKey)
    const own = l.rows.map((r) => r.itemId).find((i) => i && items.some((x) => x.id === i))
    const body = (
      <>
        {l.who && <b>{l.who}{l.rows.length > 1 && ` × ${l.rows.length}`}</b>}
        <span>{l.text}</span>
        <small>{l.ref}</small>
      </>
    )
    if (places.length) {
      return (
        <button
          type="button"
          className="vp-rule"
          aria-pressed={at >= 0}
          aria-label={tp.showWhere(t[status], `${l.who ? `${l.who}. ` : ''}${l.text}`, l.ref)}
          title={tp.showWhereTitle}
          onClick={() => onLocate(places[at + 1] ?? places[Math.max(0, at)])}
        >
          {body}
        </button>
      )
    }
    if (own) return <button type="button" className="vp-rule" aria-current={own === selectedId ? 'true' : undefined} onClick={() => onSelect(own)}>{body}</button>
    return <div className="vp-rule">{body}</div>
  }

  return (
    <div className="vp-rules">
      {ORDER.map((status) => {
        const list = lines(status)
        if (!list.length) return null
        const on = open.has(status)
        return (
          <section key={status}>
            <h3>
              <button
                type="button"
                className={`vp-rulehead is-${status}`}
                aria-expanded={on}
                aria-controls={`${id}-${status}`}
                onClick={() => setOpen((s) => new Set(on ? [...s].filter((x) => x !== status) : [...s, status]))}
              >
                <b>{t[status]}</b>
                <em>{list.reduce((n, l) => n + l.rows.length, 0)}</em>
                <ChevronDown size={16} strokeWidth={1.6} aria-hidden />
              </button>
            </h3>
            {on && (
              <ul id={`${id}-${status}`}>
                {list.map((l) => (
                  <li key={`${l.who}|${l.text}|${l.ref}`}>
                    {row(l, status)}
                    {!!locatedKey && l.rows.some((r) => ruleKey(r) === locatedKey) && fixList}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
      <p className="vp-quiet">{tp.source}</p>
    </div>
  )
}
