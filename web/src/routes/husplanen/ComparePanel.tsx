// "Compare plans" (plan 149): one column per plan variant with the numbers
// that tell two layouts apart. Offered when there are at least two. Values come from summarizeVariant
// (the pure core); the table scrolls sideways inside its own box on a phone.

import { useMemo } from 'react'
import { useMessages } from '../../components/LanguageProvider'
import { mu } from './menuMessages'
import { m } from './messages'
import type { PlanV2 } from '../../lib/husplanen/plan'
import { summarizeVariant, type VariantSummary } from './compare'
import { fmt, fmtKr } from './fmt'

const ROWS: { key: 'floor' | 'stand' | 'boa' | 'warnings' | 'stairs' | 'windows' | 'cost'; value: (s: VariantSummary) => string }[] = [
  { key: 'floor', value: (s) => `${fmt(s.floor, 1)} m²` },
  { key: 'stand', value: (s) => `${fmt(s.stand, 1)} m²` },
  { key: 'boa', value: (s) => `${fmt(s.boa, 1)} m²` },
  { key: 'warnings', value: (s) => String(s.warnings) },
  { key: 'stairs', value: (s) => String(s.stairs) },
  { key: 'windows', value: (s) => String(s.windows) },
  { key: 'cost', value: (s) => (s.cost === null ? '–' : fmtKr(s.cost)) },
]

export default function ComparePanel({
  variants, openId,
}: {
  variants: { id: string; name: string; plan: PlanV2 }[]
  openId: string | null
}) {
  const t = useMessages(m).compare
  const title = useMessages(mu).drawers.compare
  const cols = useMemo(() => variants.map((v) => ({ id: v.id, name: v.name, s: summarizeVariant(v.plan) })), [variants])
  return (
    <div className="vp-compare" role="group" aria-label={title} tabIndex={0}>
      <table>
        <thead>
          <tr>
            <td />
            {cols.map((c) => (
              <th key={c.id} scope="col" aria-current={c.id === openId ? 'true' : undefined}>
                {c.name}
                {c.id === openId && <small>{t.open}</small>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.key}>
              <th scope="row">{t[r.key]}</th>
              {cols.map((c) => (
                <td key={c.id}>{r.value(c.s)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
