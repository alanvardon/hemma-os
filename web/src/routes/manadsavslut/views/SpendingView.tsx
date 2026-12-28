import { useMemo, useState } from 'react'
import GroceryTrendChart from '../../../components/charts/GroceryTrendChart'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import Segmented from '../../../components/Segmented'
import { fillMonthGaps, grocerySpendByMonth, monthKey, monthLabel, spendByCategory, type Item } from '../../../lib/manadsavslut'
import { m } from '../messages'
import { fmtMoney, M } from '../shared'
import { Lead } from '../../../components/Explain'
import { vm } from './messages'

/** What the household has spent together, by category. */
export default function SpendingView({ items, explain, onGuide }: { items: Item[]; explain: boolean; onGuide: () => void }) {
  const t = useMessages(m)
  const v = useMessages(vm)
  const { lang } = useLang()
  const [period, setPeriod] = useState<'month' | '3m' | 'all'>('all')
  const [marked, setMarked] = useState<string | null>(null)
  const inPeriod = useMemo(() => {
    if (period === 'all') return items
    const now = new Date()
    const months = new Set(Array.from({ length: period === '3m' ? 3 : 1 }, (_, back) => {
      const first = new Date(now.getFullYear(), now.getMonth() - back, 1)
      return `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`
    }))
    return items.filter((item) => months.has(monthKey(item.date_purchased)))
  }, [items, period])
  const cats = useMemo(() => spendByCategory(inPeriod), [inPeriod])
  const total = cats.reduce((sum, cat) => sum + cat.total, 0)
  // More refunds than purchases has no width.
  const drawn = cats.filter((cat) => cat.total > 0)
  const drawnTotal = drawn.reduce((sum, cat) => sum + cat.total, 0) || 1
  const groceries = useMemo(() => fillMonthGaps(grocerySpendByMonth(inPeriod)).map((row) => ({ ...row, label: row.month === '' ? t.noDate : monthLabel(row.month, lang) })), [inPeriod, lang, t])
  const nameOf = (key: string, fallback: string) => (Object.hasOwn(t.insights.categories, key) ? t.insights.categories[key as keyof typeof t.insights.categories] : fallback)
  const colorOf = (rank: number) => `var(--cat-${Math.min(rank, 5) + 1})`

  return (
    <>
      {explain && <Lead onGuide={onGuide}>{v.lead.spending}</Lead>}
      <section>
        <div className="view-head">
          <div><h2 className="view-soft">{v.spending.total}</h2><p className="big">{M(total)}</p></div>
          <Segmented value={period} onChange={setPeriod} ariaLabel={t.insights.periodAria}
            options={[{ v: 'month', label: t.insights.thisMonth }, { v: '3m', label: t.insights.threeMonths }, { v: 'all', label: t.insights.all }]} />
        </div>
        {!inPeriod.length ? <p className="view-soft">{items.length ? t.insights.noneInPeriod : t.insights.noneYet}</p> : (
          <div className="view-share" aria-hidden="true" data-marked={marked ? '' : undefined}>
            {drawn.map((cat, i) => <i key={cat.key} className={marked === cat.key ? 'is-marked' : undefined} title={`${nameOf(cat.key, cat.label)}: ${fmtMoney(cat.total)}`} style={{ width: `${cat.total / drawnTotal * 100}%`, background: colorOf(i) }} />)}
          </div>
        )}
      </section>
      {cats.length > 0 && (
        <section>
          <div className="view-head"><div><h2>{v.spending.where}</h2></div></div>
          <ul className="lines ma-cats">
            {cats.map((cat, i) => (
              <li key={cat.key} className="line is-small" onPointerEnter={() => setMarked(cat.key)} onPointerLeave={() => setMarked(null)}>
                <i className="ma-cat" style={{ background: colorOf(i) }} aria-hidden="true" />
                <span className="line-text"><b>{nameOf(cat.key, cat.label)}</b><small>{v.spending.count(cat.count)}</small></span>
                <span className="line-number"><b>{M(cat.total)}</b>{total > 0 && cat.total > 0 && <small>{v.spending.share(Math.round(cat.total / total * 100))}</small>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {groceries.length > 1 && (
        <section>
          <div className="view-head"><div><h2>{t.insights.groceriesByMonth}</h2></div></div>
          <GroceryTrendChart data={groceries} formatMoney={fmtMoney} />
        </section>
      )}
    </>
  )
}
