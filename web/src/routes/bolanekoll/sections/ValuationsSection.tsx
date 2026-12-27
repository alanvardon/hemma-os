import { useMemo } from 'react'
import { Pencil, X } from 'lucide-react'
import Icon from '../../../components/Icon'
import { useMessages } from '../../../components/LanguageProvider'
import ReadFailed from '../../../components/ReadFailed'
import { useConfirm } from '../../../components/useConfirm'
import type { Valuation } from '../../../lib/mortgage'
import { m as bk } from '../messages'
import { fmtMoney } from '../shared'

// Property value.
export default function ValuationsSection({ valuations, loaded, valuesUnknown, onOpenValuation, onDeleteValuation }: {
  valuations: Valuation[]
  loaded: boolean
  valuesUnknown: boolean
  onOpenValuation: (id: string | null) => void
  onDeleteValuation: (id: string) => void
}) {
  const t = useMessages(bk)
  const c = t.common
  const confirm = useConfirm()
  const chronVals = useMemo(() => valuations.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))), [valuations])
  const maxVal = chronVals.reduce((mx, v) => Math.max(mx, Number(v.value) || 0), 0)

  return (
    <section className="card">
      <div className="card-head">
        <h2>{t.val.title}</h2>
        {!valuesUnknown && <>
          <span className="count-pill">{valuations.length}</span>
          <div className="card-actions"><button type="button" className="btn btn-ghost" onClick={() => onOpenValuation(null)}>{t.val.addValue}</button></div>
        </>}
      </div>
      {valuesUnknown ? (
        loaded && <ReadFailed className="empty" text={t.cloud.valuesFailed} />
      ) : !valuations.length ? <p className="empty">{t.val.empty}</p> : (
        <>
          {chronVals.length > 1 && (
            <div className="bars">
              {chronVals.map(v => {
                const w = maxVal > 0 ? Math.max(2, Math.round((Number(v.value) || 0) / maxVal * 100)) : 0
                return (
                  <div key={v.id} className="bar-row is-groceries">
                    <span className="bar-label">{v.date || '—'}</span>
                    <span className="bar-track"><span className="bar-fill" style={{ width: w + '%' }} /></span>
                    <span className="bar-val num">{fmtMoney(v.value)}</span>
                  </div>
                )
              })}
            </div>
          )}
          <div className="table-wrap">
            <table className="data-table table-cards valuations-table">
              <thead><tr><th className="col-date">{c.date}</th><th className="num">{t.val.value}</th><th>{t.val.note}</th><th className="col-act"></th></tr></thead>
              <tbody>
                {valuations.map(v => (
                  <tr key={v.id} className={v.is_purchase ? 'is-purchase' : ''}>
                    <td className="col-date">{v.date || '—'}</td>
                    <td className="num col-amt">{fmtMoney(v.value)}</td>
                    <td className="col-note">{v.note || ''}{v.is_purchase && <span className="row-flag row-flag-kop">{t.val.purchaseFlag}</span>}</td>
                    <td className="col-act">
                      <button type="button" className="icon-btn" title={c.rowEdit} aria-label={c.rowEdit} onClick={() => onOpenValuation(v.id)}><Icon icon={Pencil} /></button>
                      <button type="button" className="icon-btn" data-del-val title={c.delete} aria-label={c.delete} onClick={async () => { if (await confirm({ title: c.deleteValuationTitle })) onDeleteValuation(v.id) }}><Icon icon={X} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
