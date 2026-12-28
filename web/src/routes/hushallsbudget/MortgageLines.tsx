import { useLang, useMessages } from '../../components/LanguageProvider'
import type { Row } from '../../lib/hushallsbudget'
import { defaultLabel } from '../hushallsbudgetDefaults'
import { m } from '../Hushallsbudget.messages'
import { bm } from './messages'
import { kr } from './shared'

/** The two lines that come from Bolånekoll. They are changed there. */
export default function MortgageLines({ rows, onStop }: { rows: readonly Row[]; onStop: () => void }) {
  const t = useMessages(bm).panel
  const old = useMessages(m).mortgage
  const { lang } = useLang()
  return (
    <div className="bu-lines">
      <ul className="bu-line-list">
        {rows.map((row) => (
          <li key={row.id} className="bu-line is-fixed bolan-row"><span className="b-label-static">{defaultLabel(row.label, lang)}</span><b className="b-amount-static">{kr(row.amount)}</b></li>
        ))}
      </ul>
      <p className="view-soft view-small">{t.mortgage}</p>
      <div className="bu-links"><a className="link-btn" href="#/bolanekoll">{t.openMortgage}</a><button type="button" className="link-btn" onClick={onStop}>{old.turnOff}</button></div>
    </div>
  )
}
