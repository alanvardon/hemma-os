import type { ReactNode } from 'react'

export interface SumRow {
  key: string
  label: ReactNode
  value: ReactNode
  /** The sum of the rows above it. */
  total?: boolean
  className?: string
}

/** Name and number, line by line. */
export default function Rows({ rows }: { rows: (SumRow | false | null | undefined)[] }) {
  return (
    <dl className="sum">
      {rows.map(row => row && (
        <div key={row.key} className={'sum-row' + (row.total ? ' is-total' : '') + (row.className ? ' ' + row.className : '')}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}
