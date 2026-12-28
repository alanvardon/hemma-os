// What the two pages that the salary emails open have in common: they stand by
// themselves, outside the app, and must never reach a store.
import type { ReactNode } from 'react'
import DoneMark from '../components/DoneMark'
import LanguageToggle from '../components/LanguageToggle'

export function SalaryMailPage({ children }: { children: ReactNode }) {
  return (
    <main className="salary-submit-page tool-page">
      <div className="salary-submit-lang"><LanguageToggle /></div>
      {children}
    </main>
  )
}

export default function SalaryMailCard({ title, subtitle, done = false, loading = false, foot, children }: {
  title: string
  subtitle?: string
  /** It went well: with a mark that draws itself. */
  done?: boolean
  loading?: boolean
  foot?: ReactNode
  children?: ReactNode
}) {
  return (
    <section className={'salary-submit-card' + (done ? ' is-done' : '')} aria-hidden={loading || undefined}>
      {done && <DoneMark />}
      <h1>{title}</h1>
      {subtitle && <p className="salary-submit-sub">{subtitle}</p>}
      {loading && (
        <div className="salary-submit-skeleton">
          <div className="salary-submit-skeleton-row" style={{ width: '60%' }} />
          <div className="salary-submit-skeleton-row" />
          <div className="salary-submit-skeleton-row" />
        </div>
      )}
      {children}
      {foot && <div className="salary-submit-foot">{foot}</div>}
    </section>
  )
}
