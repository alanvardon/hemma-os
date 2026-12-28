import { useDeferredValue, useMemo } from 'react'
import { Banknote, PoundSterling, TrendingUp } from 'lucide-react'
import Icon from '../../components/Icon'
import { useMessages } from '../../components/LanguageProvider'
import type { StudentLoanInputs } from '../../lib/studentloan'
import { runIsCheapest, tips, type Lever } from '../../lib/studentloan-view'
import { m } from '../StudentLoan.messages'
import { kr, pct, rate } from './shared'

const ICONS = { income_sek: Banknote, opportunity_rate_pct: TrendingUp, fx_sek_per_gbp: PoundSterling }
const SAY: Record<Lever, (value: number) => string> = { income_sek: kr, opportunity_rate_pct: (value) => pct(value, 2), fx_sek_per_gbp: rate }

/** How near the answer is to being another one. */
export default function Tips({ inputs, onTry }: { inputs: StudentLoanInputs; onTry: (change: Partial<StudentLoanInputs>, message: string) => void }) {
  const messages = useMessages(m)
  const t = messages.tips
  // Hundreds of what-ifs: they may come a moment after the slider.
  const settled = useDeferredValue(inputs)
  const found = useMemo(() => tips(settled), [settled])
  const other = messages.ways[runIsCheapest(settled) ? 'now' : 'run']
  return (
    <section>
      <div className="view-head"><div><h2>{t.title}</h2><p className="view-soft">{t.sub}</p></div></div>
      {found.length === 0 ? <p className="view-note">{t.none}</p> : (
        <ul className="lines sl-tips">
          {found.map(({ lever, value, more }) => {
            const say = SAY[lever]
            return (
              <li key={lever} className="line">
                <span className="view-round" aria-hidden="true"><Icon icon={ICONS[lever]} size={20} /></span>
                <span className="line-text"><b>{t[lever][more ? 'more' : 'less'](say(value))}</b><small>{t.then(say(settled[lever]), other)}</small></span>
                <button type="button" className="btn-quiet" aria-label={`${t.try}: ${t[lever][more ? 'more' : 'less'](say(value))}`} onClick={() => onTry({ [lever]: value }, t.tried(say(value)))}>{t.try}</button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
