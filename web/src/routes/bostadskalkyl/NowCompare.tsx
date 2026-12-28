import { useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, RefreshCw } from 'lucide-react'
import Collapse from '../../components/Collapse'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import { mortgageComparisonDeltas, mortgageComparisonLeg, type MortgageComparisonLeg } from '../../lib/calc'
import { m } from '../Bostadskalkyl.messages'
import { bankName, Key, kr, M, PART_COLOR, pct, type Shown } from './shared'
import type { TodaysCosts } from './useTodaysCosts'

const round = (amount: number) => Math.round(amount).toLocaleString('sv-SE').replace('-', '−')

/** The loan the household has today beside the new one at both banks. */
export default function NowCompare({ shown, costs }: { shown: Shown; costs: TodaysCosts }) {
  const messages = useMessages(m)
  const t = messages.today
  const { inputs, constants, figures: f } = shown
  const { loan, shared } = costs
  const [all, setAll] = useState(false)
  const now = useMemo(() => (loan.status === 'ready'
    ? mortgageComparisonLeg(loan.cost.balance, loan.cost.rate, loan.cost.regularAmortization, constants.ranteavdrag)
    : null), [loan, constants.ranteavdrag])
  const a = f.bankA.mortgage, b = f.bankB.mortgage
  const nameA = bankName(inputs, 'a'), nameB = bankName(inputs, 'b')
  const most = Math.max(1, now?.gross ?? 0, a.gross, b.gross)
  const deltas = now && mortgageComparisonDeltas(now, a, b)
  // "Today minus the bank": below zero, the bank costs more.
  const against = (name: string, amount: number) => (Math.abs(amount) < 0.5 ? t.same(name) : amount < 0 ? t.more(name, kr(-amount)) : t.less(name, kr(amount)))
  const between = f.bankDiff

  const bar = (id: string, name: string, leg: MortgageComparisonLeg) => (
    <li key={id} data-testid={id}>
      <span className="bo-leg-name">{name} <small>{pct(leg.rate, 2)}</small></span>
      <span className="bo-bar" aria-hidden="true">
        <i style={{ width: `${Math.max(0, leg.interest) / most * 100}%`, background: PART_COLOR.interest }} />
        <i style={{ width: `${Math.max(0, leg.amortization) / most * 100}%`, background: PART_COLOR.amort }} />
      </span>
      <b>{M(leg.gross)}</b>
    </li>
  )
  const row = (label: string, value: (leg: MortgageComparisonLeg) => string) => (
    <tr><th scope="row">{label}</th><td>{now ? value(now) : '–'}</td><td>{value(a)}</td><td>{value(b)}</td></tr>
  )
  const home = (label: string, one: number, other: number) => (
    <tr><th scope="row">{label}</th><td>–</td><td>{round(one)}</td><td>{round(other)}</td></tr>
  )

  return (
    <section data-testid="mortgage-comparison">
      <div className="view-head"><div><h2>{t.title}</h2><p className="view-soft">{t.sub}</p></div></div>
      <ul className="bo-legs">
        {now ? bar('leg-now', t.now, now) : (
          <li className="is-missing" data-testid="leg-now" aria-busy={loan.status === 'loading' || undefined}>
            <span className="bo-leg-name">{t.now}</span>
            <Missing status={loan.status} onAgain={costs.refresh} again={t.retry}
              texts={{ loading: t.loading, empty: t.empty, 'missing-rate': t.missingRate, unavailable: t.unavailable }} />
          </li>
        )}
        {bar('leg-a', nameA, a)}
        {bar('leg-b', nameB, b)}
      </ul>
      <Key items={[{ label: t.rows.interest, value: null, color: PART_COLOR.interest }, { label: t.rows.amort, value: null, color: PART_COLOR.amort }]} />
      <div className="bo-against">
        {deltas && <p>{against(nameA, deltas.currentVsA.amount)}</p>}
        {deltas && <p>{against(nameB, deltas.currentVsB.amount)}</p>}
        <p>{Math.abs(between) < 0.5 ? t.betweenSame : between < 0 ? t.between(nameA, kr(-between), nameB) : t.between(nameB, kr(between), nameA)}</p>
      </div>
      {loan.status === 'ready' && (
        <p className="bo-source">{t.source} {t[loan.cost.amortizationSource]} <button type="button" className="link-btn" onClick={costs.refresh}><Icon icon={RefreshCw} size={15} />{t.refresh}</button></p>
      )}
      <button type="button" className="view-why-button" aria-expanded={all} onClick={() => setAll(!all)}>{t.all}<Icon icon={ChevronDown} size={18} className="view-why-chevron" /></button>
      <Collapse open={all}>
        <table className="bo-table">
          <thead><tr><td /><th scope="col">{t.now}</th><th scope="col">{nameA}</th><th scope="col">{nameB}</th></tr></thead>
          <tbody>
            {row(t.rows.rate, (leg) => pct(leg.rate, 2))}
            {row(t.rows.loan, (leg) => round(leg.balance))}
            {row(t.rows.interest, (leg) => round(leg.interest))}
            {row(t.rows.amort, (leg) => round(leg.amortization))}
            {row(t.rows.payment, (leg) => round(leg.gross))}
            {row(t.rows.relief, (leg) => round(-leg.relief))}
            {row(t.rows.after, (leg) => round(leg.effective))}
            {home(t.rows.fee, f.bankA.tax, f.bankB.tax)}
            {home(t.rows.drift, f.bankA.drift, f.bankB.drift)}
            {home(t.rows.total, f.bankA.total, f.bankB.total)}
            {home(t.rows.totalAfter, f.bankA.effective, f.bankB.effective)}
          </tbody>
        </table>
      </Collapse>
      <div className="bo-shared" data-testid="shared-costs" aria-busy={shared.status === 'loading' || undefined}>
        <span className="line-text"><b>{t.shared}</b><small>{t.sharedNote}</small></span>
        {shared.status === 'ready' ? <b>{M(shared.joint)}</b>
          : <Missing status={shared.status} onAgain={costs.refreshShared} again={t.retry} texts={{ loading: t.sharedLoading, empty: t.sharedEmpty, unavailable: t.sharedUnavailable }} />}
      </div>
    </section>
  )
}

/** There is no amount to show, and why. Never 0 kr in its place. */
function Missing<Status extends string>({ status, texts, again, onAgain }: { status: Status; texts: Record<Exclude<Status, 'ready'>, string>; again: string; onAgain: () => void }): ReactNode {
  return (
    <span className="bo-missing" role={status === 'unavailable' ? 'alert' : 'status'}>
      <span>{texts[status as Exclude<Status, 'ready'>]}</span>
      {status !== 'loading' && <button type="button" className="link-btn" onClick={onAgain}>{again}</button>}
    </span>
  )
}
